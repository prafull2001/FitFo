"""Client-facing Whop chat — member community + direct coach thread.

Mirrors app.services.coaching_chat (the coach side) but for FitFo members: each
client is enrolled as a Whop connected account (id persisted on
coaching_clients.whop_user_id) so we can mint embedded-chat tokens, and rooms are
get-or-created in coaching_chat_rooms:

  * community — one shared room per coach (room_type='community')
  * direct    — one room per coach-client (room_type='private', client_id set)

Entitlement gating is the router's job (via coaching_entitlements); this module
assumes the caller is already authorized.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from app.services import coaching_chat, whop_chat
from app.services.coaching_db import get_coaching_supabase

_ROOM_SELECT = (
    "id, coach_id, client_id, name, room_type, whop_channel_type, "
    "whop_experience_id, whop_channel_id, archived_at, created_at, updated_at"
)
_CLIENT_COLS = "id, coach_id, profile_id, name, email, whop_user_id"


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _get_client(profile_id: str) -> Optional[Dict[str, Any]]:
    res = (
        get_coaching_supabase()
        .table("coaching_clients")
        .select(_CLIENT_COLS)
        .eq("profile_id", profile_id)
        .limit(1)
        .execute()
    )
    rows = res.data or []
    return rows[0] if rows else None


def _get_client_by_id(client_id: str) -> Optional[Dict[str, Any]]:
    res = (
        get_coaching_supabase()
        .table("coaching_clients")
        .select(_CLIENT_COLS)
        .eq("id", client_id)
        .limit(1)
        .execute()
    )
    rows = res.data or []
    return rows[0] if rows else None


def ensure_client_whop_user(client: Dict[str, Any]) -> str:
    """Return the client's Whop user id, enrolling them as a connected account the
    first time and persisting it on coaching_clients."""
    existing = (client.get("whop_user_id") or "").strip()
    if existing:
        return existing

    whop_user_id = whop_chat.ensure_whop_user(
        email=client.get("email"),
        name=client.get("name"),
        fitfo_id=str(client["id"]),
    )
    get_coaching_supabase().table("coaching_clients").update(
        {"whop_user_id": whop_user_id}
    ).eq("id", client["id"]).execute()
    return whop_user_id


def mint_client_chat_token(profile_id: str) -> str:
    """Ensure the member has a Whop identity, then mint an embedded-chat token."""
    client = _get_client(profile_id)
    if not client:
        raise PermissionError("not_linked")
    whop_user_id = ensure_client_whop_user(client)
    return whop_chat.create_access_token(user_id=whop_user_id)


def _find_room(
    coach_id: str, *, room_type: str, client_id: Optional[str]
) -> Optional[Dict[str, Any]]:
    query = (
        get_coaching_supabase()
        .table("coaching_chat_rooms")
        .select(_ROOM_SELECT)
        .eq("coach_id", coach_id)
        .eq("room_type", room_type)
        .is_("archived_at", "null")
    )
    if client_id is not None:
        query = query.eq("client_id", client_id)
    rows = query.limit(1).execute().data or []
    return rows[0] if rows else None


def _create_room(
    coach_id: str, *, name: str, room_type: str, client_id: Optional[str] = None
) -> Dict[str, Any]:
    created = whop_chat.create_chat_channel(name=name)
    payload: Dict[str, Any] = {
        "coach_id": coach_id,
        "name": name,
        "room_type": room_type,
        "whop_channel_type": "channel",
        "whop_experience_id": created["experience_id"],
        "whop_channel_id": created["channel_id"],
        "client_id": client_id,
        "updated_at": _now(),
    }
    res = get_coaching_supabase().table("coaching_chat_rooms").insert(payload).execute()
    rows = res.data or []
    return rows[0] if rows else payload


def _create_direct_room(coach_id: str, client_id: str, *, name: str) -> Dict[str, Any]:
    """Create a real Whop DM, whose members can read and send in the room."""
    client = _get_client_by_id(client_id)
    if not client:
        raise PermissionError("not_linked")

    client_user_id = ensure_client_whop_user(client)
    coach_user_id = coaching_chat.ensure_coach_whop_user(coach_id)
    channel_id = whop_chat.create_dm_channel(
        user_ids=[coach_user_id, client_user_id],
        name=name,
    )
    payload: Dict[str, Any] = {
        "coach_id": coach_id,
        "name": name,
        "room_type": "private",
        "whop_channel_type": "dm",
        "whop_experience_id": None,
        "whop_channel_id": channel_id,
        "client_id": client_id,
        "updated_at": _now(),
    }
    res = get_coaching_supabase().table("coaching_chat_rooms").insert(payload).execute()
    rows = res.data or []
    return rows[0] if rows else payload


def find_community_room(coach_id: str) -> Optional[Dict[str, Any]]:
    """Existing community room for a coach, or None (no Whop calls)."""
    return _find_room(coach_id, room_type="community", client_id=None)


def find_direct_room(coach_id: str, client_id: str) -> Optional[Dict[str, Any]]:
    """Existing direct room for a coach-client, or None (no Whop calls)."""
    return _find_room(coach_id, room_type="private", client_id=client_id)


def get_or_create_community_room(
    coach_id: str, offer_id: Optional[str] = None, *, name: str = "Member Community"
) -> Dict[str, Any]:
    existing = _find_room(coach_id, room_type="community", client_id=None)
    if existing:
        _configure_existing_room(existing)
        return existing
    return _create_room(coach_id, name=name, room_type="community")


def get_or_create_direct_room(
    coach_id: str, client_id: str, *, name: str = "Coach Chat"
) -> Dict[str, Any]:
    existing = _find_room(coach_id, room_type="private", client_id=client_id)
    if existing:
        return _upgrade_direct_room(existing)
    return _create_direct_room(coach_id, client_id, name=name)


def _configure_existing_room(room: Dict[str, Any]) -> None:
    """Apply the embedded-chat defaults to rooms created before this setting."""
    if room.get("whop_channel_type") not in (None, "", "channel"):
        return
    channel_id = (room.get("whop_channel_id") or "").strip()
    if channel_id:
        whop_chat.configure_chat_channel(channel_id)


def _upgrade_direct_room(room: Dict[str, Any]) -> Dict[str, Any]:
    """Migrate legacy private Chat experiences to a member-accessible Whop DM."""
    if room.get("whop_channel_type") == "dm":
        return room

    coach_id = str(room.get("coach_id") or "")
    client_id = str(room.get("client_id") or "")
    if not coach_id or not client_id:
        raise PermissionError("not_linked")

    client = _get_client_by_id(client_id)
    if not client:
        raise PermissionError("not_linked")

    client_user_id = ensure_client_whop_user(client)
    coach_user_id = coaching_chat.ensure_coach_whop_user(coach_id)
    channel_id = whop_chat.create_dm_channel(
        user_ids=[coach_user_id, client_user_id],
        name=str(room.get("name") or "Coach Chat"),
    )
    updates = {
        "whop_channel_type": "dm",
        "whop_experience_id": None,
        "whop_channel_id": channel_id,
        "updated_at": _now(),
    }
    res = (
        get_coaching_supabase()
        .table("coaching_chat_rooms")
        .update(updates)
        .eq("id", room["id"])
        .execute()
    )
    rows = res.data or []
    return rows[0] if rows else {**room, **updates}
