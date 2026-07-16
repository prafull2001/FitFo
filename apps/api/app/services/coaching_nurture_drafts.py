"""Personalized coach DM drafts — join + event follow-ups, approve before send.

Triggered when a client joins or when coach notifications fire (check-in,
workout logged, plan ready). Uses Creator Brain tone + intake. Nothing is sent
until the coach taps Send on the dashboard.
"""

from __future__ import annotations

import asyncio
import logging
import threading
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Mapping, Optional

from app.services import coaching_chat, coaching_reply_suggest, llm_json
from app.services.coaching_db import get_coaching_supabase

_LOG = logging.getLogger(__name__)

_TABLE = "coaching_nurture_drafts"
_KIND_JOIN = "join"
_KIND_CHECKIN = "checkin"
_KIND_WORKOUT = "workout"
_KIND_PLAN = "plan_review"
_EVENT_KINDS = frozenset({_KIND_CHECKIN, _KIND_WORKOUT, _KIND_PLAN})
_ALL_KINDS = frozenset({_KIND_JOIN}) | _EVENT_KINDS
_KIND_LABELS = {
    _KIND_JOIN: "New client",
    _KIND_CHECKIN: "Check-in reply",
    _KIND_WORKOUT: "Workout reply",
    _KIND_PLAN: "Plan ready",
}
_WINDOW_DAYS = 14
_MAX_MESSAGES = 3
_GEN_LOCKS: set[str] = set()

_SYSTEM_PROMPT = """You write the first coaching DMs a fitness coach sends after a new client joins FitFo.

Write AS the coach, first person, ready to send with light edits. Match the coach's communication_tone from creator_brain when present (vocabulary, energy, catchphrases, formality). If brain tone is missing, write short, casual, direct coaching messages.

You produce a short SEQUENCE of 2 or 3 separate messages the coach can send over the first day or two — not one wall of text. Each message is self-contained.

Message jobs (in order):
1. Welcome — warm, personal, use their first name. Acknowledge why they're here if intake/goal exists. No corporate fluff.
2. Next step — concrete ask (complete intake if missing, or confirm schedule/equipment if intake exists). One clear action.
3. Optional third — only if intake has a rich hook (injury, specific goal, nutrition ask). Otherwise omit. Never invent a third just to fill space.

Hard rules:
- Under 60 words per message. Multiple short lines are fine.
- NEVER invent app features, links, prices, refunds, or free months.
- No medical advice or diagnosis.
- Do not mention AI, Creator Brain, or that this was drafted.
- Do not sound like a corporate onboarding email.
- Prefer the client's preferred/first name.

Return JSON only:
{"messages": [{"body": string, "focus": string[]}]}
focus = up to 2 short labels per message (e.g. "welcome", "intake ask").
"""


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _lock_key(coach_id: str, client_id: str, kind: str = _KIND_JOIN) -> str:
    return f"{coach_id}:{client_id}:{kind}"


def _accessible_coach_ids(coach_id: str) -> List[str]:
    from app.services.coaching_cohort import _jacob_nuno_coach_ids

    jn = _jacob_nuno_coach_ids()
    if coach_id in jn:
        return sorted(jn)
    return [coach_id]


def _get_draft_for_coach(coach_id: str, draft_id: str) -> Dict[str, Any]:
    rows = (
        get_coaching_supabase()
        .table(_TABLE)
        .select("*")
        .eq("id", draft_id)
        .in_("coach_id", _accessible_coach_ids(coach_id))
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        raise LookupError("draft_not_found")
    return rows[0]


def _send_as_coach_and_client(acting_coach_id: str, draft: Mapping[str, Any]) -> tuple[str, str]:
    """Pick coach/client ids that pass ownership for DM send (incl. 2:1 siblings)."""
    client_id = str(draft["client_id"])
    if coaching_chat._coach_owns_client(acting_coach_id, client_id):
        return acting_coach_id, client_id

    client_rows = (
        get_coaching_supabase()
        .table("coaching_clients")
        .select("id, coach_id, profile_id, email, phone, name, preferred_name")
        .eq("id", client_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if client_rows:
        from app.services import coaching_welcome

        for sibling_id in coaching_welcome._sibling_client_ids(client_rows[0]):
            if coaching_chat._coach_owns_client(acting_coach_id, sibling_id):
                return acting_coach_id, sibling_id

    # Fall back to the draft's owning coach (still a valid send path).
    draft_coach = str(draft["coach_id"])
    if coaching_chat._coach_owns_client(draft_coach, client_id):
        return draft_coach, client_id
    raise PermissionError("client_not_found")


def _first_name(client: Mapping[str, Any]) -> str:
    raw = (
        str(client.get("preferred_name") or client.get("name") or "").strip()
        or " ".join(
            str(part)
            for part in (client.get("first_name"), client.get("last_name"))
            if part
        ).strip()
    )
    if not raw:
        return "there"
    return raw.split()[0] or "there"


def _creator_brain_tone(coach_id: str) -> Optional[Dict[str, Any]]:
    try:
        from app.services import coaching_creator_brain

        brain = coaching_creator_brain.get_brain(coach_id)
        sections = brain.get("sections") if isinstance(brain, dict) else None
        if not isinstance(sections, dict):
            return None
        tone = sections.get("communication_tone")
        if not isinstance(tone, dict):
            return None
        if not (tone.get("summary") or tone.get("points") or tone.get("evidence")):
            return None
        return {
            "summary": tone.get("summary"),
            "points": (tone.get("points") or [])[:8],
            "evidence": (tone.get("evidence") or [])[:3],
        }
    except Exception as exc:  # noqa: BLE001
        _LOG.debug("nurture brain tone unavailable coach=%s: %s", coach_id, exc)
        return None


def _fallback_messages(client: Mapping[str, Any], context: Mapping[str, Any]) -> List[Dict[str, Any]]:
    first = _first_name(client)
    intake = context.get("intake") if isinstance(context.get("intake"), dict) else None
    goal = None
    if intake:
        goal = intake.get("goal")
        if isinstance(goal, list):
            goal = ", ".join(str(g) for g in goal[:2] if g) or None
        elif goal is not None:
            goal = str(goal).strip() or None

    welcome = (
        f"Yo {first} — stoked you're in. "
        + (f"We're locked on {goal}. " if goal else "")
        + "Let's get you moving this week."
    )
    if intake:
        next_step = (
            f"{first}, reply with the days/times you can train this week and what gear you've got "
            "so I can lock your plan."
        )
    else:
        next_step = (
            f"{first}, fill out the intake in the app when you can — once that's in I'll set your "
            "first week up."
        )
    return [
        {"body": welcome, "focus": ["welcome"]},
        {"body": next_step, "focus": ["next step"]},
    ]


def _existing_rows(
    coach_id: str, client_id: str, *, kind: str = _KIND_JOIN
) -> List[Dict[str, Any]]:
    rows = (
        get_coaching_supabase()
        .table(_TABLE)
        .select(
            "id, coach_id, client_id, kind, sequence_index, body, status, focus, "
            "generated_at, sent_at, updated_at"
        )
        .eq("coach_id", coach_id)
        .eq("client_id", client_id)
        .eq("kind", kind)
        .order("sequence_index")
        .execute()
        .data
        or []
    )
    return list(rows)


def format_draft(row: Mapping[str, Any], *, client: Optional[Mapping[str, Any]] = None) -> Dict[str, Any]:
    focus_raw = row.get("focus") or []
    focus = [
        str(item).strip()[:40]
        for item in (focus_raw if isinstance(focus_raw, list) else [])
        if str(item).strip()
    ][:3]
    kind = str(row.get("kind") or _KIND_JOIN)
    out: Dict[str, Any] = {
        "id": row.get("id"),
        "coach_id": row.get("coach_id"),
        "client_id": row.get("client_id"),
        "kind": kind,
        "kind_label": _KIND_LABELS.get(kind, kind.replace("_", " ").title()),
        "sequence_index": int(row.get("sequence_index") or 0),
        "body": str(row.get("body") or ""),
        "status": row.get("status") or "pending",
        "focus": focus,
        "generated_at": row.get("generated_at"),
        "sent_at": row.get("sent_at"),
    }
    if client is not None:
        out["client_name"] = (
            str(client.get("preferred_name") or client.get("name") or "").strip() or "Client"
        )
    return out


async def _generate_message_bodies(
    coach: Mapping[str, Any],
    client: Mapping[str, Any],
    client_id: str,
) -> List[Dict[str, Any]]:
    context = coaching_reply_suggest.build_client_context(client_id)
    tone = _creator_brain_tone(str(coach["id"]))
    payload = {
        "coach_name": coach.get("name") or coach.get("display_name") or coach.get("brand_name"),
        "client_first_name": _first_name(client),
        "client_context": context,
        "creator_brain": {"communication_tone": tone} if tone else None,
        "intake_complete": bool(context.get("intake")),
    }
    try:
        result = await llm_json.chat_json(
            _SYSTEM_PROMPT,
            payload,
            label="coach_nurture_join",
            temperature=0.55,
            max_tokens=900,
        )
        raw = result.get("messages") if isinstance(result, dict) else None
        messages: List[Dict[str, Any]] = []
        if isinstance(raw, list):
            for item in raw[:_MAX_MESSAGES]:
                if not isinstance(item, dict):
                    continue
                body = str(item.get("body") or "").strip()
                if not body:
                    continue
                focus_raw = item.get("focus")
                focus = [
                    str(f).strip()[:40]
                    for f in (focus_raw if isinstance(focus_raw, list) else [])
                    if str(f).strip()
                ][:2]
                messages.append({"body": body[:2000], "focus": focus})
        if messages:
            return messages
    except Exception as exc:  # noqa: BLE001
        _LOG.info("nurture LLM fell back to templates: %s", exc)
    return _fallback_messages(client, context)


def _replace_pending_drafts(
    coach_id: str,
    client_id: str,
    messages: List[Dict[str, Any]],
    *,
    kind: str = _KIND_JOIN,
) -> List[Dict[str, Any]]:
    supa = get_coaching_supabase()
    # Drop prior pending/dismissed drafts for this kind; keep sent history.
    existing = _existing_rows(coach_id, client_id, kind=kind)
    drop_ids = [
        str(r["id"])
        for r in existing
        if r.get("status") in ("pending", "dismissed") and r.get("id")
    ]
    if drop_ids:
        supa.table(_TABLE).delete().in_("id", drop_ids).execute()

    sent_count = sum(1 for r in existing if r.get("status") == "sent")
    now = _now_iso()
    inserted: List[Dict[str, Any]] = []
    for offset, msg in enumerate(messages):
        seq = sent_count + offset
        row = {
            "coach_id": coach_id,
            "client_id": client_id,
            "kind": kind,
            "sequence_index": seq,
            "body": msg["body"],
            "status": "pending",
            "focus": msg.get("focus") or [],
            "generated_at": now,
            "updated_at": now,
        }
        created = supa.table(_TABLE).insert(row).execute().data or []
        if created:
            inserted.append(created[0])
    return inserted


async def generate_join_drafts(
    coach: Mapping[str, Any],
    client_id: str,
    *,
    force: bool = False,
) -> List[Dict[str, Any]]:
    """Create/refresh pending join nurture drafts. Never sends."""
    from app.services.coaching_cohort import coach_can_access_client

    coach_id = str(coach["id"])
    if not coach_can_access_client(dict(coach), client_id):
        raise PermissionError("client_not_found")

    # Prefer the draft owner coach_id already on the client row (JN-safe).
    client_rows = (
        get_coaching_supabase()
        .table("coaching_clients")
        .select("id, coach_id, name, preferred_name, first_name, last_name, email")
        .eq("id", client_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not client_rows:
        raise PermissionError("client_not_found")
    client = client_rows[0]
    owner_coach_id = str(client.get("coach_id") or coach_id)

    existing = _existing_rows(owner_coach_id, client_id, kind=_KIND_JOIN)
    if not existing:
        # JN partner may hold a sibling row; drafts live on the original join client.
        for cid in _accessible_coach_ids(coach_id):
            existing = _existing_rows(cid, client_id, kind=_KIND_JOIN)
            if existing:
                owner_coach_id = cid
                break

    if existing and not force:
        pending = [r for r in existing if r.get("status") == "pending"]
        if pending:
            return pending
        if any(r.get("status") == "sent" for r in existing):
            return []

    messages = await _generate_message_bodies(coach, client, client_id)
    return _replace_pending_drafts(
        owner_coach_id, client_id, messages, kind=_KIND_JOIN
    )


_EVENT_SYSTEM_PROMPTS: Dict[str, str] = {
    _KIND_CHECKIN: """You write short coaching DMs after a client submits a weekly check-in.

Write AS the coach, first person, ready to send. Match creator_brain communication_tone when present; else short, casual, direct.

Produce 1 or 2 separate messages:
1. React to the check-in personally (weight/progress if given; never invent numbers). Praise effort or note the data briefly.
2. One clear question that invites a reply (how energy felt, what's blocking training, plan for next session).

Rules: under 55 words each. No medical advice. No AI mention. End with something that makes them want to respond.

Return JSON only: {"messages": [{"body": string, "focus": string[]}]}
""",
    _KIND_WORKOUT: """You write short coaching DMs after a client finishes a workout.

Write AS the coach, first person, ready to send. Match creator_brain communication_tone when present.

Produce 1 or 2 messages:
1. Celebrate / acknowledge the session (use workout_name if given).
2. Ask one concrete follow-up that gets a reply (how it felt, any pain, ready for next session).

Rules: under 50 words each. No medical advice. No AI mention. Drive a response.

Return JSON only: {"messages": [{"body": string, "focus": string[]}]}
""",
    _KIND_PLAN: """You write a short coaching DM for when a client's training plan is ready to send.

Write AS the coach, first person, ready to send. Match creator_brain communication_tone when present.

Produce 1 or 2 messages:
1. Tell them the plan/program is ready and the focus for week 1 (use intake goal if present; don't invent exercises).
2. Ask them to reply with questions or confirm they can start this week.

Rules: under 55 words each. No medical advice. No AI mention. Make them reply.

Return JSON only: {"messages": [{"body": string, "focus": string[]}]}
""",
}


def _fallback_event_messages(
    kind: str,
    client: Mapping[str, Any],
    context: Mapping[str, Any],
    event: Mapping[str, Any],
) -> List[Dict[str, Any]]:
    first = _first_name(client)
    if kind == _KIND_CHECKIN:
        weight = event.get("weight")
        react = (
            f"Yo {first}, saw your check-in"
            + (f" at {weight:g} lb" if isinstance(weight, (int, float)) else "")
            + " — solid. How's energy feeling this week?"
        )
        ask = (
            f"{first}, what's the main thing you want to dial in before next check-in? "
            "Reply with one focus."
        )
        return [
            {"body": react, "focus": ["check-in"]},
            {"body": ask, "focus": ["reply ask"]},
        ]
    if kind == _KIND_WORKOUT:
        workout = str(event.get("workout_name") or "that session").strip() or "that session"
        react = f"Yo {first}, beast — {workout} done. How did it feel?"
        ask = f"Any sticking points I should tweak for next time? Hit reply."
        return [
            {"body": react, "focus": ["workout"]},
            {"body": ask, "focus": ["reply ask"]},
        ]
    # plan_review
    return [
        {
            "body": (
                f"Yo {first}, your plan's ready. Open Programs when you can — reply with any "
                "questions before you start week 1."
            ),
            "focus": ["plan ready"],
        },
        {
            "body": (
                f"{first}, can you train this week as written, or do we need to shift days? "
                "Reply either way."
            ),
            "focus": ["confirm start"],
        },
    ]


async def _generate_event_messages(
    coach: Mapping[str, Any],
    client: Mapping[str, Any],
    client_id: str,
    *,
    kind: str,
    event: Mapping[str, Any],
) -> List[Dict[str, Any]]:
    context = coaching_reply_suggest.build_client_context(client_id)
    tone = _creator_brain_tone(str(coach["id"]))
    prompt = _EVENT_SYSTEM_PROMPTS.get(kind) or _EVENT_SYSTEM_PROMPTS[_KIND_CHECKIN]
    payload = {
        "coach_name": coach.get("name") or coach.get("display_name") or coach.get("brand_name"),
        "client_first_name": _first_name(client),
        "client_context": context,
        "creator_brain": {"communication_tone": tone} if tone else None,
        "event": dict(event),
        "event_kind": kind,
    }
    try:
        result = await llm_json.chat_json(
            prompt,
            payload,
            label=f"coach_nurture_{kind}",
            temperature=0.55,
            max_tokens=700,
        )
        raw = result.get("messages") if isinstance(result, dict) else None
        messages: List[Dict[str, Any]] = []
        if isinstance(raw, list):
            for item in raw[:2]:
                if not isinstance(item, dict):
                    continue
                body = str(item.get("body") or "").strip()
                if not body:
                    continue
                focus_raw = item.get("focus")
                focus = [
                    str(f).strip()[:40]
                    for f in (focus_raw if isinstance(focus_raw, list) else [])
                    if str(f).strip()
                ][:2]
                messages.append({"body": body[:2000], "focus": focus})
        if messages:
            return messages
    except Exception as exc:  # noqa: BLE001
        _LOG.info("event nurture LLM fell back (%s): %s", kind, exc)
    return _fallback_event_messages(kind, client, context, event)


async def generate_event_drafts(
    coach: Mapping[str, Any],
    client_id: str,
    *,
    kind: str,
    event: Optional[Mapping[str, Any]] = None,
) -> List[Dict[str, Any]]:
    """Create pending drafts for a notification event. Always refreshes that kind."""
    from app.services.coaching_cohort import coach_can_access_client

    if kind not in _EVENT_KINDS:
        raise ValueError("invalid_kind")
    coach_id = str(coach["id"])
    if not coach_can_access_client(dict(coach), client_id):
        raise PermissionError("client_not_found")

    client_rows = (
        get_coaching_supabase()
        .table("coaching_clients")
        .select("id, coach_id, name, preferred_name, first_name, last_name, email")
        .eq("id", client_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not client_rows:
        raise PermissionError("client_not_found")
    client = client_rows[0]
    owner_coach_id = str(client.get("coach_id") or coach_id)

    messages = await _generate_event_messages(
        coach, client, client_id, kind=kind, event=event or {}
    )
    return _replace_pending_drafts(
        owner_coach_id, client_id, messages, kind=kind
    )


def enqueue_join_drafts(coach_id: str, client_id: str) -> None:
    """Fire-and-forget draft generation after a client joins."""
    key = _lock_key(coach_id, client_id, _KIND_JOIN)
    if key in _GEN_LOCKS:
        return
    _GEN_LOCKS.add(key)

    def _run() -> None:
        try:
            coach_rows = (
                get_coaching_supabase()
                .table("coaching_coaches")
                .select("id, name, brand_name, handle")
                .eq("id", coach_id)
                .limit(1)
                .execute()
                .data
                or []
            )
            if not coach_rows:
                return
            asyncio.run(generate_join_drafts(coach_rows[0], client_id, force=False))
        except Exception:  # noqa: BLE001
            _LOG.exception(
                "nurture draft generation failed coach=%s client=%s", coach_id, client_id
            )
        finally:
            _GEN_LOCKS.discard(key)

    threading.Thread(
        target=_run,
        name=f"nurture-{client_id[:8]}",
        daemon=True,
    ).start()


def enqueue_event_drafts(
    coach_id: str,
    client_id: str,
    *,
    kind: str,
    event: Optional[Mapping[str, Any]] = None,
) -> None:
    """Fire-and-forget drafts after a coach notification (check-in / workout / plan)."""
    if kind not in _EVENT_KINDS or not coach_id or not client_id:
        return
    key = _lock_key(coach_id, client_id, kind)
    if key in _GEN_LOCKS:
        return
    _GEN_LOCKS.add(key)
    event_payload = dict(event or {})

    def _run() -> None:
        try:
            coach_rows = (
                get_coaching_supabase()
                .table("coaching_coaches")
                .select("id, name, brand_name, handle")
                .eq("id", coach_id)
                .limit(1)
                .execute()
                .data
                or []
            )
            if not coach_rows:
                return
            asyncio.run(
                generate_event_drafts(
                    coach_rows[0], client_id, kind=kind, event=event_payload
                )
            )
        except Exception:  # noqa: BLE001
            _LOG.exception(
                "event draft generation failed kind=%s coach=%s client=%s",
                kind,
                coach_id,
                client_id,
            )
        finally:
            _GEN_LOCKS.discard(key)

    threading.Thread(
        target=_run,
        name=f"nurture-{kind}-{client_id[:8]}",
        daemon=True,
    ).start()


def list_pending_for_coach(coach_id: str) -> List[Dict[str, Any]]:
    """Pending drafts (join + event) across the roster."""
    from app.services.coaching_cohort import _jacob_nuno_coach_ids

    coach_ids = [coach_id]
    jn = _jacob_nuno_coach_ids()
    if coach_id in jn:
        coach_ids = sorted(jn)

    cutoff = (datetime.now(timezone.utc) - timedelta(days=_WINDOW_DAYS)).isoformat()
    rows = (
        get_coaching_supabase()
        .table(_TABLE)
        .select(
            "id, coach_id, client_id, kind, sequence_index, body, status, focus, "
            "generated_at, sent_at, updated_at"
        )
        .in_("coach_id", coach_ids)
        .in_("kind", list(_ALL_KINDS))
        .eq("status", "pending")
        .gte("generated_at", cutoff)
        .order("generated_at", desc=True)
        .limit(120)
        .execute()
        .data
        or []
    )
    if not rows:
        return []

    client_ids = sorted({str(r["client_id"]) for r in rows if r.get("client_id")})
    clients = (
        get_coaching_supabase()
        .table("coaching_clients")
        .select("id, name, preferred_name")
        .in_("id", client_ids)
        .execute()
        .data
        or []
    )
    by_id = {str(c["id"]): c for c in clients}
    return [format_draft(r, client=by_id.get(str(r.get("client_id")))) for r in rows]


def ensure_pending_for_recent_clients(coach: Mapping[str, Any]) -> Dict[str, Any]:
    """Catch-up: enqueue draft generation for recent joins still missing drafts."""
    from app.services.coaching_cohort import _jacob_nuno_coach_ids

    coach_id = str(coach["id"])
    coach_ids = [coach_id]
    jn = _jacob_nuno_coach_ids()
    if coach_id in jn:
        coach_ids = sorted(jn)

    cutoff = (datetime.now(timezone.utc) - timedelta(days=_WINDOW_DAYS)).isoformat()
    clients = (
        get_coaching_supabase()
        .table("coaching_clients")
        .select("id, coach_id, created_at, coach_welcome_sent_at")
        .in_("coach_id", coach_ids)
        .gte("created_at", cutoff)
        .order("created_at", desc=True)
        .limit(40)
        .execute()
        .data
        or []
    )
    queued: List[str] = []
    for client in clients:
        cid = str(client.get("id") or "")
        if not cid:
            continue
        # Skip if already welcomed the old way or already has any nurture rows.
        if client.get("coach_welcome_sent_at"):
            continue
        row_coach = str(client.get("coach_id") or coach_id)
        if _existing_rows(row_coach, cid, kind=_KIND_JOIN):
            continue
        enqueue_join_drafts(row_coach, cid)
        queued.append(cid)
    return {"queued": len(queued), "client_ids": queued}


def update_draft_body(coach_id: str, draft_id: str, body: str) -> Dict[str, Any]:
    text = (body or "").strip()
    if not text:
        raise ValueError("empty_body")
    row = _get_draft_for_coach(coach_id, draft_id)
    if row.get("status") != "pending":
        raise ValueError("draft_not_pending")
    updated = (
        get_coaching_supabase()
        .table(_TABLE)
        .update({"body": text[:2000], "updated_at": _now_iso()})
        .eq("id", draft_id)
        .execute()
        .data
        or []
    )
    return format_draft(updated[0] if updated else {**row, "body": text[:2000]})


def dismiss_draft(coach_id: str, draft_id: str) -> Dict[str, Any]:
    row = _get_draft_for_coach(coach_id, draft_id)
    if row.get("status") != "pending":
        return format_draft(row)
    updated = (
        get_coaching_supabase()
        .table(_TABLE)
        .update({"status": "dismissed", "updated_at": _now_iso()})
        .eq("id", draft_id)
        .execute()
        .data
        or []
    )
    return format_draft(updated[0] if updated else {**row, "status": "dismissed"})


def dismiss_client_drafts(coach_id: str, client_id: str) -> int:
    if not coaching_chat._coach_owns_client(coach_id, client_id):
        raise PermissionError("client_not_found")
    rows = (
        get_coaching_supabase()
        .table(_TABLE)
        .update({"status": "dismissed", "updated_at": _now_iso()})
        .eq("coach_id", coach_id)
        .eq("client_id", client_id)
        .eq("kind", _KIND_JOIN)
        .eq("status", "pending")
        .execute()
        .data
        or []
    )
    return len(rows)


def send_draft(coach_id: str, draft_id: str, *, body: Optional[str] = None) -> Dict[str, Any]:
    """Send one pending draft via DM and mark it sent."""
    row = _get_draft_for_coach(coach_id, draft_id)
    if row.get("status") != "pending":
        raise ValueError("draft_not_pending")

    text = (body if body is not None else row.get("body") or "").strip()
    if not text:
        raise ValueError("empty_body")

    send_coach_id, send_client_id = _send_as_coach_and_client(coach_id, row)
    coaching_chat.send_direct_message_for_coach(
        send_coach_id, send_client_id, content=text
    )

    now = _now_iso()
    updated = (
        get_coaching_supabase()
        .table(_TABLE)
        .update(
            {
                "body": text[:2000],
                "status": "sent",
                "sent_at": now,
                "updated_at": now,
            }
        )
        .eq("id", draft_id)
        .execute()
        .data
        or []
    )

    # Stamp welcome-sent so legacy auto-welcome catch-up won't also fire.
    try:
        from app.services import coaching_welcome

        client_rows = (
            get_coaching_supabase()
            .table("coaching_clients")
            .select(
                "id, coach_id, profile_id, email, phone, name, preferred_name, "
                "coach_welcome_sent_at"
            )
            .eq("id", str(row["client_id"]))
            .limit(1)
            .execute()
            .data
            or []
        )
        if client_rows and not client_rows[0].get("coach_welcome_sent_at"):
            coaching_welcome._propagate_welcome_sent(client_rows[0], now)
    except Exception:  # noqa: BLE001
        _LOG.debug("could not stamp welcome_sent after nurture send", exc_info=True)

    return format_draft(updated[0] if updated else {**row, "status": "sent", "body": text})
