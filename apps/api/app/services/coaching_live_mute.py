"""Coach moderation: timed chat mutes for live stream participants.

A muted participant can still watch/listen but cannot post in the live chat.
Mutes are keyed on the session host's ``coach_id`` (shared by duo co-hosts) and
the participant's profile ``user_id``. ``muted_until`` null means the mute lasts
until a coach lifts it.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from app.services.coaching_db import get_coaching_supabase

_TABLE = "coaching_live_chat_mutes"


class MutedError(Exception):
    """Raised when a muted participant attempts to post in live chat."""

# Durations the coach UI offers, in seconds. None = forever.
MUTE_DURATIONS: Dict[str, Optional[int]] = {
    "1h": 3600,
    "24h": 86400,
    "7d": 604800,
    "forever": None,
}


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _parse_ts(value: Any) -> Optional[datetime]:
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed


def _row_payload(row: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "coach_id": str(row.get("coach_id") or ""),
        "user_id": str(row.get("user_id") or ""),
        "muted_until": row.get("muted_until"),
        "muted_by": row.get("muted_by"),
        "created_at": row.get("created_at"),
    }


def is_muted(coach_id: str, user_id: str) -> bool:
    """Whether the participant has an active (non-expired) mute for this coach."""
    return get_active_mute(coach_id, user_id) is not None


def get_active_mute(coach_id: str, user_id: str) -> Optional[Dict[str, Any]]:
    if not coach_id or not user_id:
        return None
    rows = (
        get_coaching_supabase()
        .table(_TABLE)
        .select("coach_id, user_id, muted_until, muted_by, created_at")
        .eq("coach_id", coach_id)
        .eq("user_id", user_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        return None
    row = rows[0]
    until = _parse_ts(row.get("muted_until"))
    if until is not None and until <= _now():
        clear_mute(coach_id, user_id)
        return None
    return _row_payload(row)


def list_mutes(coach_id: str) -> List[Dict[str, Any]]:
    """All active mutes for a coach (expired ones filtered out, best-effort pruned)."""
    rows = (
        get_coaching_supabase()
        .table(_TABLE)
        .select("coach_id, user_id, muted_until, muted_by, created_at")
        .eq("coach_id", coach_id)
        .execute()
        .data
        or []
    )
    active: List[Dict[str, Any]] = []
    now = _now()
    for row in rows:
        until = _parse_ts(row.get("muted_until"))
        if until is not None and until <= now:
            clear_mute(coach_id, str(row.get("user_id") or ""))
            continue
        active.append(_row_payload(row))
    return active


def set_mute(
    coach_id: str,
    user_id: str,
    *,
    duration: str,
    muted_by: Optional[str] = None,
    reason: Optional[str] = None,
) -> Dict[str, Any]:
    """Mute a participant for a preset duration (``1h``/``24h``/``7d``/``forever``)."""
    clean = (duration or "").strip().lower()
    if clean not in MUTE_DURATIONS:
        raise ValueError("invalid_mute_duration")
    if not user_id:
        raise ValueError("invalid_user")
    seconds = MUTE_DURATIONS[clean]
    muted_until = (
        (_now() + timedelta(seconds=seconds)).isoformat() if seconds is not None else None
    )
    payload = {
        "coach_id": coach_id,
        "user_id": user_id,
        "muted_until": muted_until,
        "muted_by": muted_by or coach_id,
        "reason": reason,
        "updated_at": _now().isoformat(),
    }
    (
        get_coaching_supabase()
        .table(_TABLE)
        .upsert(payload, on_conflict="coach_id,user_id")
        .execute()
    )
    return {
        "coach_id": coach_id,
        "user_id": user_id,
        "muted_until": muted_until,
        "muted_by": payload["muted_by"],
    }


def clear_mute(coach_id: str, user_id: str) -> None:
    if not coach_id or not user_id:
        return
    (
        get_coaching_supabase()
        .table(_TABLE)
        .delete()
        .eq("coach_id", coach_id)
        .eq("user_id", user_id)
        .execute()
    )
