"""Push + snapshot helpers for native coaching chat."""

from __future__ import annotations

import logging
from typing import Any, Dict, List, Optional

from app.services.coaching_db import get_coaching_supabase

_LOG = logging.getLogger(__name__)

CHAT_PUSH_KIND = "coaching-chat"
CHAT_KINDS = ("announcement", "general", "ask", "direct")


def _preview(content: str, *, has_attachments: bool = False) -> str:
    text = (content or "").strip()
    if text:
        return text[:160]
    if has_attachments:
        return "Sent an attachment"
    return "New message"


def _room_title(kind: str, coach_name: str) -> str:
    normalized = (kind or "").strip().lower()
    if normalized == "announcement":
        return f"{coach_name} · Announcements"
    if normalized == "ask":
        return f"{coach_name} · Ask"
    if normalized == "direct":
        return coach_name
    return f"{coach_name} · General"


def _push_to_profile(
    profile_id: str,
    *,
    title: str,
    body: str,
    coach_id: str,
    chat_kind: str,
    message_id: Optional[str] = None,
) -> None:
    if not profile_id:
        return
    try:
        from app.services import coaching_chat_mute, expo_push
        from app.services.supabase_db import list_expo_push_tokens_for_user

        if coaching_chat_mute.is_muted(profile_id, coach_id, chat_kind):
            return

        tokens = list_expo_push_tokens_for_user(profile_id)
        if not tokens:
            return
        data: Dict[str, Any] = {
            "kind": CHAT_PUSH_KIND,
            "coachId": coach_id,
            "chatKind": chat_kind,
        }
        if message_id:
            data["messageId"] = message_id
        expo_push.send_push(
            expo_push_tokens=tokens,
            title=title,
            body=body,
            data=data,
            log_label=f"coaching-chat:{coach_id}:{chat_kind}",
        )
    except Exception as exc:  # noqa: BLE001
        _LOG.info("coaching chat push skipped (%s): %s", profile_id, exc)


def _coach_name(coach_id: str) -> str:
    rows = (
        get_coaching_supabase()
        .table("coaching_coaches")
        .select("name, brand_name")
        .eq("id", coach_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        return "Your coach"
    row = rows[0]
    return str(row.get("brand_name") or row.get("name") or "Your coach").strip()


def _coach_profile_id(coach_id: str) -> Optional[str]:
    rows = (
        get_coaching_supabase()
        .table("coaching_coaches")
        .select("profile_id")
        .eq("id", coach_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    profile_id = rows[0].get("profile_id") if rows else None
    return str(profile_id).strip() if profile_id else None


def _active_clients_for_coach(
    coach_id: str, *, exclude_profile_id: Optional[str] = None
) -> List[Dict[str, Any]]:
    rows = (
        get_coaching_supabase()
        .table("coaching_clients")
        .select("id, profile_id, name, preferred_name")
        .eq("coach_id", coach_id)
        .eq("status", "active")
        .execute()
        .data
        or []
    )
    filtered: List[Dict[str, Any]] = []
    for row in rows:
        profile_id = row.get("profile_id")
        if not profile_id:
            continue
        if exclude_profile_id and str(profile_id) == str(exclude_profile_id):
            continue
        filtered.append(row)
    return filtered


def notify_new_chat_message(
    *,
    coach_id: str,
    chat_kind: str,
    author_name: str,
    content: str,
    message_id: Optional[str] = None,
    sender_profile_id: Optional[str] = None,
    sender_is_coach: bool = False,
    client_id: Optional[str] = None,
    has_attachments: bool = False,
) -> None:
    """Best-effort push to everyone who should know about a new chat message."""
    kind = (chat_kind or "").strip().lower()
    if kind == "community":
        kind = "general"
    if kind not in CHAT_KINDS:
        return

    coach_label = _coach_name(coach_id)
    title = _room_title(kind, coach_label)
    body = f"{author_name}: {_preview(content, has_attachments=has_attachments)}"

    if kind == "direct":
        if sender_is_coach and client_id:
            rows = (
                get_coaching_supabase()
                .table("coaching_clients")
                .select("profile_id")
                .eq("id", client_id)
                .limit(1)
                .execute()
                .data
                or []
            )
            profile_id = rows[0].get("profile_id") if rows else None
            if profile_id:
                _push_to_profile(
                    str(profile_id),
                    title=title,
                    body=body,
                    coach_id=coach_id,
                    chat_kind=kind,
                    message_id=message_id,
                )
            return

        coach_profile_id = _coach_profile_id(coach_id)
        if coach_profile_id and str(coach_profile_id) != str(sender_profile_id or ""):
            _push_to_profile(
                coach_profile_id,
                title=title,
                body=body,
                coach_id=coach_id,
                chat_kind=kind,
                message_id=message_id,
            )
        return

    for client in _active_clients_for_coach(
        coach_id, exclude_profile_id=sender_profile_id
    ):
        _push_to_profile(
            str(client["profile_id"]),
            title=title,
            body=body,
            coach_id=coach_id,
            chat_kind=kind,
            message_id=message_id,
        )

    if not sender_is_coach:
        coach_profile_id = _coach_profile_id(coach_id)
        if coach_profile_id and str(coach_profile_id) != str(sender_profile_id or ""):
            _push_to_profile(
                coach_profile_id,
                title=title,
                body=body,
                coach_id=coach_id,
                chat_kind=kind,
                message_id=message_id,
            )


def get_chat_snapshot_for_profile(profile_id: str) -> List[Dict[str, Any]]:
    """Latest message per chat channel for polling clients on mobile."""
    from app.services import coaching_client_chat, whop_chat

    clients = (
        get_coaching_supabase()
        .table("coaching_clients")
        .select("id, coach_id, profile_id, name, preferred_name, email, whop_user_id")
        .eq("profile_id", profile_id)
        .eq("status", "active")
        .execute()
        .data
        or []
    )
    snapshots: List[Dict[str, Any]] = []
    for client in clients:
        coach_id = str(client.get("coach_id") or "")
        if not coach_id:
            continue
        coach_label = _coach_name(coach_id)
        try:
            user_id = coaching_client_chat.ensure_client_whop_user(str(client["id"]))
        except Exception:
            continue

        for kind in CHAT_KINDS:
            try:
                room = coaching_client_chat._resolve_room_for_client(
                    coach_id, str(client["id"]), kind=kind
                )
                channel_id = str(room.get("whop_channel_id") or "")
                if not channel_id:
                    continue
                messages = whop_chat.list_messages_as_user(
                    user_id=user_id, channel_id=channel_id, limit=8
                )
                if not messages:
                    continue
                latest = messages[-1]
                author = latest.get("user") if isinstance(latest.get("user"), dict) else {}
                author_id = str(author.get("id") or "")
                attachments = latest.get("attachments")
                has_attachments = isinstance(attachments, list) and len(attachments) > 0
                snapshots.append(
                    {
                        "coach_id": coach_id,
                        "coach_name": coach_label,
                        "kind": kind,
                        "message_id": str(latest.get("id") or ""),
                        "created_at": latest.get("created_at"),
                        "author_id": author_id,
                        "author_name": str(author.get("name") or "Someone"),
                        "preview": _preview(str(latest.get("content") or ""), has_attachments=has_attachments),
                        "is_mine": author_id == user_id,
                        "room_title": _room_title(kind, coach_label),
                    }
                )
            except Exception as exc:  # noqa: BLE001
                _LOG.debug(
                    "chat snapshot skip coach=%s kind=%s profile=%s: %s",
                    coach_id,
                    kind,
                    profile_id,
                    exc,
                )
    return snapshots
