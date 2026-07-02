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
    coach_email = str(coach.get("email") or "").strip()

    existing = (coach.get("whop_user_id") or "").strip()
    _LOG.info(
        "whop_provision actor_type=coach actor_id=%s email_present=%s "
        "whop_user_id_present=%s",
        coach_id,
        bool(coach_email),
        bool(existing),
    )
    if existing:
        whop_chat.sync_user_display_name(user_id=existing, name=display_name)
        return existing

    whop_user_id = whop_chat.ensure_whop_user(
        email=coach.get("email"),
        name=display_name,
        fitfo_id=str(coach_id),
        require_email=True,
    )
    supa.table("coaching_coaches").update({"whop_user_id": whop_user_id}).eq(
        "id", coach_id
    ).execute()
    return whop_user_id


def mint_coach_chat_token(coach_id: str) -> str:
    """Ensure the coach has a Whop identity, then mint an embedded-chat token."""
    whop_user_id = ensure_coach_whop_user(coach_id)
    return whop_chat.create_access_token(user_id=whop_user_id)


def format_chat_message(message: Dict[str, Any]) -> Dict[str, Any]:
    """Normalize a raw Whop message into the native client's message shape.

    Mirrors `coaching_client_chat`'s router payload so the mobile coach thread
    and the client thread render from one contract.
    """
    author = message.get("user") or {}
    attachments: List[Dict[str, Any]] = []
    for raw in message.get("attachments") or []:
        if not isinstance(raw, dict):
            continue
        url = raw.get("url")
        if not url and isinstance(raw.get("file"), dict):
            url = raw["file"].get("url")
        if not url:
            continue
        attachments.append(
            {
                "id": str(raw.get("id") or raw.get("file_id") or ""),
                "url": str(url),
                "content_type": str(
                    raw.get("content_type")
                    or (raw.get("file") or {}).get("content_type")
                    or ""
                ),
                "filename": str(
                    raw.get("filename") or (raw.get("file") or {}).get("filename") or ""
                ),
            }
        )

    message_type = str(message.get("message_type") or "text")
    if attachments and message_type == "text":
        first_type = attachments[0].get("content_type") or ""
        message_type = "video" if first_type.startswith("video/") else "image"

    payload: Dict[str, Any] = {
        "id": str(message.get("id") or ""),
        "content": str(message.get("content") or ""),
        "created_at": message.get("created_at"),
        "message_type": message_type,
        "attachments": attachments,
        "author": {
            "id": str(author.get("id") or ""),
            "name": author.get("name") or author.get("username") or "Member",
            "is_coach": bool(author.get("is_coach")),
        },
    }
    if author.get("client_id"):
        payload["author"]["client_id"] = str(author["client_id"])
    return payload


def _coach_owns_client(coach_id: str, client_id: str) -> bool:
    """Guard: the direct thread is only reachable for the coach's own client."""
    rows = (
        get_coaching_supabase()
        .table("coaching_clients")
        .select("id, coach_id")
        .eq("id", client_id)
        .eq("coach_id", coach_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    return bool(rows)


def _direct_channel_for_coach(coach_id: str, client_id: str) -> tuple[str, str]:
    """Resolve the coach's Whop identity + the client's direct channel id."""
    if not _coach_owns_client(coach_id, client_id):
        raise PermissionError("client_not_found")
    from app.services import coaching_client_chat

    room = coaching_client_chat.get_or_create_direct_room(coach_id, client_id)
    channel_id = str(room.get("whop_channel_id") or "")
    if not channel_id:
        raise whop_chat.WhopChatError("chat_channel_missing")
    coach_user_id = ensure_coach_whop_user(coach_id)
    return coach_user_id, channel_id


def _stamp_is_coach(
    messages: List[Dict[str, Any]], *, coach_user_id: str
) -> List[Dict[str, Any]]:
    """Mark each raw Whop message's user as coach or member before formatting."""
    stamped: List[Dict[str, Any]] = []
    for message in messages:
        user = dict(message.get("user") or {})
        user["is_coach"] = str(user.get("id") or "") == coach_user_id
        stamped.append({**message, "user": user})
    return stamped


def get_direct_thread_for_coach(coach_id: str, client_id: str) -> Dict[str, Any]:
    """The coach's view of their 1:1 thread with a client."""
    coach_user_id, channel_id = _direct_channel_for_coach(coach_id, client_id)
    messages = whop_chat.list_messages_as_user(user_id=coach_user_id, channel_id=channel_id)
    messages = _stamp_is_coach(messages, coach_user_id=coach_user_id)
    return {
        "current_user_id": coach_user_id,
        "messages": [format_chat_message(m) for m in messages],
    }


def send_direct_message_for_coach(
    coach_id: str, client_id: str, *, content: str
) -> Dict[str, Any]:
    """Post a message to a client's direct thread as the coach."""
    text = (content or "").strip()
    if not text:
        raise ValueError("empty_message")
    coach_user_id, channel_id = _direct_channel_for_coach(coach_id, client_id)
    message = whop_chat.create_message_as_user(
        user_id=coach_user_id, channel_id=channel_id, content=text
    )
    formatted = format_chat_message(message)
    try:
        from app.services import coaching_chat_notifications

        coach_row = (
            get_coaching_supabase()
            .table("coaching_coaches")
            .select("id, name, brand_name, handle, email")
            .eq("id", coach_id)
            .limit(1)
            .execute()
            .data
            or [{}]
        )[0]
        coaching_chat_notifications.notify_new_chat_message(
            coach_id=str(coach_id),
            chat_kind="direct",
            author_name=_coach_chat_display_name(coach_row),
            content=text,
            message_id=str(formatted.get("id") or message.get("id") or ""),
            sender_is_coach=True,
            client_id=client_id,
        )
    except Exception:  # noqa: BLE001
        pass
    return formatted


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

    Enrolled with no email so Whop keys it by ``metadata.fitfo_id`` — reusing the
    coach's real inbox would collapse the placeholder onto the coach's own
    connected account (Whop dedupes by email) and the DM would have a single
    participant.
    """
    return whop_chat.ensure_whop_user(
        email=None,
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


_SHARED_ROOM_KINDS = {"announcement", "general", "ask", "community"}


def _get_room_for_coach(coach_id: str, room_id: str) -> Dict[str, Any]:
    rows = (
        get_coaching_supabase()
        .table("coaching_chat_rooms")
        .select(_ROOM_SELECT)
        .eq("id", room_id)
        .eq("coach_id", coach_id)
        .is_("archived_at", "null")
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        raise PermissionError("room_not_found")
    return rows[0]


def _room_chat_kind(room: Dict[str, Any]) -> str:
    room_type = str(room.get("room_type") or "")
    if room_type == "community":
        return "general"
    if room_type == "private":
        return "direct"
    return room_type


def _client_roster_by_whop_id(coach_id: str) -> Dict[str, Dict[str, str]]:
    """Map each enrolled client's Whop user id to their FitFo id + display name."""
    from app.services.coaching_client_chat import _client_chat_display_name

    rows = (
        get_coaching_supabase()
        .table("coaching_clients")
        .select("id, coach_id, profile_id, name, preferred_name, email, whop_user_id")
        .eq("coach_id", coach_id)
        .not_.is_("whop_user_id", "null")
        .execute()
        .data
        or []
    )
    roster: Dict[str, Dict[str, str]] = {}
    for row in rows:
        whop_id = str(row.get("whop_user_id") or "").strip()
        if whop_id:
            roster[whop_id] = {
                "client_id": str(row.get("id") or ""),
                "name": _client_chat_display_name(row),
            }
    return roster


def _label_room_messages_for_coach(
    messages: List[Dict[str, Any]], *, coach_id: str, coach_user_id: str
) -> List[Dict[str, Any]]:
    """Stamp coach flag, FitFo display names, and client ids for moderation."""
    coach_row = (
        get_coaching_supabase()
        .table("coaching_coaches")
        .select("id, name, brand_name, handle, email")
        .eq("id", coach_id)
        .limit(1)
        .execute()
        .data
        or [{}]
    )[0]
    coach_name = _coach_chat_display_name(coach_row)
    roster = _client_roster_by_whop_id(coach_id)
    labeled: List[Dict[str, Any]] = []
    for message in messages:
        user = dict(message.get("user") or {})
        author_id = str(user.get("id") or "")
        user["is_coach"] = author_id == coach_user_id
        if author_id == coach_user_id:
            user["name"] = coach_name
        elif author_id in roster:
            user["name"] = roster[author_id]["name"]
            user["client_id"] = roster[author_id]["client_id"]
        labeled.append({**message, "user": user})
    return labeled


def _ensure_room_channel_for_coach(room: Dict[str, Any]) -> Dict[str, Any]:
    """Resolve a room's channel, provisioning shared rooms that have none yet."""
    if room.get("whop_channel_type") == "dm" and room.get("whop_channel_id"):
        return room
    if _room_chat_kind(room) in {"announcement", "general", "ask"}:
        from app.services import coaching_client_chat

        return coaching_client_chat.provision_shared_room_channel(room)
    return room


def get_room_messages_for_coach(coach_id: str, room_id: str) -> Dict[str, Any]:
    """The coach's native view of one of their shared rooms."""
    from app.services import coaching_chat_member_mute
    from app.services.coaching_client_chat import _strip_placeholder_messages

    room = _ensure_room_channel_for_coach(_get_room_for_coach(coach_id, room_id))
    channel_id = str(room.get("whop_channel_id") or "")
    if not channel_id:
        raise whop_chat.WhopChatError("chat_channel_missing")
    coach_user_id = ensure_coach_whop_user(coach_id)
    messages = whop_chat.list_messages_as_user(
        user_id=coach_user_id, channel_id=channel_id
    )
    messages = _strip_placeholder_messages(messages, room=room)
    messages = _label_room_messages_for_coach(
        messages, coach_id=coach_id, coach_user_id=coach_user_id
    )
    kind = _room_chat_kind(room)
    return {
        "current_user_id": coach_user_id,
        "room": {
            "id": str(room.get("id") or ""),
            "name": str(room.get("name") or "Chat"),
            "room_type": str(room.get("room_type") or ""),
            "kind": kind,
        },
        "can_post": True,
        "allow_uploads": kind == "ask",
        "messages": [format_chat_message(m) for m in messages],
        "member_mutes": coaching_chat_member_mute.list_mutes(coach_id),
    }


def send_room_message_for_coach(
    coach_id: str, room_id: str, *, content: str
) -> Dict[str, Any]:
    """Post to a shared room as the coach (coaches may post in every room)."""
    text = (content or "").strip()
    if not text:
        raise ValueError("empty_message")
    room = _ensure_room_channel_for_coach(_get_room_for_coach(coach_id, room_id))
    channel_id = str(room.get("whop_channel_id") or "")
    if not channel_id:
        raise whop_chat.WhopChatError("chat_channel_missing")
    coach_user_id = ensure_coach_whop_user(coach_id)
    message = whop_chat.create_message_as_user(
        user_id=coach_user_id, channel_id=channel_id, content=text
    )
    labeled = _label_room_messages_for_coach(
        [message], coach_id=coach_id, coach_user_id=coach_user_id
    )
    formatted = format_chat_message(labeled[0])
    kind = _room_chat_kind(room)
    if kind in {"announcement", "general", "ask"}:
        try:
            from app.services import coaching_chat_notifications

            coach_row = (
                get_coaching_supabase()
                .table("coaching_coaches")
                .select("id, name, brand_name, handle, email")
                .eq("id", coach_id)
                .limit(1)
                .execute()
                .data
                or [{}]
            )[0]
            coaching_chat_notifications.notify_new_chat_message(
                coach_id=str(coach_id),
                chat_kind=kind,
                author_name=_coach_chat_display_name(coach_row),
                content=text,
                message_id=str(formatted.get("id") or message.get("id") or ""),
                sender_is_coach=True,
            )
        except Exception:  # noqa: BLE001 — never fail the send
            pass
    return formatted


def delete_room_message_for_coach(
    coach_id: str, room_id: str, message_id: str
) -> None:
    """Moderation: remove any message from one of the coach's rooms."""
    _get_room_for_coach(coach_id, room_id)
    coach_user_id = ensure_coach_whop_user(coach_id)
    whop_chat.delete_message(message_id=message_id, as_user_id=coach_user_id)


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
