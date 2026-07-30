"""Exit survey required before a client can cancel coaching billing.

Cancel is self-service only (caller's own entitlement). The survey is enforced
server-side so clients cannot skip it via a raw API call. Free-text answers must
clear a minimum length, heuristic junk filters, and an LLM quality check.
"""

from __future__ import annotations

import asyncio
import logging
import re
from typing import Any, Dict, List, Mapping, Optional, Sequence

from app.services import llm_json
from app.services.cancellation_feedback import normalize_reason_code

_LOG = logging.getLogger(__name__)

# Keep free-text long enough that a real answer is annoying to fake.
_MIN_TEXT = {
    "primary_reason_detail": 100,
    "retention_needs": 100,
    "what_we_could_do_differently": 100,
    "least_valuable": 80,
    "most_frustrating": 80,
    "coach_feedback": 80,
    "product_feedback": 100,
    "anything_else": 60,
}

_TEXT_PROMPTS: Dict[str, str] = {
    "primary_reason_detail": (
        "In your own words, why are you cancelling coaching? Be specific about "
        "what happened and when."
    ),
    "retention_needs": (
        "What would FitFo or your coach need to change for you to stay? Include "
        "price, support, programming, communication, or anything else."
    ),
    "what_we_could_do_differently": (
        "Looking back, what could we have done differently so you would not be "
        "cancelling today?"
    ),
    "least_valuable": (
        "What part of coaching felt least valuable to you, and why?"
    ),
    "most_frustrating": (
        "Describe the most frustrating moment during coaching, with as much "
        "detail as you can."
    ),
    "coach_feedback": (
        "What feedback would you give your coach directly about how they "
        "coached you?"
    ),
    "product_feedback": (
        "What should the FitFo product team fix or improve based on your "
        "experience?"
    ),
    "anything_else": (
        "Anything else we should know before we process your cancellation?"
    ),
}

PRIMARY_REASON_OPTIONS = (
    "too_expensive",
    "not_enough_support",
    "program_not_working",
    "coach_slow_to_reply",
    "app_confusing",
    "bugs_or_issues",
    "not_seeing_results",
    "life_got_busy",
    "found_alternative",
    "just_testing",
    "other",
)

TENURE_OPTIONS = (
    "under_1_week",
    "1_to_4_weeks",
    "1_to_3_months",
    "3_plus_months",
)

CHECKIN_OPTIONS = (
    "never",
    "rarely",
    "sometimes",
    "most_weeks",
    "every_week",
)

RESPONSIVENESS_OPTIONS = (
    "very_slow",
    "slow",
    "okay",
    "fast",
    "excellent",
)

VALUE_OPTIONS = (
    "poor",
    "fair",
    "good",
    "great",
    "excellent",
)

RETURN_OPTIONS = (
    "never",
    "maybe_later",
    "if_cheaper",
    "if_better_support",
    "yes_likely",
)

RETENTION_LEVER_OPTIONS = (
    "lower_price",
    "pause_billing",
    "more_checkins",
    "faster_replies",
    "better_program",
    "nutrition_help",
    "live_calls",
    "form_checks",
    "accountability",
    "community",
    "nothing_would_keep_me",
)

TALKED_TO_COACH_OPTIONS = (
    "yes_they_helped",
    "yes_no_change",
    "no_didnt_want_to",
    "no_couldnt_reach",
    "no_didnt_know_how",
)

_FILLER = re.compile(
    r"^(n/?a|na|none|nothing|idk|i\s*don'?t\s*know|nope|no|yes|asdf+|qwer+|zxcv+|"
    r"test|testing|blah|meh|ok|okay|fine|whatever|same|see\s*above|dunno|"
    r"not\s*sure|no\s*comment|skip|pass)[.!?\s]*$",
    re.I,
)
_REPEATED_CHAR = re.compile(r"(.)\1{5,}")
_REPEATED_WORD = re.compile(r"\b(\w+)(?:\s+\1){3,}\b", re.I)


class CancelSurveyError(Exception):
    """Raised when the exit survey is missing, incomplete, or low quality."""

    def __init__(
        self,
        message: str,
        *,
        code: str = "cancel_survey_invalid",
        field_errors: Optional[Dict[str, str]] = None,
    ) -> None:
        super().__init__(message)
        self.message = message
        self.code = code
        self.field_errors = field_errors or {}

    def http_detail(self) -> Dict[str, Any]:
        return {
            "code": self.code,
            "message": self.message,
            "field_errors": self.field_errors,
        }


def survey_schema_public() -> Dict[str, Any]:
    """Shape the mobile/web clients can mirror for client-side gating."""
    return {
        "text_fields": [
            {
                "id": field_id,
                "min_chars": min_chars,
                "prompt": _TEXT_PROMPTS[field_id],
            }
            for field_id, min_chars in _MIN_TEXT.items()
        ],
        "primary_reasons": list(PRIMARY_REASON_OPTIONS),
        "tenure": list(TENURE_OPTIONS),
        "checkin_frequency": list(CHECKIN_OPTIONS),
        "coach_responsiveness": list(RESPONSIVENESS_OPTIONS),
        "value_for_money": list(VALUE_OPTIONS),
        "would_return": list(RETURN_OPTIONS),
        "retention_levers": list(RETENTION_LEVER_OPTIONS),
        "talked_to_coach": list(TALKED_TO_COACH_OPTIONS),
        "min_primary_reasons": 1,
        "min_retention_levers": 2,
    }


def _clean_text(value: Any) -> str:
    return re.sub(r"\s+", " ", str(value or "").strip())


def _require_choice(survey: Mapping[str, Any], key: str, allowed: Sequence[str]) -> str:
    raw = _clean_text(survey.get(key)).lower().replace(" ", "_").replace("-", "_")
    # Accept either snake_case ids or already-normalized values.
    if raw not in allowed:
        raise CancelSurveyError(
            f"Please answer: {key.replace('_', ' ')}.",
            field_errors={key: "Required"},
        )
    return raw


def _require_multi(
    survey: Mapping[str, Any],
    key: str,
    allowed: Sequence[str],
    *,
    min_count: int,
) -> List[str]:
    raw = survey.get(key)
    if not isinstance(raw, list) or not raw:
        raise CancelSurveyError(
            f"Select at least {min_count} option(s) for {key.replace('_', ' ')}.",
            field_errors={key: f"Select at least {min_count}"},
        )
    values: List[str] = []
    for item in raw:
        cleaned = _clean_text(item).lower().replace(" ", "_").replace("-", "_")
        if cleaned in allowed and cleaned not in values:
            values.append(cleaned)
    if len(values) < min_count:
        raise CancelSurveyError(
            f"Select at least {min_count} option(s) for {key.replace('_', ' ')}.",
            field_errors={key: f"Select at least {min_count}"},
        )
    return values


def _require_true(survey: Mapping[str, Any], key: str, message: str) -> None:
    if survey.get(key) is not True:
        raise CancelSurveyError(message, field_errors={key: "Required"})


def _heuristic_text_issue(field_id: str, text: str, prompt: str) -> Optional[str]:
    min_chars = _MIN_TEXT[field_id]
    if len(text) < min_chars:
        return f"Write at least {min_chars} characters ({len(text)} so far)."
    if _FILLER.match(text):
        return "Please give a real answer, not a short filler."
    if _REPEATED_CHAR.search(text) or _REPEATED_WORD.search(text):
        return "That looks like filler. Write a real answer."
    words = re.findall(r"[a-zA-Z']{2,}", text)
    if len(words) < 12:
        return "Add more detail so we can understand your experience."
    unique = {w.lower() for w in words}
    if len(unique) < 8:
        return "Use more specific wording about your situation."
    prompt_words = {w.lower() for w in re.findall(r"[a-zA-Z']{3,}", prompt)}
    overlap = sum(1 for w in unique if w in prompt_words)
    if overlap >= max(6, int(len(unique) * 0.7)):
        return "Don't paste the question back. Answer in your own words."
    return None


def validate_survey_structure(survey: Optional[Mapping[str, Any]]) -> Dict[str, Any]:
    """Validate required choices + min lengths. Raises CancelSurveyError."""
    if not isinstance(survey, dict) or not survey:
        raise CancelSurveyError(
            "Complete the cancellation survey before cancelling coaching.",
            code="cancel_survey_required",
        )

    field_errors: Dict[str, str] = {}
    primary_reasons = _require_multi(
        survey, "primary_reasons", PRIMARY_REASON_OPTIONS, min_count=1
    )
    tenure = _require_choice(survey, "tenure", TENURE_OPTIONS)
    checkin_frequency = _require_choice(
        survey, "checkin_frequency", CHECKIN_OPTIONS
    )
    coach_responsiveness = _require_choice(
        survey, "coach_responsiveness", RESPONSIVENESS_OPTIONS
    )
    value_for_money = _require_choice(survey, "value_for_money", VALUE_OPTIONS)
    would_return = _require_choice(survey, "would_return", RETURN_OPTIONS)
    retention_levers = _require_multi(
        survey, "retention_levers", RETENTION_LEVER_OPTIONS, min_count=2
    )
    talked_to_coach = _require_choice(
        survey, "talked_to_coach", TALKED_TO_COACH_OPTIONS
    )

    _require_true(
        survey,
        "confirm_period_end",
        "Confirm you understand access continues until the paid period ends.",
    )
    _require_true(
        survey,
        "confirm_considered_retention",
        "Confirm you considered staying with a retention offer or talking to your coach.",
    )
    _require_true(
        survey,
        "confirm_answers_honest",
        "Confirm your answers are honest and complete.",
    )

    texts: Dict[str, str] = {}
    for field_id, prompt in _TEXT_PROMPTS.items():
        text = _clean_text(survey.get(field_id))
        issue = _heuristic_text_issue(field_id, text, prompt)
        if issue:
            field_errors[field_id] = issue
        else:
            texts[field_id] = text

    # Near-duplicate answers across fields are almost always spam.
    seen: Dict[str, str] = {}
    for field_id, text in texts.items():
        key = re.sub(r"[^a-z0-9]+", "", text.lower())
        if len(key) < 40:
            continue
        prior = seen.get(key)
        if prior:
            field_errors[field_id] = (
                f"This answer is too similar to your {prior.replace('_', ' ')} answer."
            )
        else:
            seen[key] = field_id

    if field_errors:
        raise CancelSurveyError(
            "Several answers need more detail before we can cancel coaching.",
            field_errors=field_errors,
        )

    return {
        "primary_reasons": primary_reasons,
        "tenure": tenure,
        "checkin_frequency": checkin_frequency,
        "coach_responsiveness": coach_responsiveness,
        "value_for_money": value_for_money,
        "would_return": would_return,
        "retention_levers": retention_levers,
        "talked_to_coach": talked_to_coach,
        "confirm_period_end": True,
        "confirm_considered_retention": True,
        "confirm_answers_honest": True,
        **texts,
    }


_LLM_SYSTEM = """You review coaching cancellation exit-survey answers.

For each free-text field, decide whether the user wrote a real, specific answer
that addresses the prompt (not gibberish, not filler, not copy-pasted question
text, not one vague sentence padded with fluff).

Return JSON only:
{
  "fields": {
    "<field_id>": {"ok": true|false, "reason": "short coach-facing note"},
    ...
  },
  "overall_ok": true|false
}

Be strict. Reject answers that are:
- keyboard smash / lorem / repeated words
- "idk", "n/a", "nothing", "because", vague one-liners
- unrelated to coaching cancellation
- obviously AI-generated empty platitudes with no personal detail
- repeating the prompt

Accept imperfect grammar if the answer contains concrete personal detail.
overall_ok must be false if any field is not ok."""


async def _ai_validate_texts(normalized: Mapping[str, Any]) -> None:
    payload_fields = {
        field_id: {
            "prompt": _TEXT_PROMPTS[field_id],
            "answer": normalized[field_id],
        }
        for field_id in _TEXT_PROMPTS
    }
    try:
        raw = await llm_json.chat_json(
            _LLM_SYSTEM,
            {"fields": payload_fields},
            label="coaching-cancel-survey",
            temperature=0.1,
            max_tokens=900,
        )
    except llm_json.LlmJsonError:
        _LOG.warning("coaching cancel survey: LLM unavailable", exc_info=True)
        raise CancelSurveyError(
            "We couldn't verify your answers right now. Please try again in a moment.",
            code="cancel_survey_ai_unavailable",
        )
    except Exception:
        _LOG.warning("coaching cancel survey: LLM failed", exc_info=True)
        raise CancelSurveyError(
            "We couldn't verify your answers right now. Please try again in a moment.",
            code="cancel_survey_ai_unavailable",
        )

    if not raw:
        raise CancelSurveyError(
            "We couldn't verify your answers right now. Please try again in a moment.",
            code="cancel_survey_ai_unavailable",
        )

    fields_raw = raw.get("fields") if isinstance(raw.get("fields"), dict) else {}
    field_errors: Dict[str, str] = {}
    for field_id in _TEXT_PROMPTS:
        verdict = fields_raw.get(field_id) if isinstance(fields_raw, dict) else None
        if not isinstance(verdict, dict):
            # Missing per-field verdict: fail closed for that field.
            field_errors[field_id] = (
                "Please rewrite this with more specific detail about your experience."
            )
            continue
        ok = verdict.get("ok") is True
        if not ok:
            reason = _clean_text(verdict.get("reason")) or (
                "Please rewrite this with a real, specific answer."
            )
            field_errors[field_id] = reason[:220]

    overall_ok = raw.get("overall_ok") is True and not field_errors
    if not overall_ok:
        raise CancelSurveyError(
            "Your answers need to be more specific before we can cancel coaching.",
            code="cancel_survey_low_quality",
            field_errors=field_errors
            or {
                "primary_reason_detail": (
                    "Please rewrite with more specific detail about your experience."
                )
            },
        )


async def validate_cancel_survey(
    survey: Optional[Mapping[str, Any]],
) -> Dict[str, Any]:
    """Full structural + AI gate. Returns normalized survey dict."""
    normalized = validate_survey_structure(survey)
    await _ai_validate_texts(normalized)
    return normalized


def validate_cancel_survey_sync(
    survey: Optional[Mapping[str, Any]],
) -> Dict[str, Any]:
    """Sync wrapper for non-async callers / tests."""
    return asyncio.run(validate_cancel_survey(survey))


def compose_cancellation_reason(normalized: Mapping[str, Any]) -> str:
    reasons = ", ".join(normalized.get("primary_reasons") or [])
    detail = _clean_text(normalized.get("primary_reason_detail"))
    composed = f"{reasons}: {detail}".strip(": ")
    return composed[:1000]


def feedback_answers_payload(normalized: Mapping[str, Any]) -> Dict[str, Any]:
    """Shape stored in cancellation_feedback.answers jsonb."""
    out: Dict[str, Any] = {
        "survey_version": 1,
        "primary_reasons": {
            "question": "Why are you cancelling?",
            "values": list(normalized.get("primary_reasons") or []),
        },
        "tenure": {
            "question": "How long were you in coaching?",
            "value": normalized.get("tenure"),
        },
        "checkin_frequency": {
            "question": "How often did you complete check-ins?",
            "value": normalized.get("checkin_frequency"),
        },
        "coach_responsiveness": {
            "question": "How responsive was your coach?",
            "value": normalized.get("coach_responsiveness"),
        },
        "value_for_money": {
            "question": "How was the value for money?",
            "value": normalized.get("value_for_money"),
        },
        "would_return": {
            "question": "Would you return to coaching later?",
            "value": normalized.get("would_return"),
        },
        "retention_levers": {
            "question": "What might have kept you?",
            "values": list(normalized.get("retention_levers") or []),
        },
        "talked_to_coach": {
            "question": "Did you talk to your coach before cancelling?",
            "value": normalized.get("talked_to_coach"),
        },
    }
    for field_id, prompt in _TEXT_PROMPTS.items():
        out[field_id] = {
            "question": prompt,
            "value": normalized.get(field_id),
        }
    return out


def reason_code_from_survey(normalized: Mapping[str, Any]) -> str:
    reasons = list(normalized.get("primary_reasons") or [])
    if not reasons:
        return normalize_reason_code(None)
    # Prefer the first selected reason folded into the canonical taxonomy.
    return normalize_reason_code(reasons[0])
