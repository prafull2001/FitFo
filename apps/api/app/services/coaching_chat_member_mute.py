"""Coach moderation: timed posting mutes for members in shared chat channels.

A muted client cannot post in the coach's group channels (general/ask).
Announcements are already coach-only and the private direct thread stays open
so a muted member can still reach their coach. ``muted_until`` null means the
mute lasts until the coach lifts it.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from app.services.coaching_db import get_coaching_supabase

_TABLE = "coaching_chat_member_mutes"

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
        "client_id": str(row.get("client_id") or ""),
        "muted_until": row.get("muted_until"),
        "created_at": row.get("created_at"),
    }


def get_active_mute(coach_id: str, client_id: str) -> Optional[Dict[str, Any]]:
    """The client's active mute for this coach, or None (expired mutes are pruned)."""
    if not coach_id or not client_id:
        return None
    rows = (
        get_coaching_supabase()
        .table(_TABLE)
        .select("coach_id, client_id, muted_until, created_at")
        .eq("coach_id", coach_id)
        .eq("client_id", client_id)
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
        clear_mute(coach_id, client_id)
        return None
    return _row_payload(row)


def list_mutes(coach_id: str) -> List[Dict[str, Any]]:
    """All active mutes for a coach (expired ones filtered out, best-effort pruned)."""
    rows = (
        get_coaching_supabase()
        .table(_TABLE)
        .select("coach_id, client_id, muted_until, created_at")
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
            clear_mute(coach_id, str(row.get("client_id") or ""))
            continue
        active.append(_row_payload(row))
    return active


def set_mute(coach_id: str, client_id: str, *, duration: str) -> Dict[str, Any]:
    """Mute a client for a preset duration (``1h``/``24h``/``7d``/``forever``)."""
    clean = (duration or "").strip().lower()
    if clean not in MUTE_DURATIONS:
        raise ValueError("invalid_mute_duration")
    seconds = MUTE_DURATIONS[clean]
    muted_until = (
        (_now() + timedelta(seconds=seconds)).isoformat() if seconds is not None else None
    )
    payload = {
        "coach_id": coach_id,
        "client_id": client_id,
        "muted_until": muted_until,
        "updated_at": _now().isoformat(),
    }
    (
        get_coaching_supabase()
        .table(_TABLE)
        .upsert(payload, on_conflict="coach_id,client_id")
        .execute()
    )
    return {"coach_id": coach_id, "client_id": client_id, "muted_until": muted_until}


def clear_mute(coach_id: str, client_id: str) -> None:
    if not coach_id or not client_id:
        return
    (
        get_coaching_supabase()
        .table(_TABLE)
        .delete()
        .eq("coach_id", coach_id)
        .eq("client_id", client_id)
        .execute()
    )
