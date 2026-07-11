"""AI-drafted reply suggestions for the coach inbox.

Given a coach's 1:1 thread with a client, draft the reply the coach would
plausibly send next: written in the coach's own voice (learned from their
earlier messages in the thread), answering every open client question, and
grounded in the client's intake + nutrition targets so numbers (calories,
schedule, goal) are real instead of hallucinated.

The dashboard shows the draft above the composer; the coach always edits or
approves before sending — nothing here posts a message.
"""

from __future__ import annotations

import logging
from typing import Any, Dict, List, Mapping, Optional

from app.services import coaching_chat, coaching_chat_store, llm_json
from app.services.coaching_db import get_coaching_supabase

_LOG = logging.getLogger(__name__)

_TRANSCRIPT_MESSAGES = 25
_MAX_MESSAGE_CHARS = 700

_SYSTEM_PROMPT = """You draft replies that a fitness coach sends to their client in FitFo's coaching chat.

Write AS the coach, in first person, ready to send with zero edits.

Voice: closely match the coach's tone, capitalization, and length from their earlier messages in the conversation (many coaches write short, casual, lowercase messages — mirror that). Do not sound like a corporate assistant.

Content rules:
- Answer every client question that hasn't been answered yet, most recent first.
- Use the client_context numbers when relevant (e.g. if they ask what calories to eat and daily targets exist, give that number and one line on how to use it).
- Be specific and actionable; no filler like "great question!" and no generic motivation unless the coach talks that way.
- Keep it under 110 words. Multiple short lines are fine.
- NEVER invent app features, links, prices, or dates. If the client asks about a feature that may not exist, have the coach offer a concrete workaround (e.g. text/DM screenshots) without promising the feature.
- NEVER make new refund, discount, or free-month offers. If billing comes up, stick to what the coach already offered in this conversation or point to support@fitfo.app.
- No medical advice or diagnosis.
- If the coach truly cannot answer from the available context, have them say they'll check and come back — do not guess.

Return JSON only: {"reply": string, "focus": string[]}  // focus = up to 3 two-4 word labels of what the reply addresses.
"""


class SuggestionUnavailable(RuntimeError):
    """LLM not configured / returned nothing usable."""


def _client_row(client_id: str) -> Optional[Dict[str, Any]]:
    rows = (
        get_coaching_supabase()
        .table("coaching_clients")
        .select("id, name, first_name, last_name, email, status, profile_id")
        .eq("id", client_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    return rows[0] if rows else None


def _latest_intake(client_id: str) -> Optional[Dict[str, Any]]:
    rows = (
        get_coaching_supabase()
        .table("coaching_intake_responses")
        .select(
            "primary_goal, goals, experience_level, sessions_per_week, "
            "time_per_session, equipment, injuries, food_restrictions, extra"
        )
        .eq("client_id", client_id)
        .order("completed_at", desc=True)
        .limit(1)
        .execute()
        .data
        or []
    )
    return rows[0] if rows else None


def _nutrition_targets(client_id: str) -> Optional[Dict[str, Any]]:
    rows = (
        get_coaching_supabase()
        .table("coaching_nutrition_targets")
        .select("calories, protein_g, carbs_g, fat_g, water_oz, meals_per_day")
        .eq("client_id", client_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    return rows[0] if rows else None


def _safe(loader, label: str):
    """Context is best-effort: a missing table must not block the draft."""
    try:
        return loader()
    except Exception as exc:  # noqa: BLE001
        _LOG.debug("suggest-reply context %s unavailable: %s", label, exc)
        return None


def build_client_context(client_id: str) -> Dict[str, Any]:
    context: Dict[str, Any] = {}
    client = _safe(lambda: _client_row(client_id), "client")
    if client:
        name = client.get("name") or " ".join(
            str(part) for part in (client.get("first_name"), client.get("last_name")) if part
        )
        context["client_name"] = (name or "").strip() or None

    intake = _safe(lambda: _latest_intake(client_id), "intake")
    if intake:
        extra = intake.get("extra") if isinstance(intake.get("extra"), dict) else {}
        context["intake"] = {
            "goal": intake.get("primary_goal") or intake.get("goals"),
            "experience": intake.get("experience_level"),
            "sessions_per_week": intake.get("sessions_per_week"),
            "time_per_session": intake.get("time_per_session"),
            "equipment": intake.get("equipment"),
            "injuries": intake.get("injuries"),
            "food_restrictions": intake.get("food_restrictions"),
            "nutrition_support": extra.get("nutrition_support"),
        }

    targets = _safe(lambda: _nutrition_targets(client_id), "nutrition_targets")
    if targets and targets.get("calories"):
        context["daily_nutrition_targets"] = targets
    return context


def build_transcript(messages: List[Mapping[str, Any]]) -> List[str]:
    """Chronological ``Coach:``/``Client:`` lines for the last N messages."""
    lines: List[str] = []
    for message in messages[-_TRANSCRIPT_MESSAGES:]:
        author = message.get("author") or {}
        who = "Coach" if author.get("is_coach") else "Client"
        body = str(message.get("content") or "").strip()
        if not body and message.get("attachments"):
            body = "[sent an attachment]"
        if not body:
            continue
        lines.append(f"{who}: {body[:_MAX_MESSAGE_CHARS]}")
    return lines


async def suggest_reply(coach: Mapping[str, Any], client_id: str) -> Dict[str, Any]:
    """Draft the coach's next reply in their 1:1 thread with ``client_id``.

    Raises PermissionError when the client isn't the coach's, ValueError when
    the thread has no client messages yet, SuggestionUnavailable when the LLM
    produced nothing usable.
    """
    coach_id = str(coach["id"])
    # Ownership check without get_direct_thread_for_coach's mark-read side
    # effect — drafting a suggestion must not clear unread badges.
    if not coaching_chat._coach_owns_client(coach_id, client_id):
        raise PermissionError("client_not_found")

    rows = coaching_chat_store.list_messages(coach_id, "direct", client_id=client_id)
    chat_messages = coaching_chat_store.to_chat_messages(rows, coach_id=coach_id)
    formatted = [coaching_chat.format_chat_message(m) for m in chat_messages]
    transcript = build_transcript(formatted)
    if not any(line.startswith("Client:") for line in transcript):
        raise ValueError("no_client_messages")

    payload = {
        "conversation_oldest_to_newest": transcript,
        "client_context": build_client_context(client_id),
        "coach_name": coach.get("name") or coach.get("display_name"),
    }
    result = await llm_json.chat_json(
        _SYSTEM_PROMPT,
        payload,
        label="coach_suggest_reply",
        temperature=0.5,
        max_tokens=600,
    )
    reply = str(result.get("reply") or "").strip()
    if not reply:
        raise SuggestionUnavailable("no suggestion generated")

    focus_raw = result.get("focus")
    focus = [
        str(item).strip()[:40]
        for item in (focus_raw if isinstance(focus_raw, list) else [])
        if str(item).strip()
    ][:3]
    return {"suggestion": reply[:2000], "focus": focus}


_OUTREACH_REASON_LABELS = {
    "no_workouts": "no workouts logged this week",
    "no_check_in": "missing a recent check-in",
    "gone_quiet": "low recent activity",
    "might_churn": "at risk of slipping off track",
}

_OUTREACH_SYSTEM_PROMPT = """You draft a short proactive check-in message a fitness coach sends to a client who has been slipping on workouts.

Write AS the coach, first person, ready to send with light edits. Match a casual, direct coaching voice (many coaches write short, lowercase, friendly messages).

Rules:
- Reference the outreach_reason naturally (they haven't been finishing workouts / have been quiet / etc.).
- Be supportive, not guilt-tripping. One concrete next step (e.g. pick one session this week, reply with what's blocking them).
- Under 70 words. No medical advice.
- NEVER invent app features, links, or offers.
- Do not mention AI.

Return JSON only: {"message": string, "focus": string[]}  // focus = up to 2 short labels.
"""


async def suggest_outreach(
    coach: Mapping[str, Any],
    client_id: str,
    *,
    reason: str = "no_workouts",
) -> Dict[str, Any]:
    """Draft a proactive workout nudge. Never auto-sends."""
    coach_id = str(coach["id"])
    if not coaching_chat._coach_owns_client(coach_id, client_id):
        raise PermissionError("client_not_found")

    safe_reason = reason if reason in _OUTREACH_REASON_LABELS else "no_workouts"
    context = build_client_context(client_id)
    client_name = context.get("client_name") or "there"

    payload = {
        "outreach_reason": _OUTREACH_REASON_LABELS[safe_reason],
        "client_context": context,
        "coach_name": coach.get("name") or coach.get("display_name"),
    }
    try:
        result = await llm_json.chat_json(
            _OUTREACH_SYSTEM_PROMPT,
            payload,
            label="coach_suggest_outreach",
            temperature=0.55,
            max_tokens=400,
        )
        message = str(result.get("message") or "").strip()
        if message:
            focus_raw = result.get("focus")
            focus = [
                str(item).strip()[:40]
                for item in (focus_raw if isinstance(focus_raw, list) else [])
                if str(item).strip()
            ][:2]
            return {"suggestion": message[:2000], "focus": focus, "reason": safe_reason}
    except Exception as exc:  # noqa: BLE001
        _LOG.info("outreach suggest fell back to template: %s", exc)

    row = _client_row(client_id) or {}
    template = _fallback_outreach_message(
        {"preferred_name": row.get("preferred_name"), "name": row.get("name") or client_name},
        safe_reason,
    )
    return {
        "suggestion": template,
        "focus": [safe_reason.replace("_", " ")],
        "reason": safe_reason,
    }


def _fallback_outreach_message(
    client: Mapping[str, Any],
    reason: str,
) -> str:
    name = (str(client.get("preferred_name") or client.get("name") or "there").strip().split() or ["there"])[0]
    if reason == "no_workouts":
        return f"Yo {name}, haven't seen a workout logged this week. You good? Let's get you back on track."
    if reason == "no_check_in":
        return f"Yo {name}, haven't seen your check-in yet. You good? Let's get you back on track."
    if reason == "might_churn":
        return f"Yo {name}, haven't heard from you in a bit — want to make sure you're alright. You good? Let's get you back on track."
    return f"Yo {name}, just checking in — haven't seen much activity lately. You good? Let's get you back on track."
