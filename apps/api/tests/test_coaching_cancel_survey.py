"""Exit survey required before coaching cancel."""

from __future__ import annotations

import asyncio
from unittest import mock

import pytest

from app.services import coaching_cancel_survey as survey


def _long(text: str, min_chars: int) -> str:
    base = text.strip()
    while len(base) < min_chars:
        base += " More concrete detail about my coaching experience and timeline."
    return base


def _valid_survey() -> dict:
    return {
        "primary_reasons": ["too_expensive", "not_seeing_results"],
        "tenure": "1_to_4_weeks",
        "checkin_frequency": "sometimes",
        "coach_responsiveness": "slow",
        "value_for_money": "fair",
        "would_return": "if_cheaper",
        "retention_levers": ["lower_price", "faster_replies"],
        "talked_to_coach": "yes_no_change",
        "primary_reason_detail": _long(
            "I am cancelling because the monthly price felt high after two "
            "weeks and I was not seeing strength progress on the program.",
            100,
        ),
        "retention_needs": _long(
            "I would stay if the price dropped for a month and my coach replied "
            "within a day with clearer progression notes on my lifts.",
            100,
        ),
        "what_we_could_do_differently": _long(
            "You could have set clearer expectations in week one about check-in "
            "timing and offered a pause when I said travel made training hard.",
            100,
        ),
        "least_valuable": _long(
            "The generic community posts felt least valuable because they were "
            "not tied to my program or goals.",
            80,
        ),
        "most_frustrating": _long(
            "The most frustrating moment was waiting four days for a form check "
            "after I posted a squat video that felt unsafe.",
            80,
        ),
        "coach_feedback": _long(
            "Please give more specific cues and follow up after assigning "
            "changes instead of only sending the next week's plan.",
            80,
        ),
        "product_feedback": _long(
            "The app should remind clients when a coach reply is overdue and "
            "make canceling pause options easier to find in settings.",
            100,
        ),
        "anything_else": _long(
            "I liked the programming structure overall, but support lag made "
            "the price hard to justify.",
            80,
        ),
        "confirm_period_end": True,
        "confirm_considered_retention": True,
        "confirm_answers_honest": True,
    }


def test_structure_rejects_missing_survey() -> None:
    with pytest.raises(survey.CancelSurveyError) as exc:
        survey.validate_survey_structure(None)
    assert exc.value.code == "cancel_survey_required"


def test_structure_rejects_short_text() -> None:
    payload = _valid_survey()
    payload["primary_reason_detail"] = "too short"
    with pytest.raises(survey.CancelSurveyError) as exc:
        survey.validate_survey_structure(payload)
    assert "primary_reason_detail" in exc.value.field_errors


def test_structure_rejects_filler() -> None:
    payload = _valid_survey()
    payload["anything_else"] = "n/a"
    with pytest.raises(survey.CancelSurveyError) as exc:
        survey.validate_survey_structure(payload)
    assert "anything_else" in exc.value.field_errors


def test_structure_rejects_letter_spam() -> None:
    payload = _valid_survey()
    payload["primary_reason_detail"] = "asdfqwerzxcv " * 12
    with pytest.raises(survey.CancelSurveyError) as exc:
        survey.validate_survey_structure(payload)
    assert "primary_reason_detail" in exc.value.field_errors


def test_structure_requires_confirmations() -> None:
    payload = _valid_survey()
    payload["confirm_period_end"] = False
    with pytest.raises(survey.CancelSurveyError) as exc:
        survey.validate_survey_structure(payload)
    assert "confirm_period_end" in exc.value.field_errors


def test_structure_accepts_valid_payload() -> None:
    normalized = survey.validate_survey_structure(_valid_survey())
    assert normalized["primary_reasons"] == ["too_expensive", "not_seeing_results"]
    assert normalized["confirm_answers_honest"] is True


def test_ai_rejects_low_quality() -> None:
    payload = _valid_survey()
    with mock.patch.object(
        survey.llm_json,
        "chat_json",
        mock.AsyncMock(
            return_value={
                "overall_ok": False,
                "fields": {
                    "primary_reason_detail": {
                        "ok": False,
                        "reason": "Too vague about timeline.",
                    }
                },
            }
        ),
    ):
        with pytest.raises(survey.CancelSurveyError) as exc:
            asyncio.run(survey.validate_cancel_survey(payload))
    assert exc.value.code == "cancel_survey_low_quality"
    assert "primary_reason_detail" in exc.value.field_errors


def test_ai_unavailable_fails_closed() -> None:
    payload = _valid_survey()
    with mock.patch.object(
        survey.llm_json,
        "chat_json",
        mock.AsyncMock(return_value={}),
    ):
        with pytest.raises(survey.CancelSurveyError) as exc:
            asyncio.run(survey.validate_cancel_survey(payload))
    assert exc.value.code == "cancel_survey_ai_unavailable"


def test_ai_accepts_good_answers() -> None:
    payload = _valid_survey()
    fields = {
        field_id: {"ok": True, "reason": "specific"}
        for field_id in survey._TEXT_PROMPTS
    }
    with mock.patch.object(
        survey.llm_json,
        "chat_json",
        mock.AsyncMock(return_value={"overall_ok": True, "fields": fields}),
    ):
        normalized = asyncio.run(survey.validate_cancel_survey(payload))
    assert normalized["tenure"] == "1_to_4_weeks"
    reason = survey.compose_cancellation_reason(normalized)
    assert "too_expensive" in reason
