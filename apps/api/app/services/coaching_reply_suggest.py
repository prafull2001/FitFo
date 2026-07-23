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
        .select("id, name, preferred_name, email, status, profile_id")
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
        name = client.get("preferred_name") or client.get("name")
        context["client_name"] = (str(name).strip() if name else "") or None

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


def _fallback_reply(transcript: List[str], context: Mapping[str, Any]) -> str:
    """Short coach-voice placeholder when the LLM is down or empty."""
    name = str(context.get("client_name") or "").strip().split()
    first = name[0] if name else ""
    last_client = next(
        (line[len("Client:") :].strip() for line in reversed(transcript) if line.startswith("Client:")),
        "",
    )
    if last_client:
        if first:
            return (
                f"hey {first.lower()}, got this — looking it over now and I'll get back "
                "to you shortly."
            )
        return "got this — looking it over now and I'll get back to you shortly."
    if first:
        return f"hey {first.lower()}, just saw your message — give me a sec and I'll reply properly."
    return "just saw your message — give me a sec and I'll reply properly."


async def suggest_reply(coach: Mapping[str, Any], client_id: str) -> Dict[str, Any]:
    """Draft the coach's next reply in their 1:1 thread with ``client_id``.

    Raises PermissionError when the client isn't the coach's, ValueError when
    the thread has no client messages yet. Falls back to a short template when
    the LLM is unavailable so the composer stays usable.
    """
    coach_id = str(coach["id"])
    # Ownership check without get_direct_thread_for_coach's mark-read side
    # effect — drafting a suggestion must not clear unread badges.
    if not coaching_chat._coach_owns_client(coach_id, client_id):
        raise PermissionError("client_not_found")

    # Same sibling scope as the inbox thread (Jacob/Nuno 2:1) so drafts see the
    # messages the coach is actually looking at.
    client_ids, coach_ids = coaching_chat._direct_thread_scope(coach_id, client_id)
    rows = coaching_chat_store.list_direct_messages_for_pairs(coach_ids, client_ids)
    chat_messages = coaching_chat_store.to_chat_messages(rows, coach_id=coach_id)
    formatted = [coaching_chat.format_chat_message(m) for m in chat_messages]
    transcript = build_transcript(formatted)
    if not any(line.startswith("Client:") for line in transcript):
        raise ValueError("no_client_messages")

    context = build_client_context(client_id)
    payload = {
        "conversation_oldest_to_newest": transcript,
        "client_context": context,
        "coach_name": coach.get("name") or coach.get("display_name"),
    }
    try:
        result = await llm_json.chat_json(
            _SYSTEM_PROMPT,
            payload,
            label="coach_suggest_reply",
            temperature=0.5,
            max_tokens=600,
        )
        reply = str(result.get("reply") or "").strip()
        if reply:
            focus_raw = result.get("focus")
            focus = [
                str(item).strip()[:40]
                for item in (focus_raw if isinstance(focus_raw, list) else [])
                if str(item).strip()
            ][:3]
            return {"suggestion": reply[:2000], "focus": focus}
    except Exception as exc:  # noqa: BLE001
        _LOG.info("suggest reply fell back to template: %s", exc)

    return {
        "suggestion": _fallback_reply(transcript, context)[:2000],
        "focus": ["follow up"],
    }


_OUTREACH_REASON_LABELS = {
    "no_workouts": "no workouts logged this week",
    "no_check_in": "missing a recent check-in",
    "gone_quiet": "low recent activity",
    "might_churn": "at risk of slipping off track",
    "waiting_on_reply": "coach already messaged and is waiting on the client",
    "onboarding": "new client still getting started (intake / first week)",
}

_OUTREACH_SYSTEM_PROMPT = """You draft a short proactive check-in message a fitness coach sends to a client who has been slipping on workouts.

Write AS the coach, first person, ready to send with light edits. Match a casual, direct coaching voice (many coaches write short, lowercase, friendly messages).

Rules:
- Reference the outreach_reason naturally (they haven't been finishing workouts / have been quiet / etc.).
- Be supportive, not guilt-tripping. One concrete next step (e.g. pick one session this week, reply with what's blocking them).
- Under 70 words. No medical advice.
- NEVER invent app features, links, or offers.
- Do not mention AI.
- When client_context has injuries or pain, acknowledge carefully without diagnosing; offer modifications, don't push through pain.
- No emojis. Do not use em dashes; use periods or commas instead.

Return JSON only: {"message": string, "focus": string[]}  // focus = up to 2 short labels.
"""

_NUDGE_OPTIONS_SYSTEM_PROMPT = """You draft SEVERAL short proactive coaching DMs a fitness coach can choose from for one client.

Write AS the coach, first person, ready to send with light edits. Casual, direct voice.

Produce 3 DISTINCT options with different angles (not rephrases of the same line):
1. Soft check-in / how are you
2. Concrete next action (book a session, finish intake, log one workout, reply with schedule)
3. Personal hook from client_context when available (goal, injuries/pain mods, experience) — never invent facts

Rules:
- Under 55 words each. Supportive, not guilt-tripping.
- No medical advice/diagnosis. If pain/injuries exist, suggest working around them.
- NEVER invent app features, links, prices, or offers.
- Do not mention AI.
- No emojis. Do not use em dashes; use periods or commas instead.

Return JSON only:
{"options": [{"label": string, "body": string}]}
label = 2-4 words (e.g. "Soft check-in", "First session", "Pain-aware plan").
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

    row = _safe(lambda: _client_row(client_id), "client") or {}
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
        return f"Yo {name}, haven't heard from you in a bit and want to make sure you're alright. You good? Let's get you back on track."
    if reason == "onboarding":
        return (
            f"Yo {name}, just making sure you're set. Finish intake when you can and reply with "
            "the days you can train this week."
        )
    if reason == "waiting_on_reply":
        return f"Hey {name}, bumping this. Whenever you're free, reply so I can lock your next steps."
    return f"Yo {name}, just checking in. Haven't seen much activity lately. You good? Let's get you back on track."


def _fallback_nudge_options(
    client: Mapping[str, Any],
    context: Mapping[str, Any],
    reason: str,
) -> List[Dict[str, str]]:
    name = (
        str(client.get("preferred_name") or client.get("name") or context.get("client_name") or "there")
        .strip()
        .split()
        or ["there"]
    )[0]
    intake = context.get("intake") if isinstance(context.get("intake"), dict) else {}
    goal = intake.get("goal") if intake else None
    if isinstance(goal, list):
        goal = ", ".join(str(g) for g in goal[:2] if g) or None
    elif goal is not None:
        goal = str(goal).strip() or None
    injuries = str((intake or {}).get("injuries") or "").strip() or None

    options: List[Dict[str, str]] = [
        {
            "label": "Soft check-in",
            "body": _fallback_outreach_message(client, reason),
        },
        {
            "label": "Concrete next step",
            "body": (
                f"Yo {name}, what's one session you can hit this week? Reply with a day/time and "
                "I'll lock it in."
            ),
        },
    ]
    if injuries:
        options.append(
            {
                "label": "Work around pain",
                "body": (
                    f"Hey {name}, saw the notes on {injuries[:80]}. We can train around that. "
                    "Reply with what flares up most and I'll adjust this week."
                ),
            }
        )
    elif goal:
        options.append(
            {
                "label": "Goal push",
                "body": (
                    f"Yo {name}, locked on {goal}. Let's get one solid session in this week so we "
                    "don't lose momentum. When can you train?"
                ),
            }
        )
    elif not intake:
        options.append(
            {
                "label": "Finish intake",
                "body": (
                    f"Hey {name}, fill out the intake when you can. Once that's in I can build "
                    "your first week properly."
                ),
            }
        )
    else:
        options.append(
            {
                "label": "Schedule check",
                "body": (
                    f"Yo {name}, drop the days/times you can train this week and what gear you've "
                    "got. I'll set the plan around that."
                ),
            }
        )
    return options[:3]


async def suggest_nudge_options(
    coach: Mapping[str, Any],
    client_id: str,
    *,
    reason: str = "no_workouts",
) -> Dict[str, Any]:
    """Return multiple personalized nudge drafts. Never auto-sends."""
    coach_id = str(coach["id"])
    if not coaching_chat._coach_owns_client(coach_id, client_id):
        raise PermissionError("client_not_found")

    safe_reason = reason if reason in _OUTREACH_REASON_LABELS else "no_workouts"
    context = build_client_context(client_id)
    row = _safe(lambda: _client_row(client_id), "client") or {}

    payload = {
        "outreach_reason": _OUTREACH_REASON_LABELS[safe_reason],
        "client_context": context,
        "coach_name": coach.get("name") or coach.get("display_name"),
    }
    try:
        result = await llm_json.chat_json(
            _NUDGE_OPTIONS_SYSTEM_PROMPT,
            payload,
            label="coach_suggest_nudge_options",
            temperature=0.6,
            max_tokens=900,
        )
        raw = result.get("options") if isinstance(result, dict) else None
        options: List[Dict[str, str]] = []
        if isinstance(raw, list):
            for item in raw[:4]:
                if not isinstance(item, dict):
                    continue
                body = str(item.get("body") or "").strip()
                label = str(item.get("label") or "").strip()[:40] or "Nudge"
                if body:
                    options.append({"label": label, "body": body[:2000]})
        if len(options) >= 2:
            return {"options": options[:3], "reason": safe_reason}
    except Exception as exc:  # noqa: BLE001
        _LOG.info("nudge options fell back to templates: %s", exc)

    return {
        "options": _fallback_nudge_options(row, context, safe_reason),
        "reason": safe_reason,
    }
