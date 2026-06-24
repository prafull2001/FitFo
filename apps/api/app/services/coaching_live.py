"""Live coaching calls.

A coach schedules a live with an external join_url (no native video). Members
with an active entitlement for that coach see its scheduled/live/replay state and
can submit questions. All member-facing reads/writes gate on the entitlement.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from app.services.coaching_db import get_coaching_supabase
from app.services.coaching_entitlements import require_entitlement

_SESSION_COLS = (
    "id, coach_id, offer_id, title, description, scheduled_start_at, "
    "scheduled_end_at, status, join_url, replay_url, created_at, updated_at"
)
_QUESTION_COLS = "id, session_id, client_id, profile_id, body, answer_body, answered_at, created_at"

_CREATE_FIELDS = (
    "title", "description", "offer_id", "scheduled_start_at",
    "scheduled_end_at", "status", "join_url", "replay_url",
)


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _parse_dt(value: Optional[str]) -> Optional[datetime]:
    if not value:
        return None
    try:
        dt = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def derive_status(session: Dict[str, Any], now: Optional[datetime] = None) -> str:
    """Map stored status + schedule to a member-facing state.

    One of: scheduled | live | replay | ended | cancelled.
    """
    now = now or _now()
    raw = (session.get("status") or "scheduled").lower()
    if raw == "cancelled":
        return "cancelled"
    if raw == "live":
        return "live"

    start = _parse_dt(session.get("scheduled_start_at"))
    end = _parse_dt(session.get("scheduled_end_at"))

    if raw == "ended" or (end and now > end):
        return "replay" if session.get("replay_url") else "ended"
    if start and end and start <= now <= end:
        return "live"
    if start and end is None and now >= start:
        return "live"
    return "scheduled"


def list_for_member(
    profile_id: str, coach_id: str, *, now: Optional[datetime] = None
) -> List[Dict[str, Any]]:
    """Entitlement-gated list of the coach's lives (cancelled excluded), each with
    a derived member-facing status."""
    require_entitlement(profile_id, coach_id)
    res = (
        get_coaching_supabase()
        .table("coaching_live_sessions")
        .select(_SESSION_COLS)
        .eq("coach_id", coach_id)
        .order("scheduled_start_at", desc=True)
        .execute()
    )
    out: List[Dict[str, Any]] = []
    for s in res.data or []:
        status = derive_status(s, now)
        if status == "cancelled":
            continue
        row = dict(s)
        row["status"] = status
        out.append(row)
    return out


def _get_session(session_id: str) -> Optional[Dict[str, Any]]:
    res = (
        get_coaching_supabase()
        .table("coaching_live_sessions")
        .select(_SESSION_COLS)
        .eq("id", session_id)
        .limit(1)
        .execute()
    )
    rows = res.data or []
    return rows[0] if rows else None


def ask_question(profile_id: str, session_id: str, body: str) -> Dict[str, Any]:
    """Submit a question for a live. Gated to the session's coach entitlement."""
    session = _get_session(session_id)
    if not session:
        raise LookupError("session_not_found")
    ent = require_entitlement(profile_id, session["coach_id"])

    text = (body or "").strip()
    if not text:
        raise ValueError("empty_question")

    payload = {
        "session_id": session_id,
        "client_id": ent.get("client_id"),
        "profile_id": profile_id,
        "body": text[:2000],
    }
    res = get_coaching_supabase().table("coaching_live_questions").insert(payload).execute()
    rows = res.data or []
    if not rows:
        raise RuntimeError("Failed to submit question")
    return rows[0]


def list_questions(profile_id: str, session_id: str) -> List[Dict[str, Any]]:
    """Questions for a live, gated to the session's coach entitlement."""
    session = _get_session(session_id)
    if not session:
        raise LookupError("session_not_found")
    require_entitlement(profile_id, session["coach_id"])
    res = (
        get_coaching_supabase()
        .table("coaching_live_questions")
        .select(_QUESTION_COLS)
        .eq("session_id", session_id)
        .order("created_at", desc=False)
        .execute()
    )
    return res.data or []


def summary_for_coach(coach_id: str, *, now: Optional[datetime] = None) -> Dict[str, Any]:
    """The single most relevant live for the Coach Hub card (no gating).

    Priority: live now > soonest upcoming > most recent replay > none.
    """
    now = now or _now()
    sessions = list_coach_sessions(coach_id)
    enriched = []
    for s in sessions:
        status = derive_status(s, now)
        if status == "cancelled":
            continue
        enriched.append((status, s))

    def _summary(status: str, s: Dict[str, Any]) -> Dict[str, Any]:
        return {
            "status": status,
            "id": s.get("id"),
            "title": s.get("title"),
            "scheduledStartAt": s.get("scheduled_start_at"),
            "joinUrl": s.get("join_url"),
            "replayUrl": s.get("replay_url"),
        }

    live = [s for st, s in enriched if st == "live"]
    if live:
        return _summary("live", live[0])

    upcoming = sorted(
        [s for st, s in enriched if st == "scheduled" and _parse_dt(s.get("scheduled_start_at"))],
        key=lambda s: _parse_dt(s.get("scheduled_start_at")),
    )
    if upcoming:
        return _summary("scheduled", upcoming[0])

    replays = [s for st, s in enriched if st == "replay"]
    if replays:
        return _summary("replay", replays[0])

    return {"status": "none"}


# ── Coach side ───────────────────────────────────────────────────────────


def create_session(coach_id: str, **fields: Any) -> Dict[str, Any]:
    payload: Dict[str, Any] = {"coach_id": coach_id}
    for key in _CREATE_FIELDS:
        if fields.get(key) is not None:
            payload[key] = fields[key]
    if not payload.get("title"):
        raise ValueError("title_required")
    res = get_coaching_supabase().table("coaching_live_sessions").insert(payload).execute()
    rows = res.data or []
    if not rows:
        raise RuntimeError("Failed to create live session")
    return rows[0]


def list_coach_sessions(coach_id: str) -> List[Dict[str, Any]]:
    res = (
        get_coaching_supabase()
        .table("coaching_live_sessions")
        .select(_SESSION_COLS)
        .eq("coach_id", coach_id)
        .order("scheduled_start_at", desc=True)
        .execute()
    )
    return res.data or []


def update_session(coach_id: str, session_id: str, **fields: Any) -> Dict[str, Any]:
    patch: Dict[str, Any] = {}
    for key in _CREATE_FIELDS:
        if fields.get(key) is not None:
            patch[key] = fields[key]
    if not patch:
        raise ValueError("no_fields")
    patch["updated_at"] = _now().isoformat()
    res = (
        get_coaching_supabase()
        .table("coaching_live_sessions")
        .update(patch)
        .eq("id", session_id)
        .eq("coach_id", coach_id)
        .execute()
    )
    rows = res.data or []
    if not rows:
        raise LookupError("session_not_found")
    return rows[0]
