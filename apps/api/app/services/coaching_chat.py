"""Coaching chat service — bridges Whop embedded chat to FitFo's DB.

Keeps the coach's Whop connected-account id on coaching_coaches.whop_user_id and
manages coaching_chat_rooms (one row per Whop Chat channel). The router calls
these; this module is the only place that joins Whop ids to coach/client ids.
"""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from app.services import whop_chat
from app.services.coaching_db import get_coaching_supabase

_LOG = logging.getLogger(__name__)

_ROOM_SELECT = (
    "id, coach_id, client_id, name, room_type, whop_channel_type, "
    "whop_experience_id, whop_channel_id, archived_at, created_at, updated_at"
)


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def ensure_coach_whop_user(coach_id: str) -> str:
    """Return the coach's Whop user id, enrolling them as a connected account the
    first time. Persists the id on coaching_coaches so we only sync once."""
    supa = get_coaching_supabase()
    res = (
        supa.table("coaching_coaches")
        .select("id, name, email, whop_user_id")
        .eq("id", coach_id)
        .limit(1)
        .execute()
    )
    rows = res.data or []
    if not rows:
        raise whop_chat.WhopChatError("coach_not_found", status_code=404)
    coach = rows[0]

    existing = (coach.get("whop_user_id") or "").strip()
    if existing:
        return existing

    whop_user_id = whop_chat.ensure_whop_user(
        email=coach.get("email"),
        name=coach.get("name"),
        fitfo_id=str(coach_id),
    )
    supa.table("coaching_coaches").update({"whop_user_id": whop_user_id}).eq(
        "id", coach_id
    ).execute()
    return whop_user_id


def mint_coach_chat_token(coach_id: str) -> str:
    """Ensure the coach has a Whop identity, then mint an embedded-chat token."""
    whop_user_id = ensure_coach_whop_user(coach_id)
    return whop_chat.create_access_token(user_id=whop_user_id)


def list_rooms(coach_id: str) -> List[Dict[str, Any]]:
    supa = get_coaching_supabase()
    res = (
        supa.table("coaching_chat_rooms")
        .select(_ROOM_SELECT)
        .eq("coach_id", coach_id)
        .is_("archived_at", "null")
        .order("created_at", desc=True)
        .execute()
    )
    return res.data or []


def create_room(
    coach_id: str,
    *,
    name: str,
    room_type: str = "group",
    client_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Create a Whop Chat channel and persist it as a room for this coach."""
    created = whop_chat.create_chat_channel(name=name)

    supa = get_coaching_supabase()
    payload: Dict[str, Any] = {
        "coach_id": coach_id,
        "name": (name or "Chat").strip(),
        "room_type": room_type,
        "whop_channel_type": "channel",
        "whop_experience_id": created["experience_id"],
        "whop_channel_id": created["channel_id"],
        "client_id": client_id,
        "updated_at": _now(),
    }
    res = supa.table("coaching_chat_rooms").insert(payload).execute()
    rows = res.data or []
    return rows[0] if rows else payload


def archive_room(coach_id: str, room_id: str) -> bool:
    supa = get_coaching_supabase()
    res = (
        supa.table("coaching_chat_rooms")
        .update({"archived_at": _now(), "updated_at": _now()})
        .eq("id", room_id)
        .eq("coach_id", coach_id)
        .execute()
    )
    return bool(res.data)
