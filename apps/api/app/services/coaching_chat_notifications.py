"""Push + snapshot helpers for native coaching chat."""

from __future__ import annotations

import logging
from typing import Any, Dict, List, Optional

from app.services.coaching_db import get_coaching_supabase

_LOG = logging.getLogger(__name__)

CHAT_PUSH_KIND = "coaching-chat"
CHAT_KINDS = ("announcement", "general", "ask", "direct")


def _preview(
    content: str,
    *,
    has_attachments: bool = False,
    attachment_kind: str = "photo",
) -> str:
    text = (content or "").strip()
    if text:
        return text[:160]
    if has_attachments:
        if attachment_kind == "audio":
            return "Sent a voice message"
        return "Sent a photo"
    return "Sent a message"


def _first_name(label: str) -> str:
    cleaned = (label or "").strip()
    if not cleaned:
        return "Someone"
    return cleaned.split()[0]


def _room_title(kind: str, coach_name: str) -> str:
    normalized = (kind or "").strip().lower()
    if normalized == "announcement":
        return f"{coach_name} · Announcements"
    if normalized == "ask":
        return f"{coach_name} · Ask"
    if normalized == "direct":
        return coach_name
    return f"{coach_name} · General"


def _push_title_and_body(
    *,
    author_name: str,
    coach_label: str,
    chat_kind: str,
    content: str,
    sender_is_coach: bool,
    has_attachments: bool = False,
    attachment_kind: str = "photo",
) -> tuple[str, str]:
    """iMessage-style: person as title, message text as body — no alert CTAs."""
    preview = _preview(
        content, has_attachments=has_attachments, attachment_kind=attachment_kind
    )
    author = (author_name or "").strip() or coach_label

    if chat_kind == "direct":
        return _first_name(author), preview

    if chat_kind == "announcement":
        return _room_title("announcement", coach_label), preview

    if sender_is_coach:
        return _first_name(coach_label), preview

    return _first_name(author), preview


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
        from app.services.supabase_db import list_primary_expo_push_token_for_user

        if coaching_chat_mute.is_muted(profile_id, coach_id, chat_kind):
            return

        token = list_primary_expo_push_token_for_user(profile_id)
        if not token:
            return
        data: Dict[str, Any] = {
            "kind": CHAT_PUSH_KIND,
            "coachId": coach_id,
            "chatKind": chat_kind,
        }
        if message_id:
            data["messageId"] = message_id
        expo_push.send_push(
            expo_push_tokens=[token],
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
    return str(row.get("name") or row.get("brand_name") or "Your coach").strip()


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


_GONE_CLIENT_STATUSES = frozenset(
    {"archived", "cancelled", "canceled", "inactive", "deleted"}
)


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


def _community_member_profile_ids(
    coach_id: str, *, exclude_profile_id: Optional[str] = None
) -> List[str]:
    """Every community member who should get shared-room pushes (incl. duo partners).

    Unions clients across ``community_member_coach_ids`` so a Jacob announcement
    also reaches Nuno's roster (and vice versa). Includes paused/trialing;
    excludes archived/cancelled/inactive.
    """
    from app.services.coaching_public import community_member_coach_ids

    coach_ids = [str(cid) for cid in community_member_coach_ids(coach_id) if cid]
    if not coach_ids:
        coach_ids = [str(coach_id)]

    seen: set[str] = set()
    profile_ids: List[str] = []
    for cid in coach_ids:
        rows = (
            get_coaching_supabase()
            .table("coaching_clients")
            .select("profile_id, status")
            .eq("coach_id", cid)
            .execute()
            .data
            or []
        )
        for row in rows:
            profile_id = row.get("profile_id")
            if not profile_id:
                continue
            pid = str(profile_id)
            if exclude_profile_id and pid == str(exclude_profile_id):
                continue
            status = str(row.get("status") or "active").strip().lower()
            if status in _GONE_CLIENT_STATUSES:
                continue
            if pid in seen:
                continue
            seen.add(pid)
            profile_ids.append(pid)
    return profile_ids


def _push_announcement_to_community(
    *,
    coach_id: str,
    title: str,
    body: str,
    message_id: Optional[str],
    exclude_profile_id: Optional[str],
) -> None:
    """Fan out an announcement to every community member (batched Expo send)."""
    try:
        from app.services import expo_push
        from app.services.supabase_db import list_primary_expo_push_tokens_for_users

        profile_ids = _community_member_profile_ids(
            coach_id, exclude_profile_id=exclude_profile_id
        )
        if not profile_ids:
            _LOG.info(
                "announcement push: no community members coach=%s", coach_id
            )
            return

        token_map = list_primary_expo_push_tokens_for_users(profile_ids)
        tokens = [tok for tok in token_map.values() if tok]
        if not tokens:
            _LOG.info(
                "announcement push: no device tokens coach=%s members=%s",
                coach_id,
                len(profile_ids),
            )
            return

        data: Dict[str, Any] = {
            "kind": CHAT_PUSH_KIND,
            "coachId": coach_id,
            "chatKind": "announcement",
        }
        if message_id:
            data["messageId"] = message_id

        for offset in range(0, len(tokens), 100):
            expo_push.send_push(
                expo_push_tokens=tokens[offset : offset + 100],
                title=title,
                body=body,
                data=data,
                log_label=f"coaching-chat:{coach_id}:announcement",
            )
        _LOG.info(
            "announcement push sent coach=%s members=%s tokens=%s",
            coach_id,
            len(profile_ids),
            len(tokens),
        )
    except Exception as exc:  # noqa: BLE001
        _LOG.info("announcement community push skipped (%s): %s", coach_id, exc)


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
    attachment_kind: str = "photo",
) -> None:
    """Best-effort push to everyone who should know about a new chat message."""
    kind = (chat_kind or "").strip().lower()
    if kind == "community":
        kind = "general"
    if kind not in CHAT_KINDS:
        return

    coach_label = _coach_name(coach_id)
    title, body = _push_title_and_body(
        author_name=author_name,
        coach_label=coach_label,
        chat_kind=kind,
        content=content,
        sender_is_coach=sender_is_coach,
        has_attachments=has_attachments,
        attachment_kind=attachment_kind,
    )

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

    # Announcements: every community member (duo-wide), mute bypassed.
    if kind == "announcement":
        _push_announcement_to_community(
            coach_id=coach_id,
            title=title,
            body=body,
            message_id=message_id,
            exclude_profile_id=sender_profile_id,
        )
        return

    # General / Ask (community chat): no member fan-out pushes — too noisy.
    # Only notify the coach when a member posts so questions still surface.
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
    """Latest message per chat channel for polling clients on mobile.

    Includes waitlist leads (post-call outreach) so coach DMs surface on Home
    and in the Coach hub without requiring an active paid roster status.
    """
    from app.services import coaching_chat_store

    clients = (
        get_coaching_supabase()
        .table("coaching_clients")
        .select("id, coach_id, profile_id, name, preferred_name, email, status")
        .eq("profile_id", profile_id)
        .in_("status", ["active", "waitlist", "paused"])
        .execute()
        .data
        or []
    )
    snapshots: List[Dict[str, Any]] = []
    for client in clients:
        coach_id = str(client.get("coach_id") or "")
        client_id = str(client.get("id") or "")
        if not coach_id or not client_id:
            continue
        coach_label = _coach_name(coach_id)
        my_author_id = coaching_chat_store.client_author_id(client_id)

        for kind in CHAT_KINDS:
            try:
                latest = coaching_chat_store.latest_message(
                    coach_id,
                    kind,
                    client_id=client_id if kind == "direct" else None,
                )
                if not latest:
                    continue
                message = coaching_chat_store.to_chat_messages(
                    [latest], coach_id=coach_id, coach_name=coach_label
                )[0]
                author = message.get("user") or {}
                author_id = str(author.get("id") or "")
                has_attachments = bool(message.get("attachments"))
                snapshots.append(
                    {
                        "coach_id": coach_id,
                        "coach_name": coach_label,
                        "kind": kind,
                        "message_id": str(message.get("id") or ""),
                        "created_at": message.get("created_at"),
                        "author_id": author_id,
                        "author_name": str(author.get("name") or "Someone"),
                        "preview": _preview(str(message.get("content") or ""), has_attachments=has_attachments),
                        "is_mine": author_id == my_author_id,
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
