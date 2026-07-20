"""Client-facing native chat — shared coach channels + direct coach thread.

Each coach gets three shared channels (announcements, general, ask) plus a
private direct thread per client. Messages live in ``coaching_chat_messages``
(Supabase) via ``coaching_chat_store``; FitFo enforces who can post and whether
uploads are allowed. ``coaching_chat_rooms`` rows are kept as room identifiers
for the coach dashboard, but no external chat provider is involved anymore.
"""

from __future__ import annotations

from datetime import datetime, timezone
import logging
from typing import Any, Dict, List, Optional, TypedDict

from app.services import coaching_chat_store
from app.services.coaching_db import get_coaching_supabase

_LOG = logging.getLogger(__name__)

_ROOM_SELECT = (
    "id, coach_id, client_id, name, room_type, whop_channel_type, "
    "whop_experience_id, whop_channel_id, whop_community_user_id, "
    "archived_at, created_at, updated_at"
)
_CLIENT_COLS = "id, coach_id, profile_id, name, preferred_name, email"

# Kinds the mobile client API accepts (community is legacy alias for general).
CLIENT_CHAT_KINDS = frozenset(
    {"announcement", "general", "ask", "direct", "community", "presale"}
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
    "presale": {
        "name": "Presale Lounge",
        "who_can_post": "everyone",
        "ban_media": True,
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
    return coaching_chat_store.client_display_name_from_row(client)


# ── room rows (identifiers only — no external channels) ─────────────────────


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


def find_shared_room(coach_id: str, room_type: str) -> Optional[Dict[str, Any]]:
    """Existing shared room row for a coach, or None."""
    if room_type not in SHARED_ROOM_SPECS:
        return None
    return _find_room(coach_id, room_type=room_type, client_id=None)


def find_presale_room(coach_id: str) -> Optional[Dict[str, Any]]:
    """Shared presale lounge for founding members before launch."""
    return find_shared_room(coach_id, "presale")


def find_community_room(coach_id: str) -> Optional[Dict[str, Any]]:
    """Legacy alias — general chat, or old community row."""
    return find_shared_room(coach_id, "general") or _find_room(
        coach_id, room_type="community", client_id=None
    )


def find_direct_room(coach_id: str, client_id: str) -> Optional[Dict[str, Any]]:
    """Existing direct room for a coach-client, or None."""
    return _find_room(coach_id, room_type="private", client_id=client_id)


def _ensure_shared_room_row(coach_id: str, room_type: str) -> Dict[str, Any]:
    """Find (or insert) the shared room row for a coach."""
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


def ensure_standard_shared_rooms(coach_id: str) -> List[Dict[str, Any]]:
    """Ensure announcements, general, ask, and presale rows exist for a coach."""
    return [
        _ensure_shared_room_row(coach_id, room_type)
        for room_type in SHARED_ROOM_SPECS
    ]


def _require_linked_client(coach_id: str, client_id: str) -> Dict[str, Any]:
    client = _get_client_by_id(str(client_id))
    if not client or str(client.get("coach_id") or "") != str(coach_id):
        raise PermissionError("not_linked")
    return client


def ensure_shared_chat_room(
    coach_id: str, room_type: str, *, client_id: Optional[str] = None
) -> Dict[str, Any]:
    """Ensure a coach's shared room row exists (messages live in the store)."""
    if room_type not in SHARED_ROOM_SPECS:
        raise ValueError("invalid_shared_room_type")
    room = _ensure_shared_room_row(coach_id, room_type)
    if client_id:
        _require_linked_client(coach_id, client_id)
    return room


def get_or_create_shared_room(
    coach_id: str, client_id: str, *, room_type: str
) -> Dict[str, Any]:
    return ensure_shared_chat_room(coach_id, room_type, client_id=client_id)


def get_or_create_community_room(
    coach_id: str,
    client_id: str,
    offer_id: Optional[str] = None,
    *,
    name: str = "General",
) -> Dict[str, Any]:
    return ensure_shared_chat_room(coach_id, "general", client_id=client_id)


def get_or_create_direct_room(
    coach_id: str, client_id: str, *, name: Optional[str] = None
) -> Dict[str, Any]:
    existing = _find_room(coach_id, room_type="private", client_id=client_id)
    if existing:
        return existing
    _require_linked_client(coach_id, client_id)
    clean_name = (name or "").strip()
    if not clean_name or clean_name == "Coach Chat":
        client = _get_client_by_id(client_id)
        clean_name = _client_chat_display_name(client) if client else "Direct message"
    payload: Dict[str, Any] = {
        "coach_id": coach_id,
        "name": clean_name,
        "room_type": "private",
        "whop_channel_type": "dm",
        "whop_experience_id": None,
        "whop_channel_id": None,
        "client_id": client_id,
        "updated_at": _now(),
    }
    res = get_coaching_supabase().table("coaching_chat_rooms").insert(payload).execute()
    rows = res.data or []
    return rows[0] if rows else payload


def _resolve_room_for_client(
    coach_id: str, client_id: str, *, kind: str
) -> Dict[str, Any]:
    normalized = normalize_client_chat_kind(kind)
    if normalized == "direct":
        return get_or_create_direct_room(coach_id, client_id)
    if normalized in SHARED_ROOM_SPECS:
        return get_or_create_shared_room(coach_id, client_id, room_type=normalized)
    raise ValueError("invalid_chat_kind")


# ── messages ─────────────────────────────────────────────────────────────────


def get_messages_for_client(
    profile_id: str, coach_id: str, *, kind: str
) -> Dict[str, Any]:
    """Load the current member's authorized chat thread."""
    from app.services.coaching_client import ensure_client_for_coach

    client = ensure_client_for_coach(profile_id, coach_id) or _get_client(
        profile_id, coach_id=coach_id
    )
    if not client:
        raise PermissionError("not_linked")

    normalized = normalize_client_chat_kind(kind)
    if normalized not in CLIENT_CHAT_KINDS:
        raise ValueError("invalid_chat_kind")

    client_id = str(client["id"])
    room = _resolve_room_for_client(coach_id, client_id, kind=normalized)

    if normalized in SHARED_ROOM_SPECS:
        from app.services.coaching_public import community_member_coach_ids

        rows = coaching_chat_store.list_shared_messages_for_coaches(
            community_member_coach_ids(coach_id),
            normalized,
        )
    else:
        rows = coaching_chat_store.list_messages(
            coach_id,
            normalized,
            client_id=client_id if normalized == "direct" else None,
        )
    messages = coaching_chat_store.to_chat_messages(rows, coach_id=coach_id)

    can_post = normalized != "announcement"
    # Direct DMs: progress pics / workout screenshots. Ask: form videos + pics.
    allow_uploads = normalized in {"ask", "direct"}
    muted = False
    muted_until: Optional[str] = None
    if can_post and normalized in SHARED_ROOM_SPECS:
        from app.services import coaching_chat_member_mute

        mute = coaching_chat_member_mute.get_active_mute(coach_id, client_id)
        if mute:
            can_post = False
            muted = True
            muted_until = mute.get("muted_until")

    from app.services.coaching_chat import format_chat_message

    formatted = coaching_chat_store.attach_like_fields(
        [format_chat_message(m) for m in messages],
        profile_id=profile_id,
    )
    return {
        "room": room,
        "current_user_id": coaching_chat_store.client_author_id(client_id),
        "messages": formatted,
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
    """Post a native-chat message as the member."""
    from app.services.coaching_client import ensure_client_for_coach

    client = ensure_client_for_coach(profile_id, coach_id) or _get_client(
        profile_id, coach_id=coach_id
    )
    if not client:
        raise PermissionError("not_linked")

    normalized = normalize_client_chat_kind(kind)
    if normalized == "announcement":
        raise PermissionError("announcements_read_only")
    if normalized not in CLIENT_CHAT_KINDS:
        raise ValueError("invalid_chat_kind")

    client_id = str(client["id"])
    if normalized in SHARED_ROOM_SPECS:
        from app.services import coaching_chat_member_mute

        if coaching_chat_member_mute.get_active_mute(coach_id, client_id):
            raise PermissionError("member_muted")

    # Ensure the room row exists (and the client is linked to this coach).
    _resolve_room_for_client(coach_id, client_id, kind=normalized)

    media_url: Optional[str] = None
    if media_bytes:
        if normalized not in {"ask", "direct"}:
            raise PermissionError("uploads_not_allowed")
        media_url = coaching_chat_store.upload_chat_media(
            coach_id,
            media_bytes,
            content_type=media_content_type or "application/octet-stream",
            filename=media_filename,
        )

    clean_content = content.strip()
    if not clean_content and not media_url:
        raise ValueError("empty_message")

    row = coaching_chat_store.insert_message(
        coach_id=coach_id,
        kind=normalized,
        client_id=client_id if normalized == "direct" else None,
        sender_is_coach=False,
        sender_client_id=client_id,
        content=clean_content,
        media_url=media_url,
        media_type=media_content_type if media_url else None,
        media_filename=media_filename if media_url else None,
    )
    formatted = coaching_chat_store.to_chat_messages([row], coach_id=coach_id)[0]
    if normalized == "direct":
        try:
            from app.services import webinar_followup

            webinar_followup.mark_client_dm_reply(client_id)
        except Exception:  # noqa: BLE001 — never fail the send
            pass
    try:
        from app.services import coaching_chat_notifications

        coaching_chat_notifications.notify_new_chat_message(
            coach_id=coach_id,
            chat_kind=normalized,
            author_name=_client_chat_display_name(client),
            content=clean_content,
            message_id=str(formatted.get("id") or ""),
            sender_profile_id=profile_id,
            sender_is_coach=False,
            has_attachments=bool(media_url),
        )
    except Exception:  # noqa: BLE001 — never fail the send
        pass
    return formatted


def toggle_message_like_for_client(profile_id: str, message_id: str) -> Dict[str, Any]:
    row = coaching_chat_store.get_message_row(message_id)
    if not row:
        raise PermissionError("message_not_found")
    coach_id = str(row["coach_id"])
    kind = str(row["chat_kind"])
    from app.services import coaching_entitlements

    coaching_entitlements.require_chat_access(profile_id, coach_id, kind=kind)
    return coaching_chat_store.toggle_message_like(message_id, profile_id=profile_id)
