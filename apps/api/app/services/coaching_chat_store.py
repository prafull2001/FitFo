"""Supabase-backed message store for native coaching chat.

Replaced Whop chat: messages live in ``coaching_chat_messages`` and media in
Supabase Storage. A thread is keyed by (coach_id, chat_kind, client_id) —
shared rooms (announcement/general/ask) have ``client_id = null``; the 1:1
direct thread carries the client's id.

Author identity is synthetic and stable: ``coach:{coach_id}`` or
``client:{client_id}``. Both mobile apps only compare ``author.id`` against
``current_user_id``, so no external chat identity is needed anymore.
"""

from __future__ import annotations

import logging
import os
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, Iterable, List, Optional

from app.services.coaching_db import get_coaching_supabase

_LOG = logging.getLogger(__name__)

CHAT_KINDS = ("announcement", "general", "ask", "direct")

_LIKES_TABLE_MISSING = False


def _is_missing_likes_table(exc: BaseException) -> bool:
    text = str(exc).lower()
    return "coaching_chat_message_likes" in text and (
        "pgrst205" in text
        or "schema cache" in text
        or "could not find the table" in text
    )


def _mark_likes_table_missing(exc: BaseException) -> None:
    global _LIKES_TABLE_MISSING
    if _LIKES_TABLE_MISSING:
        return
    _LIKES_TABLE_MISSING = True
    _LOG.warning(
        "coaching_chat_message_likes is missing; chat likes disabled until "
        "apps/api/sql/088_coaching_chat_message_likes.sql is applied: %s",
        exc,
    )

_MESSAGE_SELECT = (
    "id, coach_id, chat_kind, client_id, sender_is_coach, sender_client_id, "
    "content, media_url, media_type, media_filename, metadata, created_at, edited_at"
)

DEFAULT_MESSAGE_LIMIT = 200

_GENERIC_PROFILE_NAME_MARKERS = ("fitfo user", "apple user", "icloud user")


def _is_generic_profile_name(value: str) -> bool:
    lower = (value or "").strip().lower()
    if not lower:
        return True
    return any(marker in lower for marker in _GENERIC_PROFILE_NAME_MARKERS)


def profile_public_display_name(profile: Dict[str, Any]) -> Optional[str]:
    """Public label for a FitFo profile — prefer @username over placeholder names."""
    username = (profile.get("username") or "").strip().lstrip("@")
    if username:
        return f"@{username.lower()}"
    full_name = (profile.get("full_name") or "").strip()
    if full_name and not _is_generic_profile_name(full_name):
        return full_name
    return None


def coach_author_id(coach_id: str) -> str:
    return f"coach:{coach_id}"


def client_author_id(client_id: str) -> str:
    return f"client:{client_id}"


# ── display names ────────────────────────────────────────────────────────────


def coach_display_name_from_row(coach: Dict[str, Any]) -> str:
    # Prefer the person name so DM avatars/labels match the coach the member
    # opened (Gabe), not a shared/stale brand string.
    for key in ("name", "brand_name", "handle"):
        value = (coach.get(key) or "").strip()
        if value:
            return value
    email = (coach.get("email") or "").strip()
    if "@" in email:
        return email.split("@", 1)[0]
    return "Coach"


def coach_display_name(coach_id: str) -> str:
    rows = (
        get_coaching_supabase()
        .table("coaching_coaches")
        .select("id, name, brand_name, handle, email")
        .eq("id", coach_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    return coach_display_name_from_row(rows[0] if rows else {})


def coach_display_names(coach_ids: Iterable[str]) -> Dict[str, str]:
    ids = sorted({str(cid) for cid in coach_ids if cid})
    if not ids:
        return {}
    rows = (
        get_coaching_supabase()
        .table("coaching_coaches")
        .select("id, name, brand_name, handle, email")
        .in_("id", ids)
        .execute()
        .data
        or []
    )
    return {str(row["id"]): coach_display_name_from_row(row) for row in rows}


def client_display_name_from_row(client: Dict[str, Any]) -> str:
    profile_id = client.get("profile_id")
    if profile_id:
        try:
            from app.services.supabase_db import get_profile_by_id

            profile = get_profile_by_id(str(profile_id))
            if profile:
                label = profile_public_display_name(profile)
                if label:
                    return label
        except Exception:  # noqa: BLE001 — fall back to roster fields
            pass
    for key in ("preferred_name", "name"):
        value = (client.get(key) or "").strip()
        if value and not _is_generic_profile_name(value):
            return value
    return "Member"


def client_display_names(client_ids: Iterable[str]) -> Dict[str, str]:
    ids = sorted({str(cid) for cid in client_ids if cid})
    if not ids:
        return {}
    rows = (
        get_coaching_supabase()
        .table("coaching_clients")
        .select("id, profile_id, name, preferred_name")
        .in_("id", ids)
        .execute()
        .data
        or []
    )
    return {str(row["id"]): client_display_name_from_row(row) for row in rows}


# ── message CRUD ─────────────────────────────────────────────────────────────


def _thread_query(coach_id: str, kind: str, client_id: Optional[str]):
    query = (
        get_coaching_supabase()
        .table("coaching_chat_messages")
        .select(_MESSAGE_SELECT)
        .eq("coach_id", coach_id)
        .eq("chat_kind", kind)
    )
    if kind == "direct":
        query = query.eq("client_id", client_id)
    else:
        query = query.is_("client_id", "null")
    return query


def list_messages(
    coach_id: str,
    kind: str,
    *,
    client_id: Optional[str] = None,
    limit: int = DEFAULT_MESSAGE_LIMIT,
) -> List[Dict[str, Any]]:
    """Most recent ``limit`` messages in a thread, oldest first."""
    rows = (
        _thread_query(coach_id, kind, client_id)
        .order("created_at", desc=True)
        .limit(limit)
        .execute()
        .data
        or []
    )
    return list(reversed(rows))


def list_shared_messages_for_coaches(
    coach_ids: Iterable[str],
    kind: str,
    *,
    limit: int = DEFAULT_MESSAGE_LIMIT,
) -> List[Dict[str, Any]]:
    """Shared rooms (announcement/general/ask) merged across equal-duo co-hosts."""
    if kind == "direct":
        raise ValueError("direct_thread_not_shared")
    ids = sorted({str(cid) for cid in coach_ids if cid})
    if not ids:
        return []
    if len(ids) == 1:
        return list_messages(ids[0], kind, limit=limit)
    rows = (
        get_coaching_supabase()
        .table("coaching_chat_messages")
        .select(_MESSAGE_SELECT)
        .in_("coach_id", ids)
        .eq("chat_kind", kind)
        .is_("client_id", "null")
        .order("created_at", desc=True)
        .limit(limit)
        .execute()
        .data
        or []
    )
    return list(reversed(rows))


def list_direct_messages_for_pairs(
    coach_ids: Iterable[str],
    client_ids: Iterable[str],
    *,
    limit: int = DEFAULT_MESSAGE_LIMIT,
) -> List[Dict[str, Any]]:
    """Direct DMs across coach/client sibling pairs (Jacob/Nuno 2:1), oldest first."""
    coaches = sorted({str(cid) for cid in coach_ids if cid})
    clients = sorted({str(cid) for cid in client_ids if cid})
    if not coaches or not clients:
        return []
    if len(coaches) == 1 and len(clients) == 1:
        return list_messages(coaches[0], "direct", client_id=clients[0], limit=limit)
    rows = (
        get_coaching_supabase()
        .table("coaching_chat_messages")
        .select(_MESSAGE_SELECT)
        .in_("coach_id", coaches)
        .eq("chat_kind", "direct")
        .in_("client_id", clients)
        .order("created_at", desc=True)
        .limit(limit)
        .execute()
        .data
        or []
    )
    return list(reversed(rows))


def latest_message(
    coach_id: str, kind: str, *, client_id: Optional[str] = None
) -> Optional[Dict[str, Any]]:
    rows = (
        _thread_query(coach_id, kind, client_id)
        .order("created_at", desc=True)
        .limit(1)
        .execute()
        .data
        or []
    )
    return rows[-1] if rows else None


def insert_message(
    *,
    coach_id: str,
    kind: str,
    client_id: Optional[str] = None,
    sender_is_coach: bool,
    sender_client_id: Optional[str] = None,
    content: str = "",
    media_url: Optional[str] = None,
    media_type: Optional[str] = None,
    media_filename: Optional[str] = None,
    metadata: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    payload: Dict[str, Any] = {
        "coach_id": coach_id,
        "chat_kind": kind,
        "client_id": client_id if kind == "direct" else None,
        "sender_is_coach": bool(sender_is_coach),
        "sender_client_id": None if sender_is_coach else sender_client_id,
        # Strip U+FFFC — Genmoji/stickers become object-replacement in TextInput.
        "content": (content or "").replace("\ufffc", "").strip(),
        "media_url": media_url,
        "media_type": media_type,
        "media_filename": media_filename,
        # Structured payload for interactive messages (e.g. webinar follow-up
        # buttons). Null for plain messages; identified by metadata->>'type'.
        "metadata": metadata,
    }
    rows = (
        get_coaching_supabase()
        .table("coaching_chat_messages")
        .insert(payload)
        .execute()
        .data
        or []
    )
    return rows[0] if rows else payload


def update_coach_message_content(
    coach_id: str,
    message_id: str,
    *,
    content: str,
) -> Optional[Dict[str, Any]]:
    """Update text on a coach-authored message. Returns the updated row."""
    text = (content or "").strip()
    if not text:
        raise ValueError("empty_message")
    rows = (
        get_coaching_supabase()
        .table("coaching_chat_messages")
        .select(_MESSAGE_SELECT)
        .eq("id", message_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    row = rows[0] if rows else None
    if not row or not row.get("sender_is_coach"):
        return None
    if str(row.get("coach_id") or "") != str(coach_id):
        return None
    if row.get("metadata"):
        return None
    now = datetime.now(timezone.utc).isoformat()
    updated = (
        get_coaching_supabase()
        .table("coaching_chat_messages")
        .update({"content": text, "edited_at": now})
        .eq("id", message_id)
        .eq("coach_id", coach_id)
        .execute()
        .data
        or []
    )
    return updated[0] if updated else None


def delete_message(coach_id: str, message_id: str) -> bool:
    """Remove a message from any of the coach's threads (coach moderation)."""
    removed = (
        get_coaching_supabase()
        .table("coaching_chat_messages")
        .delete()
        .eq("id", message_id)
        .eq("coach_id", coach_id)
        .execute()
        .data
        or []
    )
    return bool(removed)


def delete_shared_message(message_id: str, *, allowed_coach_ids: Iterable[str]) -> bool:
    """Remove a shared-room message when it belongs to a community co-host."""
    ids = sorted({str(cid) for cid in allowed_coach_ids if cid})
    if not ids:
        return False
    removed = (
        get_coaching_supabase()
        .table("coaching_chat_messages")
        .delete()
        .eq("id", message_id)
        .in_("coach_id", ids)
        .execute()
        .data
        or []
    )
    return bool(removed)


# ── formatting ───────────────────────────────────────────────────────────────


def to_chat_messages(
    rows: List[Dict[str, Any]],
    *,
    coach_id: str,
    coach_name: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """Shape DB rows like the raw chat messages the routers already format.

    Output items carry ``user`` (id/name/is_coach and, for client senders,
    ``client_id``) plus ``attachments`` in the shape ``format_chat_message``
    and the routers' ``_message_payload`` expect.
    """
    if not rows:
        return []
    coach_sender_ids = {
        str(row["coach_id"]) for row in rows if row.get("sender_is_coach")
    }
    coach_names = coach_display_names(coach_sender_ids)
    if coach_name and coach_id:
        coach_names.setdefault(coach_id, coach_name)
    names = client_display_names(
        row.get("sender_client_id") for row in rows if not row.get("sender_is_coach")
    )
    out: List[Dict[str, Any]] = []
    for row in rows:
        media_url = (row.get("media_url") or "").strip()
        attachments: List[Dict[str, Any]] = []
        message_type = "text"
        if media_url:
            media_type = str(row.get("media_type") or "")
            attachments.append(
                {
                    "id": str(row.get("id") or ""),
                    "url": media_url,
                    "content_type": media_type,
                    "filename": str(row.get("media_filename") or ""),
                }
            )
            if media_type.startswith("video/"):
                message_type = "video"
            elif media_type.startswith("audio/"):
                message_type = "audio"
            else:
                message_type = "image"

        if row.get("sender_is_coach"):
            sender_coach_id = str(row.get("coach_id") or coach_id)
            user = {
                "id": coach_author_id(sender_coach_id),
                "name": coach_names.get(sender_coach_id, coach_name or "Coach"),
                "is_coach": True,
            }
        else:
            sender_client_id = str(row.get("sender_client_id") or "")
            user = {
                "id": client_author_id(sender_client_id),
                "name": names.get(sender_client_id, "Member"),
                "is_coach": False,
            }
            if sender_client_id:
                user["client_id"] = sender_client_id

        item = {
            "id": str(row.get("id") or ""),
            "content": str(row.get("content") or ""),
            "created_at": row.get("created_at"),
            "edited_at": row.get("edited_at"),
            "message_type": message_type,
            "attachments": attachments,
            "user": user,
        }
        # Pass through structured metadata (interactive webinar follow-up, etc.)
        # so clients can render buttons/state without parsing text.
        metadata = row.get("metadata")
        if metadata:
            item["metadata"] = metadata
        out.append(item)
    return out


# ── direct-thread read state (coach unread badges) ───────────────────────────


def mark_coach_direct_thread_read(coach_id: str, client_id: str) -> None:
    """Persist that the coach opened this client's direct thread."""
    now = datetime.now(timezone.utc).isoformat()
    try:
        get_coaching_supabase().table("coaching_chat_thread_reads").upsert(
            {
                "coach_id": coach_id,
                "client_id": client_id,
                "read_at": now,
            },
            on_conflict="coach_id,client_id",
        ).execute()
    except Exception as exc:  # noqa: BLE001
        _LOG.debug(
            "direct thread mark read failed (%s %s): %s", coach_id, client_id, exc
        )


def coach_direct_thread_read_at_map(
    coach_id: str, client_ids: Iterable[str]
) -> Dict[str, str]:
    """Latest read_at per client for this coach's direct threads."""
    ids = sorted({str(cid) for cid in client_ids if cid})
    if not ids:
        return {}
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_chat_thread_reads")
            .select("client_id, read_at")
            .eq("coach_id", coach_id)
            .in_("client_id", ids)
            .execute()
            .data
            or []
        )
    except Exception as exc:  # noqa: BLE001
        _LOG.debug("direct thread read map failed (%s): %s", coach_id, exc)
        return {}
    out: Dict[str, str] = {}
    for row in rows:
        cid = str(row.get("client_id") or "")
        ts = row.get("read_at")
        if cid and ts:
            out[cid] = str(ts)
    return out


# ── media ────────────────────────────────────────────────────────────────────

_MEDIA_EXTENSIONS = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/heic": "heic",
    "image/heif": "heif",
    "video/mp4": "mp4",
    "video/quicktime": "mov",
    "video/x-m4v": "m4v",
    "audio/mpeg": "mp3",
    "audio/mp4": "m4a",
    "audio/m4a": "m4a",
    "audio/wav": "wav",
    "audio/webm": "webm",
    "audio/ogg": "ogg",
}


def _chat_media_bucket() -> str:
    # Chat media shares the public avatar/check-in bucket so no new bucket or
    # env var is needed. Override with SUPABASE_CHAT_MEDIA_BUCKET if desired.
    explicit = (os.environ.get("SUPABASE_CHAT_MEDIA_BUCKET") or "").strip()
    if explicit:
        return explicit
    return (os.environ.get("SUPABASE_AVATAR_BUCKET") or "profile-avatars").strip()


def upload_chat_media(
    coach_id: str, data: bytes, *, content_type: str, filename: Optional[str] = None
) -> str:
    """Store a validated chat attachment and return its public URL."""
    from app.services.supabase_db import (
        profile_avatar_public_url,
        upload_bytes_to_storage,
    )

    extension = _MEDIA_EXTENSIONS.get(content_type, "bin")
    bucket = _chat_media_bucket()
    path = f"coaching/chat/{coach_id}/{uuid.uuid4().hex}.{extension}"
    upload_bytes_to_storage(
        path=path,
        content=data,
        content_type=content_type,
        bucket=bucket,
        upsert=False,
    )
    return profile_avatar_public_url(bucket=bucket, object_path=path)


# ── message likes ────────────────────────────────────────────────────────────


def get_message_row(message_id: str) -> Optional[Dict[str, Any]]:
    rows = (
        get_coaching_supabase()
        .table("coaching_chat_messages")
        .select(_MESSAGE_SELECT)
        .eq("id", message_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    return rows[0] if rows else None


def like_counts(message_ids: Iterable[str]) -> Dict[str, int]:
    ids = sorted({str(mid) for mid in message_ids if mid})
    if not ids:
        return {}
    if _LIKES_TABLE_MISSING:
        return {mid: 0 for mid in ids}
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_chat_message_likes")
            .select("message_id")
            .in_("message_id", ids)
            .execute()
            .data
            or []
        )
    except Exception as exc:  # noqa: BLE001
        if _is_missing_likes_table(exc):
            _mark_likes_table_missing(exc)
            return {mid: 0 for mid in ids}
        raise
    counts: Dict[str, int] = {mid: 0 for mid in ids}
    for row in rows:
        mid = str(row.get("message_id") or "")
        if mid in counts:
            counts[mid] += 1
    return counts


def liked_message_ids(
    message_ids: Iterable[str],
    *,
    profile_id: Optional[str] = None,
    coach_id: Optional[str] = None,
) -> set[str]:
    ids = sorted({str(mid) for mid in message_ids if mid})
    if not ids or (not profile_id and not coach_id):
        return set()
    if _LIKES_TABLE_MISSING:
        return set()
    query = (
        get_coaching_supabase()
        .table("coaching_chat_message_likes")
        .select("message_id")
        .in_("message_id", ids)
    )
    if coach_id:
        query = query.eq("coach_id", coach_id)
    else:
        query = query.eq("profile_id", profile_id)
    try:
        rows = query.execute().data or []
    except Exception as exc:  # noqa: BLE001
        if _is_missing_likes_table(exc):
            _mark_likes_table_missing(exc)
            return set()
        raise
    return {str(row.get("message_id") or "") for row in rows if row.get("message_id")}


def attach_like_fields(
    messages: List[Dict[str, Any]],
    *,
    profile_id: Optional[str] = None,
    coach_id: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """Add ``like_count`` and ``liked_by_me`` to formatted message payloads."""
    if not messages:
        return messages
    ids = [str(m.get("id") or "") for m in messages if m.get("id")]
    # Likes are decoration — never let them take down the message list (e.g.
    # the likes table missing because a SQL migration wasn't applied yet).
    try:
        counts = like_counts(ids)
        liked = liked_message_ids(ids, profile_id=profile_id, coach_id=coach_id)
    except Exception:
        _LOG.exception("chat like lookup failed; serving messages without likes")
        counts = {}
        liked = set()
    out: List[Dict[str, Any]] = []
    for message in messages:
        mid = str(message.get("id") or "")
        enriched = dict(message)
        enriched["like_count"] = counts.get(mid, 0)
        enriched["liked_by_me"] = mid in liked
        out.append(enriched)
    return out


def toggle_message_like(
    message_id: str,
    *,
    profile_id: Optional[str] = None,
    coach_id: Optional[str] = None,
) -> Dict[str, Any]:
    if bool(profile_id) == bool(coach_id):
        raise ValueError("single_liker_required")
    if _LIKES_TABLE_MISSING:
        return {"message_id": message_id, "liked": False, "like_count": 0}
    supa = get_coaching_supabase()
    query = (
        supa.table("coaching_chat_message_likes")
        .select("message_id")
        .eq("message_id", message_id)
    )
    if coach_id:
        query = query.eq("coach_id", coach_id)
    else:
        query = query.eq("profile_id", profile_id)
    try:
        existing = query.limit(1).execute().data or []
        if existing:
            delete_query = (
                supa.table("coaching_chat_message_likes")
                .delete()
                .eq("message_id", message_id)
            )
            if coach_id:
                delete_query = delete_query.eq("coach_id", coach_id)
            else:
                delete_query = delete_query.eq("profile_id", profile_id)
            delete_query.execute()
            liked = False
        else:
            payload: Dict[str, Any] = {"message_id": message_id}
            if coach_id:
                payload["coach_id"] = coach_id
            else:
                payload["profile_id"] = profile_id
            supa.table("coaching_chat_message_likes").insert(payload).execute()
            liked = True
    except Exception as exc:  # noqa: BLE001
        if _is_missing_likes_table(exc):
            _mark_likes_table_missing(exc)
            return {"message_id": message_id, "liked": False, "like_count": 0}
        raise
    count = like_counts([message_id]).get(message_id, 0)
    return {"message_id": message_id, "liked": liked, "like_count": count}

