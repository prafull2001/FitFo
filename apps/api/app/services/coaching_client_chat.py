"""Client-facing Whop chat — shared coach channels + direct coach thread.

Each coach gets three shared channels (announcements, general, ask) plus a
private DM per client. Whop channel settings enforce who can post and whether
uploads are allowed.
"""

from __future__ import annotations

from datetime import datetime, timezone
import logging
import re
from typing import Any, Dict, List, Optional, TypedDict

from app.services import coaching_chat, whop_chat
from app.services.coaching_chat import _coach_chat_display_name
from app.services.coaching_db import get_coaching_supabase

_LOG = logging.getLogger(__name__)

_ROOM_SELECT = (
    "id, coach_id, client_id, name, room_type, whop_channel_type, "
    "whop_experience_id, whop_channel_id, whop_community_user_id, "
    "archived_at, created_at, updated_at"
)
_CLIENT_COLS = "id, coach_id, profile_id, name, preferred_name, email, whop_user_id"

# Kinds the mobile client API accepts (community is legacy alias for general).
CLIENT_CHAT_KINDS = frozenset(
    {"announcement", "general", "ask", "direct", "community"}
)


class _SharedRoomSpec(TypedDict):
    name: str
    who_can_post: str
    ban_media: bool


SHARED_ROOM_SPECS: Dict[str, _SharedRoomSpec] = {
    "announcement": {
        "name": "Announcements",
        "who_can_post": "admins",
        "ban_media": True,
    },
    "general": {
        "name": "General",
        "who_can_post": "everyone",
        "ban_media": True,
    },
    "ask": {
        "name": "Ask",
        "who_can_post": "everyone",
        "ban_media": False,
    },
}


def normalize_client_chat_kind(kind: str) -> str:
    clean = (kind or "").strip().lower()
    if clean == "community":
        return "general"
    return clean


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _get_client(profile_id: str, coach_id: Optional[str] = None) -> Optional[Dict[str, Any]]:
    query = (
        get_coaching_supabase()
        .table("coaching_clients")
        .select(_CLIENT_COLS)
        .eq("profile_id", profile_id)
    )
    if coach_id:
        query = query.eq("coach_id", coach_id)
    rows = query.limit(1).execute().data or []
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


def _client_chat_display_name(client: Dict[str, Any]) -> str:
    profile_id = client.get("profile_id")
    if profile_id:
        try:
            from app.services.supabase_db import get_profile_by_id

            profile = get_profile_by_id(str(profile_id))
            if profile:
                for key in ("full_name", "username"):
                    value = (profile.get(key) or "").strip()
                    if value:
                        return value
        except Exception:  # noqa: BLE001 — fall back to roster fields
            pass
    for key in ("preferred_name", "name"):
        value = (client.get(key) or "").strip()
        if value:
            return value
    return "Member"


def ensure_client_whop_user(client: Dict[str, Any]) -> str:
    """Return the client's Whop user id, enrolling them as a connected account the
    first time and persisting it on coaching_clients."""
    existing = (client.get("whop_user_id") or "").strip()
    display_name = _client_chat_display_name(client)
    client_email = str(client.get("email") or "").strip().lower()
    if existing:
        _LOG.info(
            "chat_whop_user_reuse client_id=%s whop_user_id=%s email=%s",
            client.get("id"),
            existing,
            client_email,
        )
        whop_chat.sync_user_display_name(user_id=existing, name=display_name)
        return existing

    _LOG.info(
        "chat_whop_user_enroll_start client_id=%s email=%s name=%s",
        client.get("id"),
        client_email,
        display_name,
    )
    whop_user_id = whop_chat.ensure_whop_user(
        email=client.get("email"),
        name=display_name,
        fitfo_id=str(client["id"]),
    )
    _LOG.info(
        "chat_whop_user_enroll_ok client_id=%s whop_user_id=%s",
        client.get("id"),
        whop_user_id,
    )
    get_coaching_supabase().table("coaching_clients").update(
        {"whop_user_id": whop_user_id}
    ).eq("id", client["id"]).execute()
    return whop_user_id


def mint_client_chat_token(profile_id: str, *, coach_id: Optional[str] = None) -> str:
    """Ensure the member has a Whop identity, then mint an embedded-chat token."""
    client = _get_client(profile_id, coach_id=coach_id)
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
    else:
        query = query.is_("client_id", "null")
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
    if not client or str(client.get("coach_id") or "") != str(coach_id):
        raise PermissionError("not_linked")

    client_user_id = ensure_client_whop_user(client)
    coach_user_id = coaching_chat.ensure_coach_whop_user(coach_id)
    if client_user_id == coach_user_id:
        raise whop_chat.WhopChatError(
            "chat_same_whop_user: coach and client resolved to the same Whop account"
        )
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


def find_shared_room(coach_id: str, room_type: str) -> Optional[Dict[str, Any]]:
    """Existing shared channel for a coach, or None (no Whop calls)."""
    if room_type not in SHARED_ROOM_SPECS:
        return None
    return _find_room(coach_id, room_type=room_type, client_id=None)


def find_community_room(coach_id: str) -> Optional[Dict[str, Any]]:
    """Legacy alias — general chat, or old community row."""
    return find_shared_room(coach_id, "general") or _find_room(
        coach_id, room_type="community", client_id=None
    )


def find_direct_room(coach_id: str, client_id: str) -> Optional[Dict[str, Any]]:
    """Existing direct room for a coach-client, or None (no Whop calls)."""
    return _find_room(coach_id, room_type="private", client_id=client_id)


def get_or_create_community_room(
    coach_id: str,
    client_id: str,
    offer_id: Optional[str] = None,
    *,
    name: str = "General",
) -> Dict[str, Any]:
    return get_or_create_shared_room(coach_id, client_id, room_type="general")


def get_or_create_shared_room(
    coach_id: str, client_id: str, *, room_type: str
) -> Dict[str, Any]:
    if room_type not in SHARED_ROOM_SPECS:
        raise ValueError("invalid_shared_room_type")
    existing = _find_room(coach_id, room_type=room_type, client_id=None)
    if not existing and room_type == "general":
        existing = _find_room(coach_id, room_type="community", client_id=None)
    if existing:
        return _upgrade_shared_room(existing, client_id, room_type=room_type)
    return _create_shared_room(coach_id, client_id, room_type=room_type)


def ensure_standard_shared_rooms(coach_id: str) -> List[Dict[str, Any]]:
    """Ensure announcements, general, and ask exist for a coach (coach dashboard)."""
    rooms: List[Dict[str, Any]] = []
    for room_type in SHARED_ROOM_SPECS:
        existing = _find_room(coach_id, room_type=room_type, client_id=None)
        if existing:
            rooms.append(existing)
            continue
        rooms.append(_create_shared_room(coach_id, client_id=None, room_type=room_type))
    return rooms


def _shared_room_placeholder(coach_id: str, room_type: str) -> str:
    coach = (
        get_coaching_supabase()
        .table("coaching_coaches")
        .select("email, brand_name, name")
        .eq("id", coach_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    coach_email = str(coach[0].get("email") or "") if coach else ""
    local, separator, domain = coach_email.partition("@")
    if not local or not separator or not domain:
        raise whop_chat.WhopChatError("coach_email_missing_for_community")
    spec = SHARED_ROOM_SPECS[room_type]
    return whop_chat.ensure_whop_user(
        email=coach_email,
        name=f"{spec['name']} Hub",
        fitfo_id=f"shared:{coach_id}:{room_type}",
    )


def _apply_shared_room_policy(channel_id: str, room_type: str) -> None:
    spec = SHARED_ROOM_SPECS[room_type]
    try:
        whop_chat.configure_chat_channel(
            channel_id,
            who_can_post=spec["who_can_post"],
            ban_media=spec["ban_media"],
            ban_urls=False,
        )
    except whop_chat.WhopChatError as exc:
        # DM feeds (feed_…) are not always patchable via /chat_channels; native
        # API still enforces announcements read-only and upload flags.
        if exc.status_code != 404:
            raise


def _create_shared_room(
    coach_id: str,
    client_id: Optional[str],
    *,
    room_type: str,
) -> Dict[str, Any]:
    spec = SHARED_ROOM_SPECS[room_type]
    coach_user_id = coaching_chat.ensure_coach_whop_user(coach_id)
    placeholder_id = _shared_room_placeholder(coach_id, room_type)
    member_ids = [coach_user_id, placeholder_id]

    if client_id:
        client = _get_client_by_id(client_id)
        if not client:
            raise PermissionError("not_linked")
        member_ids.append(ensure_client_whop_user(client))

    channel_id = whop_chat.create_dm_channel(
        user_ids=member_ids,
        name=spec["name"],
    )
    _apply_shared_room_policy(channel_id, room_type)

    payload: Dict[str, Any] = {
        "coach_id": coach_id,
        "name": spec["name"],
        "room_type": room_type,
        "whop_channel_type": "dm",
        "whop_experience_id": None,
        "whop_channel_id": channel_id,
        "whop_community_user_id": placeholder_id,
        "client_id": None,
        "updated_at": _now(),
    }
    res = get_coaching_supabase().table("coaching_chat_rooms").insert(payload).execute()
    rows = res.data or []
    return rows[0] if rows else payload


def _upgrade_shared_room(
    room: Dict[str, Any], client_id: str, *, room_type: str
) -> Dict[str, Any]:
    client = _get_client_by_id(client_id)
    if not client:
        raise PermissionError("not_linked")

    client_user_id = ensure_client_whop_user(client)
    channel_id = str(room.get("whop_channel_id") or "")
    if channel_id:
        whop_chat.add_dm_member(channel_id=channel_id, user_id=client_user_id)
        _apply_shared_room_policy(channel_id, room_type)
        try:
            whop_chat.list_messages_as_user(
                user_id=client_user_id, channel_id=channel_id, limit=1
            )
            return room
        except whop_chat.WhopChatError:
            pass

    coach_id = str(room.get("coach_id") or "")
    coach_user_id = coaching_chat.ensure_coach_whop_user(coach_id)
    placeholder_id = _shared_room_placeholder(coach_id, room_type)
    spec = SHARED_ROOM_SPECS[room_type]
    new_channel = whop_chat.create_dm_channel(
        user_ids=[coach_user_id, placeholder_id, client_user_id],
        name=spec["name"],
    )
    _apply_shared_room_policy(new_channel, room_type)

    room_id = room.get("id")
    if not room_id:
        return {**room, "whop_channel_id": new_channel, "whop_community_user_id": placeholder_id}

    try:
        res = (
            get_coaching_supabase()
            .table("coaching_chat_rooms")
            .update(
                {
                    "whop_channel_id": new_channel,
                    "whop_community_user_id": placeholder_id,
                    "updated_at": _now(),
                }
            )
            .eq("id", room_id)
            .execute()
        )
    except Exception as exc:  # noqa: BLE001 — duplicate channel from Whop dedupe
        from postgrest.exceptions import APIError

        if not isinstance(exc, APIError) or exc.code != "23505":
            raise
        existing = (
            get_coaching_supabase()
            .table("coaching_chat_rooms")
            .select(_ROOM_SELECT)
            .eq("whop_channel_id", new_channel)
            .limit(1)
            .execute()
            .data
            or []
        )
        if existing:
            return existing[0]
        raise

    rows = res.data or []
    return rows[0] if rows else {**room, "whop_channel_id": new_channel}


def _create_community_room(coach_id: str, client_id: str, *, name: str) -> Dict[str, Any]:
    return _create_shared_room(coach_id, client_id, room_type="general")


def _upgrade_community_room(room: Dict[str, Any], client_id: str) -> Dict[str, Any]:
    room_type = str(room.get("room_type") or "general")
    if room_type == "community":
        room_type = "general"
    if room_type in SHARED_ROOM_SPECS:
        return _upgrade_shared_room(room, client_id, room_type=room_type)
    return room


def get_or_create_direct_room(
    coach_id: str, client_id: str, *, name: str = "Coach Chat"
) -> Dict[str, Any]:
    existing = _find_room(coach_id, room_type="private", client_id=client_id)
    if existing:
        return _upgrade_direct_room(existing)
    return _create_direct_room(coach_id, client_id, name=name)


def _resolve_room_for_client(
    coach_id: str, client_id: str, *, kind: str
) -> Dict[str, Any]:
    normalized = normalize_client_chat_kind(kind)
    if normalized == "direct":
        return get_or_create_direct_room(coach_id, client_id)
    if normalized in SHARED_ROOM_SPECS:
        return get_or_create_shared_room(coach_id, client_id, room_type=normalized)
    raise ValueError("invalid_chat_kind")


def _configure_existing_room(room: Dict[str, Any]) -> None:
    """Apply the embedded-chat defaults to rooms created before this setting."""
    if room.get("whop_channel_type") not in (None, "", "channel"):
        return
    channel_id = (room.get("whop_channel_id") or "").strip()
    if channel_id:
        whop_chat.configure_chat_channel(channel_id)


def _community_user_id(
    coach_id: str, name: str, *, existing_id: Optional[str] = None
) -> str:
    """Return the persistent silent third member that makes a community a group."""
    if existing_id and existing_id.startswith("user_"):
        return existing_id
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
        raise whop_chat.WhopChatError("coach_email_missing_for_community")
    return whop_chat.ensure_whop_user(
        email=coach_email,
        name=f"{name.strip() or 'Member'} Community",
        fitfo_id=f"community:{coach_id}",
    )


def _label_chat_messages(
    messages: List[Dict[str, Any]],
    *,
    coach_id: str,
    client: Dict[str, Any],
) -> List[Dict[str, Any]]:
    """Replace Whop's stale connected-account labels with FitFo names."""
    coach_user_id = coaching_chat.ensure_coach_whop_user(coach_id)
    client_user_id = ensure_client_whop_user(client)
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
    client_name = _client_chat_display_name(client)
    relabeled: List[Dict[str, Any]] = []
    for message in messages:
        user = dict(message.get("user") or {})
        author_id = str(user.get("id") or "")
        if author_id == coach_user_id:
            user["name"] = coach_name
        elif author_id == client_user_id:
            user["name"] = client_name
        relabeled.append({**message, "user": user})
    return relabeled


def _enrich_message_attachments(
    messages: List[Dict[str, Any]], *, user_id: str
) -> List[Dict[str, Any]]:
    enriched: List[Dict[str, Any]] = []
    for message in messages:
        attachments = message.get("attachments")
        if not isinstance(attachments, list) or not attachments:
            enriched.append(message)
            continue
        next_attachments: List[Dict[str, Any]] = []
        for raw in attachments:
            if not isinstance(raw, dict):
                continue
            attachment = dict(raw)
            if not attachment.get("url"):
                file_id = str(
                    attachment.get("id")
                    or attachment.get("file_id")
                    or (attachment.get("file") or {}).get("id")
                    or ""
                )
                if file_id:
                    try:
                        meta = whop_chat.get_file_as_user(user_id=user_id, file_id=file_id)
                        if meta.get("url"):
                            attachment["url"] = meta.get("url")
                        if not attachment.get("content_type") and meta.get("content_type"):
                            attachment["content_type"] = meta.get("content_type")
                        if not attachment.get("filename") and meta.get("filename"):
                            attachment["filename"] = meta.get("filename")
                    except whop_chat.WhopChatError:
                        pass
            next_attachments.append(attachment)
        enriched.append({**message, "attachments": next_attachments})
    return enriched


def get_messages_for_client(
    profile_id: str, coach_id: str, *, kind: str
) -> Dict[str, Any]:
    """Load the current member's authorized chat thread."""
    client = _get_client(profile_id, coach_id=coach_id)
    if not client:
        raise PermissionError("not_linked")

    normalized = normalize_client_chat_kind(kind)
    if normalized not in CLIENT_CHAT_KINDS:
        raise ValueError("invalid_chat_kind")

    room = _resolve_room_for_client(coach_id, str(client["id"]), kind=normalized)

    user_id = ensure_client_whop_user(client)
    channel_id = str(room.get("whop_channel_id") or "")
    if not channel_id:
        raise whop_chat.WhopChatError("chat_channel_missing")
    messages = whop_chat.list_messages_as_user(user_id=user_id, channel_id=channel_id)
    messages = _enrich_message_attachments(messages, user_id=user_id)
    can_post = normalized != "announcement"
    allow_uploads = normalized == "ask"
    return {
        "room": room,
        "current_user_id": user_id,
        "messages": _label_chat_messages(messages, coach_id=coach_id, client=client),
        "can_post": can_post,
        "allow_uploads": allow_uploads,
    }


def send_message_for_client(
    profile_id: str,
    coach_id: str,
    *,
    kind: str,
    content: str,
    media_bytes: Optional[bytes] = None,
    media_filename: Optional[str] = None,
    media_content_type: Optional[str] = None,
) -> Dict[str, Any]:
    """Post a native-chat message using the member's Whop identity."""
    client = _get_client(profile_id, coach_id=coach_id)
    if not client:
        raise PermissionError("not_linked")

    normalized = normalize_client_chat_kind(kind)
    if normalized == "announcement":
        raise PermissionError("announcements_read_only")
    if normalized not in CLIENT_CHAT_KINDS:
        raise ValueError("invalid_chat_kind")

    room = _resolve_room_for_client(coach_id, str(client["id"]), kind=normalized)

    channel_id = str(room.get("whop_channel_id") or "")
    if not channel_id:
        raise whop_chat.WhopChatError("chat_channel_missing")
    user_id = ensure_client_whop_user(client)

    attachment_ids: Optional[List[str]] = None
    if media_bytes:
        if normalized != "ask":
            raise PermissionError("uploads_not_allowed")
        attachment_ids = [
            whop_chat.upload_file_as_user(
                user_id=user_id,
                data=media_bytes,
                filename=(media_filename or "upload.bin").strip(),
                content_type=media_content_type,
            )
        ]

    clean_content = content.strip()
    if not clean_content and not attachment_ids:
        raise ValueError("empty_message")

    message = whop_chat.create_message_as_user(
        user_id=user_id,
        channel_id=channel_id,
        content=clean_content,
        attachment_ids=attachment_ids,
    )
    labeled = _label_chat_messages([message], coach_id=coach_id, client=client)
    enriched = _enrich_message_attachments(labeled, user_id=user_id)
    formatted = enriched[0]
    try:
        from app.services import coaching_chat_notifications

        coaching_chat_notifications.notify_new_chat_message(
            coach_id=coach_id,
            chat_kind=normalized,
            author_name=_client_chat_display_name(client),
            content=clean_content,
            message_id=str(formatted.get("id") or message.get("id") or ""),
            sender_profile_id=profile_id,
            sender_is_coach=False,
            has_attachments=bool(attachment_ids),
        )
    except Exception:  # noqa: BLE001 — never fail the send
        pass
    return formatted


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
