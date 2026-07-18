"""Global free-community chat — one Clash-of-Clans-style room for all members.

Distinct from per-coach ``coaching_chat_*``. Auth required; muted/banned
community members cannot post. First send joins ``community_members``.

Moderation: authors can remove their own messages; staff/moderators can hide
any message, mute members, and review reports.
"""

from __future__ import annotations

import logging
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from app.services import community, supabase_db

_LOG = logging.getLogger(__name__)

_TABLE = "community_chat_messages"
_REPORTS_TABLE = "community_chat_reports"
_MAX_BODY_LEN = 1000
_DEFAULT_LIMIT = 80
_MAX_LIMIT = 100
# Soft spam guard — same profile can't flood the global room.
_RATE_LIMIT_WINDOW = timedelta(seconds=8)
_RATE_LIMIT_MAX = 3

_OBJECT_REPLACEMENT = "\ufffc"
_REPORT_REASONS = frozenset({"spam", "harassment", "hate", "nsfw", "other"})
_MUTE_STATUSES = frozenset({"muted", "suspended", "banned"})


class CommunityChatError(Exception):
    """Expected chat failure the router maps to an HTTP status."""


class ChatForbidden(CommunityChatError):
    pass


class ChatValidation(CommunityChatError):
    pass


class ChatNotFound(CommunityChatError):
    pass


def _supa():
    return supabase_db.get_supabase()


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _clean_body(raw: str) -> str:
    text = (raw or "").replace(_OBJECT_REPLACEMENT, "").strip()
    # Collapse runaway whitespace but keep intentional newlines.
    text = re.sub(r"[ \t]+\n", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text


def _member_role(profile_id: str) -> str:
    member = community.get_member(profile_id)
    return (member or {}).get("role") or "member"


def is_moderator(profile_id: str) -> bool:
    return _member_role(profile_id) in community._STAFF_ROLES


def _serialize(row: Dict[str, Any], *, viewer_id: str) -> Dict[str, Any]:
    author_id = str(row.get("author_profile_id") or "")
    role = row.get("author_role") or "member"
    return {
        "id": row["id"],
        "body": row.get("body") or "",
        "created_at": row.get("created_at"),
        "mine": author_id == str(viewer_id),
        "author": {
            "profile_id": author_id or None,
            "name": row.get("author_name") or "FitFo Member",
            "handle": row.get("author_handle"),
            "avatar_url": row.get("author_avatar_url"),
            "role": role,
            "verified": role in community._STAFF_ROLES,
        },
    }


def list_messages(
    profile_id: str,
    *,
    before: Optional[str] = None,
    limit: int = _DEFAULT_LIMIT,
) -> Dict[str, Any]:
    """Newest page of visible messages, returned oldest-first for the UI."""
    capped = max(1, min(int(limit or _DEFAULT_LIMIT), _MAX_LIMIT))
    q = (
        _supa()
        .table(_TABLE)
        .select(
            "id, author_profile_id, author_name, author_handle, author_avatar_url, "
            "author_role, body, created_at"
        )
        .eq("status", "visible")
        .order("created_at", desc=True)
        .limit(capped)
    )
    if before:
        q = q.lt("created_at", before)
    rows = list(reversed(q.execute().data or []))
    return {
        "messages": [_serialize(r, viewer_id=profile_id) for r in rows],
        "current_user_id": profile_id,
        "can_post": _can_post(profile_id),
        "is_moderator": is_moderator(profile_id),
    }


def _can_post(profile_id: str) -> bool:
    member = community.get_member(profile_id)
    if not member:
        return True
    return member.get("status") not in _MUTE_STATUSES


def _assert_can_post(profile_id: str) -> Dict[str, Any]:
    member = community.get_member(profile_id)
    if member and member.get("status") in _MUTE_STATUSES:
        raise ChatForbidden("You've been muted in the FitFo community chat.")
    if not member:
        member = community.ensure_member(profile_id)
    return member


def _rate_limited(profile_id: str) -> bool:
    since = (_now() - _RATE_LIMIT_WINDOW).isoformat()
    try:
        rows = (
            _supa()
            .table(_TABLE)
            .select("id")
            .eq("author_profile_id", profile_id)
            .gte("created_at", since)
            .limit(_RATE_LIMIT_MAX + 1)
            .execute()
            .data
            or []
        )
    except Exception:  # noqa: BLE001
        _LOG.debug("community chat rate check failed", exc_info=True)
        return False
    return len(rows) >= _RATE_LIMIT_MAX


def send_message(profile_id: str, body: str) -> Dict[str, Any]:
    cleaned = _clean_body(body)
    if not cleaned:
        raise ChatValidation("Message can't be empty.")
    if len(cleaned) > _MAX_BODY_LEN:
        raise ChatValidation(f"Keep messages under {_MAX_BODY_LEN} characters.")

    member = _assert_can_post(profile_id)
    if _rate_limited(profile_id):
        raise ChatValidation("Slow down — wait a few seconds before sending again.")

    profile = supabase_db.get_profile_by_id(profile_id) or {}
    role = (member or {}).get("role") or "member"
    author_name = (
        profile.get("full_name") or profile.get("username") or "FitFo Member"
    )
    row = {
        "author_profile_id": profile_id,
        "author_name": author_name,
        "author_handle": profile.get("username"),
        "author_avatar_url": profile.get("avatar_url"),
        "author_role": role if role in community._STAFF_ROLES or role == "member" else "member",
        "body": cleaned,
        "status": "visible",
    }
    inserted = _supa().table(_TABLE).insert(row).execute().data or [row]
    community._bump_last_active(profile_id)
    community.track(profile_id, "engaged", {"surface": "chat"})
    return {
        "message": _serialize(inserted[0], viewer_id=profile_id),
        "can_post": True,
        "is_moderator": is_moderator(profile_id),
    }


def _get_message(message_id: str) -> Dict[str, Any]:
    rows = (
        _supa()
        .table(_TABLE)
        .select(
            "id, author_profile_id, author_name, author_handle, author_avatar_url, "
            "author_role, body, status, created_at"
        )
        .eq("id", message_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        raise ChatNotFound("Message not found.")
    return rows[0]


def hide_message(
    actor_id: str,
    message_id: str,
    *,
    reason: Optional[str] = None,
) -> Dict[str, Any]:
    """Soft-delete a message. Author or staff/moderator only."""
    row = _get_message(message_id)
    author_id = str(row.get("author_profile_id") or "")
    staff = is_moderator(actor_id)
    if author_id != str(actor_id) and not staff:
        raise ChatForbidden("You can only delete your own messages.")

    if row.get("status") != "visible":
        return {"ok": True, "message_id": message_id}

    patch: Dict[str, Any] = {
        "status": "removed",
        "removed_by": actor_id,
        "removed_at": _now().isoformat(),
    }
    clean_reason = (reason or "").strip()
    if clean_reason:
        patch["removed_reason"] = clean_reason[:240]
    elif staff and author_id != str(actor_id):
        patch["removed_reason"] = "removed_by_moderator"
    else:
        patch["removed_reason"] = "removed_by_author"

    try:
        _supa().table(_TABLE).update(patch).eq("id", message_id).execute()
    except Exception as exc:  # noqa: BLE001 — older DBs may lack audit columns
        if "removed_by" in str(exc).lower() or "removed_at" in str(exc).lower():
            _supa().table(_TABLE).update({"status": "removed"}).eq(
                "id", message_id
            ).execute()
        else:
            raise

    _LOG.info(
        "community_chat_message_hidden message=%s by=%s staff=%s",
        message_id,
        actor_id,
        staff,
    )
    return {"ok": True, "message_id": message_id}


def report_message(
    reporter_id: str,
    message_id: str,
    *,
    reason: str = "other",
    note: Optional[str] = None,
) -> Dict[str, Any]:
    """Member flags a message for moderator review."""
    row = _get_message(message_id)
    if str(row.get("author_profile_id") or "") == str(reporter_id):
        raise ChatValidation("You can't report your own message.")

    clean_reason = (reason or "other").strip().lower()
    if clean_reason not in _REPORT_REASONS:
        clean_reason = "other"
    clean_note = (note or "").strip()[:500] or None

    # Ensure reporter has a membership row (explicit engage).
    community.ensure_member(reporter_id)

    payload = {
        "message_id": message_id,
        "reporter_profile_id": reporter_id,
        "reason": clean_reason,
        "note": clean_note,
        "status": "open",
    }
    try:
        _supa().table(_REPORTS_TABLE).upsert(
            payload, on_conflict="message_id,reporter_profile_id"
        ).execute()
    except Exception as exc:  # noqa: BLE001
        # Table missing or unique race — fall back to plain insert once.
        if "community_chat_reports" in str(exc).lower():
            raise
        try:
            _supa().table(_REPORTS_TABLE).insert(payload).execute()
        except Exception as insert_exc:  # noqa: BLE001
            if "duplicate" in str(insert_exc).lower() or "unique" in str(insert_exc).lower():
                return {"ok": True, "message_id": message_id, "already_reported": True}
            raise

    community.track(reporter_id, "engaged", {"surface": "chat_report", "reason": clean_reason})
    return {"ok": True, "message_id": message_id}


def set_member_chat_status(
    actor_id: str,
    target_profile_id: str,
    *,
    status: str,
) -> Dict[str, Any]:
    """Mute / ban / reinstate a member in free community (staff only)."""
    if not is_moderator(actor_id):
        raise ChatForbidden("Only moderators can mute members.")
    if str(actor_id) == str(target_profile_id):
        raise ChatValidation("You can't mute yourself.")

    clean = (status or "").strip().lower()
    if clean not in ("active", "muted", "banned"):
        raise ChatValidation("status must be active, muted, or banned.")

    target = community.get_member(target_profile_id)
    if not target:
        target = community.ensure_member(target_profile_id)

    if (target.get("role") or "member") in community._STAFF_ROLES and clean != "active":
        raise ChatForbidden("You can't mute another moderator.")

    _supa().table("community_members").update({"status": clean}).eq(
        "profile_id", target_profile_id
    ).execute()
    _LOG.info(
        "community_chat_member_status actor=%s target=%s status=%s",
        actor_id,
        target_profile_id,
        clean,
    )
    return {
        "ok": True,
        "profile_id": target_profile_id,
        "status": clean,
    }
