"""Coaching chat service — the coach's side of native FitFo chat.

Messages live in ``coaching_chat_messages`` (see coaching_chat_store);
``coaching_chat_rooms`` rows survive as room identifiers for the dashboard.
Whop is no longer involved in messaging — only the legacy embedded-chat token
endpoint still touches it (kept for the web dashboard until it is rebuilt).
"""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from app.services import coaching_chat_store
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
    return coaching_chat_store.coach_display_name_from_row(coach)


def ensure_coach_whop_user(coach_id: str) -> str:
    """Legacy: the coach's Whop connected-account id (embedded web chat only)."""
    from app.services import whop_chat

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
    """Legacy: mint a Whop embedded-chat token (web dashboard only)."""
    from app.services import whop_chat

    whop_user_id = ensure_coach_whop_user(coach_id)
    return whop_chat.create_access_token(user_id=whop_user_id)


def format_chat_message(message: Dict[str, Any]) -> Dict[str, Any]:
    """Normalize a raw chat message into the native client's message shape.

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
        if first_type.startswith("video/"):
            message_type = "video"
        elif first_type.startswith("audio/"):
            message_type = "audio"
        else:
            message_type = "image"

    payload: Dict[str, Any] = {
        "id": str(message.get("id") or ""),
        "content": str(message.get("content") or ""),
        "created_at": message.get("created_at"),
        "edited_at": message.get("edited_at"),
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
    if "like_count" in message:
        payload["like_count"] = int(message.get("like_count") or 0)
    else:
        payload["like_count"] = 0
    if "liked_by_me" in message:
        payload["liked_by_me"] = bool(message.get("liked_by_me"))
    else:
        payload["liked_by_me"] = False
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


def _coach_row(coach_id: str) -> Dict[str, Any]:
    return (
        get_coaching_supabase()
        .table("coaching_coaches")
        .select("id, name, brand_name, handle, email")
        .eq("id", coach_id)
        .limit(1)
        .execute()
        .data
        or [{}]
    )[0]


def _mark_legacy_direct_messages_read(coach_id: str, client_id: str) -> None:
    """Clear stale unread counts from the legacy coaching_messages table."""
    try:
        get_coaching_supabase().table("coaching_messages").update({"read_at": _now()}).eq(
            "to_coach_id", coach_id
        ).eq("from_client_id", client_id).is_("read_at", "null").execute()
    except Exception as exc:  # noqa: BLE001
        _LOG.debug(
            "legacy message mark read failed (%s %s): %s", coach_id, client_id, exc
        )


def _direct_thread_scope(
    coach_id: str, client_id: str
) -> tuple[List[str], List[str]]:
    """Coach + client ids whose direct messages belong in one inbox thread.

    For Jacob/Nuno, unread previews are remapped onto a canonical roster row, but
    replies may live on a sibling ``(coach_id, client_id)`` pair. Merge those
    here so opening the thread matches the inbox preview.
    """
    from app.services import coaching_cohort

    viewing = str(coach_id or "").strip()
    primary = str(client_id or "").strip()
    if not viewing or not primary:
        return ([primary] if primary else []), ([viewing] if viewing else [])

    jn_ids = coaching_cohort._jacob_nuno_coach_ids()
    if viewing not in jn_ids:
        return [primary], [viewing]

    supa = get_coaching_supabase()
    rows = (
        supa.table("coaching_clients")
        .select("id, coach_id, profile_id, email, phone, name, preferred_name")
        .eq("id", primary)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        return [primary], sorted(jn_ids)

    siblings = coaching_cohort._related_client_ids(
        supa, rows[0], {"id": viewing}
    )
    client_ids = sorted({str(cid) for cid in siblings if cid} | {primary})
    return client_ids, sorted(jn_ids)


def get_direct_thread_for_coach(coach_id: str, client_id: str) -> Dict[str, Any]:
    """The coach's view of their 1:1 thread with a client."""
    if not _coach_owns_client(coach_id, client_id):
        raise PermissionError("client_not_found")
    client_ids, coach_ids = _direct_thread_scope(coach_id, client_id)
    for cid in client_ids:
        for coid in coach_ids:
            _mark_legacy_direct_messages_read(coid, cid)
            coaching_chat_store.mark_coach_direct_thread_read(coid, cid)
    rows = coaching_chat_store.list_direct_messages_for_pairs(
        coach_ids, client_ids
    )
    messages = coaching_chat_store.to_chat_messages(rows, coach_id=coach_id)
    formatted = [format_chat_message(m) for m in messages]
    return {
        "current_user_id": coaching_chat_store.coach_author_id(coach_id),
        "messages": coaching_chat_store.attach_like_fields(formatted, coach_id=coach_id),
    }


def send_direct_message_for_coach(
    coach_id: str, client_id: str, *, content: str
) -> Dict[str, Any]:
    """Post a message to a client's direct thread as the coach."""
    text = (content or "").strip()
    if not text:
        raise ValueError("empty_message")
    if not _coach_owns_client(coach_id, client_id):
        raise PermissionError("client_not_found")
    row = coaching_chat_store.insert_message(
        coach_id=coach_id,
        kind="direct",
        client_id=client_id,
        sender_is_coach=True,
        content=text,
    )
    message = coaching_chat_store.to_chat_messages([row], coach_id=coach_id)[0]
    formatted = format_chat_message(message)
    try:
        from app.services import coaching_chat_notifications

        coaching_chat_notifications.notify_new_chat_message(
            coach_id=str(coach_id),
            chat_kind="direct",
            author_name=_coach_chat_display_name(_coach_row(coach_id)),
            content=text,
            message_id=str(formatted.get("id") or ""),
            sender_is_coach=True,
            client_id=client_id,
        )
    except Exception:  # noqa: BLE001
        pass
    return formatted


def _normalize_listed_rooms(rows: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """One private row per client and human-readable DM titles in list responses."""
    shared: List[Dict[str, Any]] = []
    private_by_client: Dict[str, Dict[str, Any]] = {}
    for row in rows:
        if row.get("room_type") == "private" and row.get("client_id"):
            client_id = str(row["client_id"])
            prev = private_by_client.get(client_id)
            if not prev or (row.get("updated_at") or "") >= (prev.get("updated_at") or ""):
                private_by_client[client_id] = row
        else:
            shared.append(row)

    if private_by_client:
        names = coaching_chat_store.client_display_names(private_by_client.keys())
        for client_id, row in private_by_client.items():
            display = names.get(client_id)
            if display:
                private_by_client[client_id] = {**row, "name": display}

    return shared + list(private_by_client.values())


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
    return _normalize_listed_rooms(res.data or [])


def create_room(
    coach_id: str,
    *,
    name: str,
    room_type: str = "group",
    client_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Create a chat room row (messages live in coaching_chat_messages)."""
    if room_type == "private":
        if not client_id:
            raise ValueError("client_required")
        from app.services import coaching_client_chat

        return coaching_client_chat.get_or_create_direct_room(
            coach_id, client_id, name=(name or "Coach Chat").strip()
        )

    supa = get_coaching_supabase()
    payload: Dict[str, Any] = {
        "coach_id": coach_id,
        "name": (name or "Chat").strip(),
        "room_type": room_type,
        "whop_channel_type": "dm",
        "whop_experience_id": None,
        "whop_channel_id": None,
        "whop_community_user_id": None,
        "client_id": client_id,
        "updated_at": _now(),
    }
    res = supa.table("coaching_chat_rooms").insert(payload).execute()
    rows = res.data or []
    return rows[0] if rows else payload


_SHARED_ROOM_KINDS = {"announcement", "general", "ask", "community"}


def _community_coach_ids(coach_id: str) -> List[str]:
    from app.services.coaching_public import community_member_coach_ids

    return community_member_coach_ids(coach_id)


def _list_room_messages(
    coach_id: str, kind: str, *, client_id: Optional[str] = None
) -> List[Dict[str, Any]]:
    if kind in _SHARED_ROOM_KINDS:
        return coaching_chat_store.list_shared_messages_for_coaches(
            _community_coach_ids(coach_id),
            "general" if kind == "community" else kind,
        )
    return coaching_chat_store.list_messages(coach_id, kind, client_id=client_id)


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


def get_room_messages_for_coach(coach_id: str, room_id: str) -> Dict[str, Any]:
    """The coach's native view of one of their rooms."""
    from app.services import coaching_chat_member_mute

    room = _get_room_for_coach(coach_id, room_id)
    kind = _room_chat_kind(room)
    if kind not in coaching_chat_store.CHAT_KINDS:
        raise PermissionError("room_not_found")
    rows = _list_room_messages(
        coach_id,
        kind,
        client_id=str(room.get("client_id") or "") if kind == "direct" else None,
    )
    messages = coaching_chat_store.to_chat_messages(rows, coach_id=coach_id)
    formatted = [format_chat_message(m) for m in messages]
    return {
        "current_user_id": coaching_chat_store.coach_author_id(coach_id),
        "room": {
            "id": str(room.get("id") or ""),
            "name": str(room.get("name") or "Chat"),
            "room_type": str(room.get("room_type") or ""),
            "kind": kind,
        },
        "can_post": True,
        "allow_uploads": kind in {"ask", "direct"},
        "messages": coaching_chat_store.attach_like_fields(formatted, coach_id=coach_id),
        "member_mutes": coaching_chat_member_mute.list_mutes(coach_id),
    }


def send_room_message_for_coach(
    coach_id: str, room_id: str, *, content: str
) -> Dict[str, Any]:
    """Post to a room as the coach (coaches may post in every room)."""
    text = (content or "").strip()
    if not text:
        raise ValueError("empty_message")
    return _insert_coach_room_message(coach_id, room_id, content=text)


def send_room_message_with_media_for_coach(
    coach_id: str,
    room_id: str,
    *,
    content: str,
    media_bytes: bytes,
    media_filename: str,
    media_content_type: str,
) -> Dict[str, Any]:
    """Post a pic or form video to Ask / Direct as the coach."""
    room = _get_room_for_coach(coach_id, room_id)
    kind = _room_chat_kind(room)
    if kind not in {"ask", "direct"}:
        raise PermissionError("uploads_not_allowed")
    media_url = coaching_chat_store.upload_chat_media(
        coach_id,
        media_bytes,
        content_type=media_content_type or "application/octet-stream",
        filename=media_filename,
    )
    clean_content = (content or "").strip()
    if not clean_content and not media_url:
        raise ValueError("empty_message")
    return _insert_coach_room_message(
        coach_id,
        room_id,
        content=clean_content,
        media_url=media_url,
        media_type=media_content_type if media_url else None,
        media_filename=media_filename if media_url else None,
    )


def send_room_voice_message_for_coach(
    coach_id: str,
    room_id: str,
    *,
    media_url: str,
    content: str,
    media_filename: str = "voice-message.mp3",
) -> Dict[str, Any]:
    """Post an already-uploaded voice note to a room as the coach.

    Unlike photo/video uploads this is allowed in every room kind: the coach is
    always the author, so ``allow_uploads`` (a member-posting rule) doesn't apply.
    """
    if not media_url:
        raise ValueError("empty_media")
    return _insert_coach_room_message(
        coach_id,
        room_id,
        content=(content or "").strip(),
        media_url=media_url,
        media_type="audio/mpeg",
        media_filename=media_filename,
    )


def send_direct_voice_message_for_coach(
    coach_id: str,
    client_id: str,
    *,
    media_url: str,
    content: str,
    media_filename: str = "voice-message.mp3",
) -> Dict[str, Any]:
    """Post an already-uploaded voice note straight to a client's direct thread."""
    if not media_url:
        raise ValueError("empty_media")
    if not _coach_owns_client(coach_id, client_id):
        raise PermissionError("client_not_found")
    text = (content or "").strip()
    row = coaching_chat_store.insert_message(
        coach_id=coach_id,
        kind="direct",
        client_id=client_id,
        sender_is_coach=True,
        content=text,
        media_url=media_url,
        media_type="audio/mpeg",
        media_filename=media_filename,
    )
    message = coaching_chat_store.to_chat_messages([row], coach_id=coach_id)[0]
    formatted = format_chat_message(message)
    try:
        from app.services import coaching_chat_notifications

        coaching_chat_notifications.notify_new_chat_message(
            coach_id=str(coach_id),
            chat_kind="direct",
            author_name=_coach_chat_display_name(_coach_row(coach_id)),
            content=text,
            message_id=str(formatted.get("id") or ""),
            sender_is_coach=True,
            client_id=client_id,
            has_attachments=True,
            attachment_kind="audio",
        )
    except Exception:  # noqa: BLE001
        pass
    return formatted


def _insert_coach_room_message(
    coach_id: str,
    room_id: str,
    *,
    content: str,
    media_url: Optional[str] = None,
    media_type: Optional[str] = None,
    media_filename: Optional[str] = None,
) -> Dict[str, Any]:
    room = _get_room_for_coach(coach_id, room_id)
    kind = _room_chat_kind(room)
    if kind not in coaching_chat_store.CHAT_KINDS:
        raise PermissionError("room_not_found")
    client_id = str(room.get("client_id") or "") if kind == "direct" else None
    row = coaching_chat_store.insert_message(
        coach_id=coach_id,
        kind=kind,
        client_id=client_id,
        sender_is_coach=True,
        content=content,
        media_url=media_url,
        media_type=media_type,
        media_filename=media_filename,
    )
    message = coaching_chat_store.to_chat_messages([row], coach_id=coach_id)[0]
    formatted = format_chat_message(message)
    try:
        from app.services import coaching_chat_notifications

        coaching_chat_notifications.notify_new_chat_message(
            coach_id=str(coach_id),
            chat_kind=kind,
            author_name=_coach_chat_display_name(_coach_row(coach_id)),
            content=content,
            message_id=str(formatted.get("id") or ""),
            sender_is_coach=True,
            client_id=client_id,
            has_attachments=bool(media_url),
            attachment_kind=(
                "audio" if str(media_type or "").startswith("audio/") else "photo"
            ),
        )
    except Exception:  # noqa: BLE001 — never fail the send
        pass
    return formatted


def _message_belongs_to_room(row: Dict[str, Any], room: Dict[str, Any], kind: str) -> bool:
    if str(row.get("chat_kind") or "") != kind:
        return False
    if kind == "direct":
        return str(row.get("client_id") or "") == str(room.get("client_id") or "")
    return row.get("client_id") in (None, "")


def _format_updated_coach_message(
    row: Dict[str, Any], *, coach_id: str
) -> Dict[str, Any]:
    message = coaching_chat_store.to_chat_messages([row], coach_id=coach_id)[0]
    formatted = format_chat_message(message)
    return coaching_chat_store.attach_like_fields([formatted], coach_id=coach_id)[0]


def edit_room_message_for_coach(
    coach_id: str, room_id: str, message_id: str, *, content: str
) -> Dict[str, Any]:
    """Edit one of the coach's own messages in a room thread."""
    room = _get_room_for_coach(coach_id, room_id)
    kind = _room_chat_kind(room)
    if kind not in coaching_chat_store.CHAT_KINDS:
        raise PermissionError("room_not_found")
    row = coaching_chat_store.get_message_row(message_id)
    if not row or not _message_belongs_to_room(row, room, kind):
        raise PermissionError("message_not_found")
    if kind in _SHARED_ROOM_KINDS:
        if str(row.get("coach_id") or "") not in _community_coach_ids(coach_id):
            raise PermissionError("message_not_found")
        updated = coaching_chat_store.update_coach_message_content(
            str(row.get("coach_id") or ""), message_id, content=content
        )
    else:
        updated = coaching_chat_store.update_coach_message_content(
            coach_id, message_id, content=content
        )
    if not updated:
        raise PermissionError("message_not_editable")
    return _format_updated_coach_message(updated, coach_id=coach_id)


def edit_direct_message_for_coach(
    coach_id: str, client_id: str, message_id: str, *, content: str
) -> Dict[str, Any]:
    """Edit one of the coach's own direct messages to a client."""
    if not _coach_owns_client(coach_id, client_id):
        raise PermissionError("client_not_found")
    row = coaching_chat_store.get_message_row(message_id)
    if not row or str(row.get("chat_kind") or "") != "direct":
        raise PermissionError("message_not_found")
    client_ids, coach_ids = _direct_thread_scope(coach_id, client_id)
    if str(row.get("client_id") or "") not in {str(cid) for cid in client_ids}:
        raise PermissionError("message_not_found")
    sender_coach = str(row.get("coach_id") or "")
    if sender_coach not in coach_ids:
        raise PermissionError("message_not_found")
    updated = coaching_chat_store.update_coach_message_content(
        sender_coach, message_id, content=content
    )
    if not updated:
        raise PermissionError("message_not_editable")
    return _format_updated_coach_message(updated, coach_id=coach_id)


def delete_room_message_for_coach(
    coach_id: str, room_id: str, message_id: str
) -> None:
    """Moderation: remove any message from one of the coach's rooms."""
    room = _get_room_for_coach(coach_id, room_id)
    kind = _room_chat_kind(room)
    if kind in _SHARED_ROOM_KINDS:
        if not coaching_chat_store.delete_shared_message(
            message_id, allowed_coach_ids=_community_coach_ids(coach_id)
        ):
            raise PermissionError("message_not_found")
        return
    if not coaching_chat_store.delete_message(coach_id, message_id):
        raise PermissionError("message_not_found")


def _coach_can_like_message(coach_id: str, message: Dict[str, Any]) -> bool:
    message_coach = str(message.get("coach_id") or "")
    if message_coach == coach_id:
        return True
    kind = str(message.get("chat_kind") or "")
    if kind in _SHARED_ROOM_KINDS:
        return coach_id in _community_coach_ids(message_coach)
    if kind == "direct":
        client_id = str(message.get("client_id") or "")
        return bool(client_id) and _coach_owns_client(coach_id, client_id)
    return False


def toggle_message_like_for_coach(coach_id: str, message_id: str) -> Dict[str, Any]:
    row = coaching_chat_store.get_message_row(message_id)
    if not row or not _coach_can_like_message(coach_id, row):
        raise PermissionError("message_not_found")
    return coaching_chat_store.toggle_message_like(message_id, coach_id=coach_id)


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
