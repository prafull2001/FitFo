"""Public Instagram username lookup with cache + Apify provider."""

from __future__ import annotations

import re
from typing import Any, Literal, Optional

from app.services import coaching_social, instagram_profiles_db

InstagramLookupStatus = Literal["valid", "invalid", "unavailable"]

USERNAME_RE = re.compile(r"^[a-z0-9_](?:[a-z0-9._]{0,28}[a-z0-9_])?$")

_UNAVAILABLE_REASONS = {
    "missing_token",
    "timeout",
    "request_failed",
    "bad_json",
}


def normalize_instagram_username(raw: str) -> str:
    value = (raw or "").strip()
    for prefix in (
        "https://www.instagram.com/",
        "https://instagram.com/",
        "http://www.instagram.com/",
        "http://instagram.com/",
    ):
        if value.lower().startswith(prefix):
            value = value[len(prefix) :]
            break
    value = value.lstrip("@")
    value = value.split("?")[0].strip("/")
    return value.lower()


def _profile_response(
    *,
    status: InstagramLookupStatus,
    username: str,
    row: Optional[dict[str, Any]] = None,
    reason: Optional[str] = None,
    source: Optional[str] = None,
) -> dict[str, Any]:
    out: dict[str, Any] = {"status": status, "username": username}
    if reason:
        out["reason"] = reason
    if row:
        out.update(
            {
                "display_name": row.get("display_name"),
                "profile_picture_url": row.get("profile_picture_url"),
                "followers_count": row.get("followers_count"),
                "following_count": row.get("following_count"),
                "posts_count": row.get("posts_count"),
                "bio": row.get("bio"),
                "is_private": row.get("is_private"),
                "is_verified_on_instagram": row.get("is_verified_on_instagram"),
            }
        )
        if source:
            out["source"] = source
    return out


def _row_from_apify(username: str, result: dict[str, Any]) -> dict[str, Any]:
    raw = result.get("raw")
    following_count = result.get("following_count")
    posts_count = result.get("posts_count")
    is_private = result.get("is_private")
    is_verified = result.get("is_verified_on_instagram")
    if isinstance(raw, dict):
        following_count = following_count or coaching_social._first_int(
            raw, "followsCount", "followingCount", "following"
        )
        posts_count = posts_count or coaching_social._first_int(
            raw, "postsCount", "posts", "mediaCount"
        )
        if is_private is None:
            private_val = raw.get("private")
            if isinstance(private_val, bool):
                is_private = private_val
            elif isinstance(raw.get("isPrivate"), bool):
                is_private = raw.get("isPrivate")
        if is_verified is None:
            verified_val = raw.get("verified")
            if isinstance(verified_val, bool):
                is_verified = verified_val
            elif isinstance(raw.get("isVerified"), bool):
                is_verified = raw.get("isVerified")
    return {
        "display_name": result.get("name"),
        "profile_picture_url": result.get("avatar_url"),
        "followers_count": result.get("followers"),
        "following_count": following_count,
        "posts_count": posts_count,
        "bio": result.get("bio"),
        "is_private": is_private,
        "is_verified_on_instagram": is_verified,
        "raw_data": raw if isinstance(raw, dict) else None,
    }


async def lookup_instagram_username(raw: str) -> dict[str, Any]:
    username = normalize_instagram_username(raw)
    if not username or not USERNAME_RE.fullmatch(username):
        return _profile_response(
            status="invalid",
            username=username,
            reason="invalid_format",
        )

    cached = instagram_profiles_db.get_cached_profile(username)
    if cached:
        return _profile_response(
            status="valid",
            username=username,
            row=cached,
            source="cache",
        )

    result = await coaching_social.fetch_instagram_profile_apify(username)
    if not result.get("found"):
        reason = str(result.get("reason") or "account_not_found")
        if reason in _UNAVAILABLE_REASONS or reason.startswith("http_"):
            return _profile_response(
                status="unavailable",
                username=username,
                reason="lookup_failed",
            )
        return _profile_response(
            status="invalid",
            username=username,
            reason="account_not_found",
        )

    row_payload = _row_from_apify(username, result)
    saved = instagram_profiles_db.upsert_profile(username, row_payload)
    return _profile_response(
        status="valid",
        username=username,
        row=saved,
        source="live",
    )
