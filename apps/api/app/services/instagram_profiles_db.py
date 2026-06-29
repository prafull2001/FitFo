"""Cache for public Instagram profile lookups."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from app.services.supabase_db import get_supabase

CACHE_TTL = timedelta(days=7)


def get_cached_profile(username: str) -> Optional[dict[str, Any]]:
    clean = username.strip().lower()
    if not clean:
        return None
    supa = get_supabase()
    result = (
        supa.table("instagram_profiles")
        .select("*")
        .eq("username", clean)
        .limit(1)
        .execute()
    )
    rows = result.data or []
    if not rows:
        return None
    row = rows[0]
    if not isinstance(row, dict):
        return None
    last_checked = row.get("last_checked_at")
    if isinstance(last_checked, str):
        try:
            checked_at = datetime.fromisoformat(last_checked.replace("Z", "+00:00"))
        except ValueError:
            checked_at = None
    elif isinstance(last_checked, datetime):
        checked_at = last_checked
    else:
        checked_at = None
    if checked_at is not None:
        if checked_at.tzinfo is None:
            checked_at = checked_at.replace(tzinfo=timezone.utc)
        if checked_at < datetime.now(timezone.utc) - CACHE_TTL:
            return None
    return row


def upsert_profile(username: str, profile: dict[str, Any]) -> dict[str, Any]:
    clean = username.strip().lower()
    now = datetime.now(timezone.utc).isoformat()
    payload = {
        "username": clean,
        "display_name": profile.get("display_name"),
        "profile_picture_url": profile.get("profile_picture_url"),
        "followers_count": profile.get("followers_count"),
        "following_count": profile.get("following_count"),
        "posts_count": profile.get("posts_count"),
        "bio": profile.get("bio"),
        "is_private": profile.get("is_private"),
        "is_verified_on_instagram": profile.get("is_verified_on_instagram"),
        "raw_data": profile.get("raw_data"),
        "last_checked_at": now,
        "updated_at": now,
    }
    supa = get_supabase()
    result = (
        supa.table("instagram_profiles")
        .upsert(payload, on_conflict="username")
        .execute()
    )
    rows = result.data or []
    if rows and isinstance(rows[0], dict):
        return rows[0]
    return {**payload, "id": profile.get("id")}
