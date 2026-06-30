"""Auto-send the coach's personal welcome DM when a client joins."""

from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from app.services.coaching_db import get_coaching_supabase

_LOG = logging.getLogger(__name__)

WELCOME_WINDOW_DAYS = 14


def _first_name(
    name: Optional[str] = None, preferred_name: Optional[str] = None
) -> str:
    raw = (preferred_name or name or "").strip()
    if not raw:
        return "bro"
    return raw.split()[0] or "bro"


def build_personal_welcome_message(
    *,
    name: Optional[str] = None,
    preferred_name: Optional[str] = None,
) -> str:
    first = _first_name(name, preferred_name)
    return (
        f"Welcome {first}. We're hyped to have you in here. "
        "Fill out the intake, and we'll get you moving this week."
    )


def auto_welcome_client(coach_id: str, client_id: str) -> bool:
    """Send the personal welcome DM once. Returns True if sent on this call."""
    supa = get_coaching_supabase()
    rows = (
        supa.table("coaching_clients")
        .select("id, coach_id, name, preferred_name, coach_welcome_sent_at")
        .eq("id", client_id)
        .eq("coach_id", coach_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows or rows[0].get("coach_welcome_sent_at"):
        return False

    client = rows[0]
    message = build_personal_welcome_message(
        name=client.get("name"),
        preferred_name=client.get("preferred_name"),
    )
    try:
        from app.services import coaching_chat

        coaching_chat.send_direct_message_for_coach(
            coach_id, client_id, content=message
        )
    except Exception as exc:  # noqa: BLE001
        _LOG.warning(
            "auto welcome failed coach=%s client=%s: %s", coach_id, client_id, exc
        )
        return False

    now = datetime.now(timezone.utc).isoformat()
    supa.table("coaching_clients").update({"coach_welcome_sent_at": now}).eq(
        "id", client_id
    ).execute()
    return True


def send_pending_welcomes(coach_id: str) -> Dict[str, Any]:
    """Catch up welcomes for recent clients who never got the auto DM."""
    supa = get_coaching_supabase()
    cutoff = (
        datetime.now(timezone.utc) - timedelta(days=WELCOME_WINDOW_DAYS)
    ).isoformat()
    rows = (
        supa.table("coaching_clients")
        .select("id")
        .eq("coach_id", coach_id)
        .is_("coach_welcome_sent_at", "null")
        .gte("created_at", cutoff)
        .order("created_at", desc=True)
        .limit(25)
        .execute()
        .data
        or []
    )
    sent: List[str] = []
    for row in rows:
        cid = str(row.get("id") or "")
        if cid and auto_welcome_client(coach_id, cid):
            sent.append(cid)
    return {"sent": len(sent), "client_ids": sent}
