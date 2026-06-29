"""Coaching chat service — bridges Whop embedded chat to FitFo's DB.

Keeps the coach's Whop connected-account id on coaching_coaches.whop_user_id and
manages coaching_chat_rooms (one row per Whop Chat channel). The router calls
these; this module is the only place that joins Whop ids to coach/client ids.
"""

from __future__ import annotations

import logging
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from app.services import whop_chat
from app.services.coaching_db import get_coaching_supabase

_LOG = logging.getLogger(__name__)

_ROOM_SELECT = (
    "id, coach_id, client_id, name, room_type, whop_channel_type, "
    "whop_experience_id, whop_channel_id, whop_community_user_id, "
    "archived_at, created_at, updated_at"
)


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _coach_chat_display_name(coach: Dict[str, Any]) -> str:
    for key in ("brand_name", "name", "handle"):
        value = (coach.get(key) or "").strip()
        if value:
            return value
    email = (coach.get("email") or "").strip()
    if "@" in email:
        return email.split("@", 1)[0]
    return "Coach"


def ensure_coach_whop_user(coach_id: str) -> str:
    """Return the coach's Whop user id, enrolling them as a connected account the
    first time. Persists the id on coaching_coaches so we only sync once."""
    supa = get_coaching_supabase()
    res = (
        supa.table("coaching_coaches")
        .select("id, name, brand_name, handle, email, whop_user_id")
        .eq("id", coach_id)
        .limit(1)
        .execute()
    )
    rows = res.data or []
    if not rows:
        raise whop_chat.WhopChatError("coach_not_found", status_code=404)
    coach = rows[0]
    display_name = _coach_chat_display_name(coach)

    existing = (coach.get("whop_user_id") or "").strip()
    if existing:
        whop_chat.sync_user_display_name(user_id=existing, name=display_name)
        return existing

    whop_user_id = whop_chat.ensure_whop_user(
        email=coach.get("email"),
        name=display_name,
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
    try:
        from app.services import coaching_client_chat

        coaching_client_chat.ensure_standard_shared_rooms(coach_id)
    except Exception as exc:  # noqa: BLE001 — listing still works if provision fails
        _LOG.warning("ensure_standard_shared_rooms coach=%s: %s", coach_id, exc)
    res = (
        supa.table("coaching_chat_rooms")
        .select(_ROOM_SELECT)
        .eq("coach_id", coach_id)
        .is_("archived_at", "null")
        .order("created_at", desc=True)
        .execute()
    )
    rooms = res.data or []
    # Heal legacy experience-backed rooms so the embedded ChatElement can load.
    return [_ensure_room_accessible(room) for room in rooms]


def _coach_room_member(coach_id: str, *, slug: str) -> str:
    """Mint a silent placeholder member so a coach room is a loadable Whop DM.

    Whop Chat *experiences* are only readable by users with access to the product
    that contains them — which we never grant — so the embedded ChatElement hangs
    on its loading skeleton forever. A DM is member-gated and loads, but Whop keys
    a DM by its exact participant set and requires at least two members. We mint
    one unique placeholder per room (``slug``) so the coach is a real member and
    each room stays a distinct channel.
    """
    coach = (
        get_coaching_supabase()
        .table("coaching_coaches")
        .select("email")
        .eq("id", coach_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    coach_email = str(coach[0].get("email") or "") if coach else ""
    local, separator, domain = coach_email.partition("@")
    if not local or not separator or not domain:
        raise whop_chat.WhopChatError("coach_email_missing_for_room")
    return whop_chat.ensure_whop_user(
        email=f"{local}+room-{slug}@{domain}",
        name="FitFo Room",
        fitfo_id=f"room:{coach_id}:{slug}",
    )


def _provision_room_channel(coach_id: str, *, name: str) -> Dict[str, str]:
    """Create a member-accessible Whop DM channel owned by the coach."""
    coach_user_id = ensure_coach_whop_user(coach_id)
    slug = uuid.uuid4().hex[:12]
    placeholder_id = _coach_room_member(coach_id, slug=slug)
    channel_id = whop_chat.create_dm_channel(
        user_ids=[coach_user_id, placeholder_id],
        name=(name or "Chat").strip(),
    )
    return {"channel_id": channel_id, "placeholder_id": placeholder_id}


def create_room(
    coach_id: str,
    *,
    name: str,
    room_type: str = "group",
    client_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Create a member-accessible chat room the coach can actually open.

    Private rooms are real coach/client DMs, shared with the native FitFo chat
    surface. Other coach-created rooms keep their coach-owned placeholder so
    they remain distinct and loadable in Whop Embedded Chat.
    """
    if room_type == "private":
        if not client_id:
            raise ValueError("client_required")
        # Import lazily: coaching_client_chat already depends on this module for
        # the coach's Whop identity, so importing it at module load would cycle.
        from app.services import coaching_client_chat

        return coaching_client_chat.get_or_create_direct_room(
            coach_id, client_id, name=(name or "Coach Chat").strip()
        )

    created = _provision_room_channel(coach_id, name=name)

    supa = get_coaching_supabase()
    payload: Dict[str, Any] = {
        "coach_id": coach_id,
        "name": (name or "Chat").strip(),
        "room_type": room_type,
        "whop_channel_type": "dm",
        "whop_experience_id": None,
        "whop_channel_id": created["channel_id"],
        "whop_community_user_id": created["placeholder_id"],
        "client_id": client_id,
        "updated_at": _now(),
    }
    res = supa.table("coaching_chat_rooms").insert(payload).execute()
    rows = res.data or []
    return rows[0] if rows else payload


def _ensure_room_accessible(room: Dict[str, Any]) -> Dict[str, Any]:
    """Upgrade a legacy experience-backed room to a member DM, once.

    Rooms created before the DM switch point at a Whop Chat *experience* the coach
    can't read, so they never load. Re-provision them as a coach-owned DM and
    persist the new channel. Best-effort: if Whop is unreachable we return the row
    untouched so listing still succeeds.
    """
    if room.get("whop_channel_type") not in (None, "", "channel"):
        return room
    coach_id = str(room.get("coach_id") or "")
    room_id = room.get("id")
    if not coach_id or not room_id:
        return room
    try:
        created = _provision_room_channel(coach_id, name=str(room.get("name") or "Chat"))
    except Exception as exc:  # noqa: BLE001 — keep listing resilient
        _LOG.warning("chat_room_upgrade_failed room=%s: %s", room_id, exc)
        return room

    updates = {
        "whop_channel_type": "dm",
        "whop_experience_id": None,
        "whop_channel_id": created["channel_id"],
        "whop_community_user_id": created["placeholder_id"],
        "updated_at": _now(),
    }
    res = (
        get_coaching_supabase()
        .table("coaching_chat_rooms")
        .update(updates)
        .eq("id", room_id)
        .eq("coach_id", coach_id)
        .execute()
    )
    rows = res.data or []
    return rows[0] if rows else {**room, **updates}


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
