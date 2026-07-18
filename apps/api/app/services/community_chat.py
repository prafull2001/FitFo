"""Global free-community chat — one Clash-of-Clans-style room for all members.

Distinct from per-coach ``coaching_chat_*``. Auth required; muted/banned
community members cannot post. First send joins ``community_members``.
"""

from __future__ import annotations

import logging
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from app.services import community, supabase_db

_LOG = logging.getLogger(__name__)

_TABLE = "community_chat_messages"
_MAX_BODY_LEN = 1000
_DEFAULT_LIMIT = 80
_MAX_LIMIT = 100
# Soft spam guard — same profile can't flood the global room.
_RATE_LIMIT_WINDOW = timedelta(seconds=8)
_RATE_LIMIT_MAX = 3

_OBJECT_REPLACEMENT = "\ufffc"


class CommunityChatError(Exception):
    """Expected chat failure the router maps to an HTTP status."""


class ChatForbidden(CommunityChatError):
    pass


class ChatValidation(CommunityChatError):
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
    }


def _can_post(profile_id: str) -> bool:
    member = community.get_member(profile_id)
    if not member:
        return True
    return member.get("status") not in ("muted", "suspended", "banned")


def _assert_can_post(profile_id: str) -> Dict[str, Any]:
    member = community.get_member(profile_id)
    if member and member.get("status") in ("muted", "suspended", "banned"):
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
    }
