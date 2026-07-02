"""Client-facing Whop chat — shared coach channels + direct coach thread.

Each coach gets three shared channels (announcements, general, ask) plus a
private DM per client. FitFo enforces who can post and whether uploads are
allowed; Whop channel settings are applied best-effort on top.

Whop keys a DM by its exact participant set, so two rooms seeded with the same
members collapse into one conversation. Every shared room therefore carries a
silent per-room placeholder member (persisted on
``coaching_chat_rooms.whop_community_user_id``) that makes each room's member
set unique — across room types and against the 1:1 direct DM.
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


def _enroll_client_row(client: Dict[str, Any]) -> str:
    """Enroll (or reuse) a client's Whop connected account from a loaded row.

    Loads the enrollment email from ``coaching_clients.email`` and persists the
    resulting Whop user id back onto both the DB row and the in-memory dict so a
    later call in the same request reuses it. Never logs the raw email.
    """
    existing = (client.get("whop_user_id") or "").strip()
    display_name = _client_chat_display_name(client)
    client_email = str(client.get("email") or "").strip()
    _LOG.info(
        "whop_provision actor_type=client actor_id=%s email_present=%s "
        "whop_user_id_present=%s",
        client.get("id"),
        bool(client_email),
        bool(existing),
    )
    if existing:
        whop_chat.sync_user_display_name(user_id=existing, name=display_name)
        return existing

    whop_user_id = whop_chat.ensure_whop_user(
        email=client.get("email"),
        name=display_name,
        fitfo_id=str(client["id"]),
        require_email=True,
    )
    get_coaching_supabase().table("coaching_clients").update(
        {"whop_user_id": whop_user_id}
    ).eq("id", client["id"]).execute()
    client["whop_user_id"] = whop_user_id
    return whop_user_id


def ensure_client_whop_user(client_id: str) -> str:
    """Return a client's Whop user id, enrolling them the first time.

    Loads ``coaching_clients`` by id so the enrollment email always comes from the
    client's own row (never a coach id or a room identifier).
    """
    client = _get_client_by_id(str(client_id))
    if not client:
        raise PermissionError("not_linked")
    return _enroll_client_row(client)


def mint_client_chat_token(profile_id: str, *, coach_id: Optional[str] = None) -> str:
    """Ensure the member has a Whop identity, then mint an embedded-chat token."""
    client = _get_client(profile_id, coach_id=coach_id)
    if not client:
        raise PermissionError("not_linked")
    whop_user_id = _enroll_client_row(client)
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

    client_user_id = _enroll_client_row(client)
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
    return ensure_shared_chat_room(coach_id, "general", client_id=client_id)


def get_or_create_shared_room(
    coach_id: str, client_id: str, *, room_type: str
) -> Dict[str, Any]:
    return ensure_shared_chat_room(coach_id, room_type, client_id=client_id)


def ensure_standard_shared_rooms(coach_id: str) -> List[Dict[str, Any]]:
    """Ensure announcements, general, and ask rows exist for a coach.

    Called from the coach dashboard before any client has opened chat. The Whop
    channel is deferred until the first client opens the room (a group DM needs a
    real second member), so this makes no Whop calls.
    """
    return [
        ensure_shared_chat_room(coach_id, room_type, client_id=None)
        for room_type in SHARED_ROOM_SPECS
    ]


def _shared_room_placeholder_user(room_type: str) -> str:
    """Platform-wide silent member that keeps each shared room's DM member set unique.

    One bot per room type (announcement / general / ask) is shared across all
    coaches. Whop dedupes DMs by exact participant set, so the bot prevents
    general/announcement/ask from collapsing into each other or into the 1:1 DM.
    """
    spec = SHARED_ROOM_SPECS[room_type]
    return whop_chat.ensure_shared_room_placeholder_user(
        room_type=room_type,
        display_name=f"FitFo {spec['name']}",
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
        # Best-effort: DM feeds are not always patchable via /chat_channels (404),
        # and Whop only lets DM members manage a DM channel (401/403 for the
        # platform key). The native API enforces announcements read-only and
        # upload flags itself, so a failed patch must not block the room.
        if exc.status_code not in {401, 403, 404}:
            raise


def _ensure_shared_room_row(coach_id: str, room_type: str) -> Dict[str, Any]:
    """Find (or insert a channel-less) shared room row for a coach."""
    existing = _find_room(coach_id, room_type=room_type, client_id=None)
    if not existing and room_type == "general":
        existing = _find_room(coach_id, room_type="community", client_id=None)
    if existing:
        return existing

    spec = SHARED_ROOM_SPECS[room_type]
    payload: Dict[str, Any] = {
        "coach_id": coach_id,
        "name": spec["name"],
        "room_type": room_type,
        "whop_channel_type": "dm",
        "whop_experience_id": None,
        "whop_channel_id": None,
        "whop_community_user_id": None,
        "client_id": None,
        "updated_at": _now(),
    }
    res = get_coaching_supabase().table("coaching_chat_rooms").insert(payload).execute()
    rows = res.data or []
    return rows[0] if rows else payload


def _persist_shared_channel(
    room: Dict[str, Any], channel_id: str, *, placeholder_user_id: Optional[str] = None
) -> Dict[str, Any]:
    """Persist a freshly created channel id onto a shared room row."""
    room_id = room.get("id")
    updates = {
        "whop_channel_type": "dm",
        "whop_experience_id": None,
        "whop_channel_id": channel_id,
        "whop_community_user_id": placeholder_user_id,
        "updated_at": _now(),
    }
    if not room_id:
        return {**room, **updates}
    try:
        res = (
            get_coaching_supabase()
            .table("coaching_chat_rooms")
            .update(updates)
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
            .eq("whop_channel_id", channel_id)
            .limit(1)
            .execute()
            .data
            or []
        )
        if existing:
            return existing[0]
        raise
    rows = res.data or []
    return rows[0] if rows else {**room, **updates}


def ensure_shared_chat_room(
    coach_id: str, room_type: str, *, client_id: Optional[str] = None
) -> Dict[str, Any]:
    """Ensure a coach's shared room (general/announcement/ask) is ready to open.

    Shared rooms are Whop group DMs holding the coach, the coach's real clients,
    and one silent per-room placeholder member. The placeholder keeps each room's
    participant set unique — Whop dedupes DM creation by exact member set, so
    without it all three room types (seeded with the same ``[coach, client]``)
    would collapse into a single conversation. The channel is created lazily,
    seeded with ``[coach, placeholder, opening client]``; each later client is
    added to the same channel. With no ``client_id`` (coach-side pre-provision)
    the DB row is ensured but the channel is deferred until a client opens it.
    """
    if room_type not in SHARED_ROOM_SPECS:
        raise ValueError("invalid_shared_room_type")

    room = _ensure_shared_room_row(coach_id, room_type)
    if not client_id:
        return room

    client = _get_client_by_id(str(client_id))
    if not client or str(client.get("coach_id") or "") != str(coach_id):
        raise PermissionError("not_linked")

    client_user_id = _enroll_client_row(client)
    coach_user_id = coaching_chat.ensure_coach_whop_user(coach_id)

    # A channel is only usable if it is a member-gated DM; legacy experience-backed
    # rooms (whop_channel_type == 'channel') never load, so we re-create them.
    channel_id = (
        str(room.get("whop_channel_id") or "")
        if room.get("whop_channel_type") == "dm"
        else ""
    )
    _LOG.info(
        "whop_provision actor_type=client actor_id=%s room_type=%s "
        "whop_channel_id_present=%s coach_user_present=%s client_user_present=%s",
        client_id,
        room_type,
        bool(channel_id),
        bool(coach_user_id),
        bool(client_user_id),
    )

    if channel_id:
        # The coach is a member of every shared room, so their token can manage
        # the DM when the platform key is rejected as a non-participant.
        whop_chat.add_dm_member(
            channel_id=channel_id,
            user_id=client_user_id,
            as_user_id=coach_user_id,
        )
        _apply_shared_room_policy(channel_id, room_type)
        return room

    spec = SHARED_ROOM_SPECS[room_type]
    placeholder_id = _shared_room_placeholder_user(room_type)
    members = [coach_user_id, placeholder_id, client_user_id]
    if client_user_id == coach_user_id:
        # Self-coaching test accounts: the placeholder still makes the set valid.
        members = [coach_user_id, placeholder_id]
    new_channel = whop_chat.create_dm_channel(
        user_ids=members,
        name=spec["name"],
    )
    _apply_shared_room_policy(new_channel, room_type)
    return _persist_shared_channel(
        room, new_channel, placeholder_user_id=placeholder_id
    )


def provision_shared_room_channel(room: Dict[str, Any]) -> Dict[str, Any]:
    """Create a shared room's Whop channel coach-side, before any client opens it.

    Seeds the group DM with ``[coach, placeholder]`` — a valid two-member set —
    so the coach can post (e.g. a first announcement) into an empty room. Later
    clients are added to this same channel by ``ensure_shared_chat_room``.
    """
    room_type = normalize_client_chat_kind(str(room.get("room_type") or ""))
    if room_type not in SHARED_ROOM_SPECS:
        raise ValueError("invalid_shared_room_type")
    if room.get("whop_channel_type") == "dm" and room.get("whop_channel_id"):
        return room

    coach_id = str(room.get("coach_id") or "")
    coach_user_id = coaching_chat.ensure_coach_whop_user(coach_id)
    placeholder_id = _shared_room_placeholder_user(room_type)
    spec = SHARED_ROOM_SPECS[room_type]
    channel_id = whop_chat.create_dm_channel(
        user_ids=[coach_user_id, placeholder_id],
        name=spec["name"],
    )
    _apply_shared_room_policy(channel_id, room_type)
    return _persist_shared_channel(room, channel_id, placeholder_user_id=placeholder_id)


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


def _strip_placeholder_messages(
    messages: List[Dict[str, Any]], *, room: Dict[str, Any]
) -> List[Dict[str, Any]]:
    """Drop anything authored by the room's silent placeholder member."""
    placeholder_id = str(room.get("whop_community_user_id") or "").strip()
    if not placeholder_id:
        return messages
    return [
        message
        for message in messages
        if str((message.get("user") or {}).get("id") or "") != placeholder_id
    ]


def _label_chat_messages(
    messages: List[Dict[str, Any]],
    *,
    coach_id: str,
    client: Dict[str, Any],
) -> List[Dict[str, Any]]:
    """Replace Whop's stale connected-account labels with FitFo names.

    Also stamps ``user.is_coach`` so clients can render the coach badge.
    """
    coach_user_id = coaching_chat.ensure_coach_whop_user(coach_id)
    client_user_id = _enroll_client_row(client)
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
        user["is_coach"] = author_id == coach_user_id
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

    user_id = _enroll_client_row(client)
    channel_id = str(room.get("whop_channel_id") or "")
    if not channel_id:
        raise whop_chat.WhopChatError("chat_channel_missing")
    messages = whop_chat.list_messages_as_user(user_id=user_id, channel_id=channel_id)
    messages = _strip_placeholder_messages(messages, room=room)
    messages = _enrich_message_attachments(messages, user_id=user_id)
    can_post = normalized != "announcement"
    allow_uploads = normalized == "ask"
    muted = False
    muted_until: Optional[str] = None
    if can_post and normalized in SHARED_ROOM_SPECS:
        from app.services import coaching_chat_member_mute

        mute = coaching_chat_member_mute.get_active_mute(coach_id, str(client["id"]))
        if mute:
            can_post = False
            muted = True
            muted_until = mute.get("muted_until")
    return {
        "room": room,
        "current_user_id": user_id,
        "messages": _label_chat_messages(messages, coach_id=coach_id, client=client),
        "can_post": can_post,
        "allow_uploads": allow_uploads,
        "muted": muted,
        "muted_until": muted_until,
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

    if normalized in SHARED_ROOM_SPECS:
        from app.services import coaching_chat_member_mute

        if coaching_chat_member_mute.get_active_mute(coach_id, str(client["id"])):
            raise PermissionError("member_muted")

    room = _resolve_room_for_client(coach_id, str(client["id"]), kind=normalized)

    channel_id = str(room.get("whop_channel_id") or "")
    if not channel_id:
        raise whop_chat.WhopChatError("chat_channel_missing")
    user_id = _enroll_client_row(client)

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

    client_user_id = _enroll_client_row(client)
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
