"""Weekly member check-ins.

One check-in per calendar week (Monday-anchored, UTC) per client: progress
photos, current weight, and notes. The router handles file upload and passes the
resulting ``photo_urls`` here so this module stays pure and testable.
"""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from app.services.coaching_db import get_coaching_supabase
from app.services.coaching_entitlements import require_entitlement

_DETAIL_COLS = (
    "id, entitlement_id, client_id, coach_id, profile_id, weight, notes, "
    "photo_urls, week_start_date, submitted_at, created_at"
)


class AlreadySubmittedError(Exception):
    """A check-in already exists for this client + calendar week."""


def week_start(d: date) -> date:
    """Monday of the calendar week containing ``d``."""
    return d - timedelta(days=d.weekday())


def _today(today: Optional[date]) -> date:
    return today or datetime.now(timezone.utc).date()


def _find_for_week(client_id: str, ws: date) -> Optional[Dict[str, Any]]:
    res = (
        get_coaching_supabase()
        .table("coaching_checkins")
        .select(_DETAIL_COLS)
        .eq("client_id", client_id)
        .eq("week_start_date", ws.isoformat())
        .limit(1)
        .execute()
    )
    rows = res.data or []
    return rows[0] if rows else None


def _last_checkin(client_id: str) -> Optional[Dict[str, Any]]:
    res = (
        get_coaching_supabase()
        .table("coaching_checkins")
        .select(_DETAIL_COLS)
        .eq("client_id", client_id)
        .order("week_start_date", desc=True)
        .limit(1)
        .execute()
    )
    rows = res.data or []
    return rows[0] if rows else None


def status_for_client(client_id: str, *, today: Optional[date] = None) -> Dict[str, Any]:
    """Current-week check-in status for a client (no entitlement gating).

    Callers that already hold a verified entitlement (e.g. the hub aggregator)
    use this directly; ``get_status`` wraps it with the gate.
    """
    day = _today(today)
    ws = week_start(day)
    next_open = ws + timedelta(days=7)

    existing = _find_for_week(client_id, ws)
    last = existing or _last_checkin(client_id)

    return {
        "week_start_date": ws.isoformat(),
        "submitted_this_week": existing is not None,
        "due_at": next_open.isoformat(),
        "next_opens_at": next_open.isoformat(),
        "days_left": (next_open - day).days,
        "last_checkin": last,
    }


def get_status(profile_id: str, coach_id: str, *, today: Optional[date] = None) -> Dict[str, Any]:
    """Current-week check-in status for the member. Raises PermissionError when
    the profile has no active entitlement for the coach."""
    ent = require_entitlement(profile_id, coach_id)
    return status_for_client(ent["client_id"], today=today)


def submit(
    profile_id: str,
    coach_id: str,
    *,
    weight: Optional[float],
    notes: Optional[str],
    photo_urls: List[str],
    today: Optional[date] = None,
) -> Dict[str, Any]:
    """Persist this week's check-in. Raises AlreadySubmittedError if one already
    exists for the calendar week, PermissionError without an active entitlement."""
    ent = require_entitlement(profile_id, coach_id)
    ws = week_start(_today(today))

    if _find_for_week(ent["client_id"], ws):
        raise AlreadySubmittedError()

    payload = {
        "entitlement_id": ent.get("id"),
        "client_id": ent["client_id"],
        "coach_id": coach_id,
        "profile_id": profile_id,
        "weight": weight,
        "notes": (notes or None),
        "photo_urls": photo_urls or [],
        "week_start_date": ws.isoformat(),
        "submitted_at": datetime.now(timezone.utc).isoformat(),
    }
    res = get_coaching_supabase().table("coaching_checkins").insert(payload).execute()
    rows = res.data or []
    if not rows:
        raise RuntimeError("Failed to save check-in")
    return rows[0]


def get_detail(profile_id: str, checkin_id: str) -> Dict[str, Any]:
    """A single check-in, scoped to the caller. Raises LookupError otherwise."""
    res = (
        get_coaching_supabase()
        .table("coaching_checkins")
        .select(_DETAIL_COLS)
        .eq("id", checkin_id)
        .limit(1)
        .execute()
    )
    rows = res.data or []
    if not rows or rows[0].get("profile_id") != profile_id:
        raise LookupError("checkin_not_found")
    return rows[0]
