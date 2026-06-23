"""Pull a coach's public profile (name, photo, bio) from their social handle.

Used by onboarding so a coach can start by dropping their Instagram / TikTok
handle and have FitFo prefill the rest. Best-effort by design — every path
degrades to ``found: False`` so the coach can just type their details in.

- TikTok  → Apify TikTok profile scraper (``clockworks/tiktok-scraper``, profile mode).
- Instagram → Apify Instagram Profile Scraper (``apify/instagram-profile-scraper``).
  Replaces the old raw OG-tag scrape, which Instagram's login wall usually blocked.
"""

from __future__ import annotations

import logging
import os
import re
from typing import Any, Dict, Optional

_LOG = logging.getLogger(__name__)

# Apify config (server-side only — never exposed to the frontend).
_DEFAULT_INSTAGRAM_ACTOR_ID = "apify~instagram-profile-scraper"
_DEFAULT_TIKTOK_ACTOR_ID = "clockworks~tiktok-scraper"
_DEFAULT_APIFY_TIMEOUT_SECONDS = 45.0

_INSTAGRAM_USERNAME_RE = re.compile(r"^[a-zA-Z0-9._]{1,30}$")
_TIKTOK_USERNAME_RE = re.compile(r"^[a-zA-Z0-9._]{1,24}$")


def _apify_timeout_seconds() -> float:
    raw = (os.environ.get("APIFY_TIMEOUT_SECONDS") or "").strip()
    if not raw:
        return _DEFAULT_APIFY_TIMEOUT_SECONDS
    try:
        value = float(raw)
    except ValueError:
        return _DEFAULT_APIFY_TIMEOUT_SECONDS
    return value if value > 0 else _DEFAULT_APIFY_TIMEOUT_SECONDS


def _instagram_actor_id() -> str:
    return (
        os.environ.get("APIFY_INSTAGRAM_PROFILE_ACTOR_ID") or _DEFAULT_INSTAGRAM_ACTOR_ID
    ).strip() or _DEFAULT_INSTAGRAM_ACTOR_ID


def _tiktok_actor_id() -> str:
    return (
        os.environ.get("APIFY_TIKTOK_PROFILE_ACTOR_ID") or _DEFAULT_TIKTOK_ACTOR_ID
    ).strip() or _DEFAULT_TIKTOK_ACTOR_ID


def _clean_handle(handle: str) -> str:
    h = (handle or "").strip()
    # Accept a full URL or an @handle and reduce to the bare username.
    h = re.sub(r"^https?://(www\.)?(instagram|tiktok)\.com/", "", h, flags=re.I)
    h = h.split("?")[0].split("/")[0]
    return h.lstrip("@").strip()


def _instagram_profile_url(handle: str) -> str:
    return f"https://www.instagram.com/{handle}/"


def _tiktok_profile_url(handle: str) -> str:
    return f"https://www.tiktok.com/@{handle}"


def _first_str(item: Dict[str, Any], *keys: str) -> Optional[str]:
    """First non-empty string value among the given keys (defensive about field names)."""
    for key in keys:
        value = item.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip()
    return None


def _first_int(item: Dict[str, Any], *keys: str) -> Optional[int]:
    for key in keys:
        value = item.get(key)
        if isinstance(value, bool):
            continue
        if isinstance(value, int):
            return value
        if isinstance(value, str) and value.strip().isdigit():
            return int(value.strip())
    return None


def _empty(platform: str, handle: str) -> Dict[str, Any]:
    return {
        "found": False,
        "platform": platform,
        "handle": handle,
        "name": None,
        "avatar_url": None,
        "bio": None,
    }


def _empty_instagram(handle: str, reason: str) -> Dict[str, Any]:
    return {
        "found": False,
        "platform": "instagram",
        "handle": handle,
        "name": None,
        "avatar_url": None,
        "bio": None,
        "profile_url": _instagram_profile_url(handle),
        "reason": reason,
    }


def _empty_tiktok(handle: str, reason: str) -> Dict[str, Any]:
    return {
        "found": False,
        "platform": "tiktok",
        "handle": handle,
        "name": None,
        "avatar_url": None,
        "bio": None,
        "profile_url": _tiktok_profile_url(handle),
        "reason": reason,
    }


async def fetch_tiktok_profile_apify(handle: str) -> Dict[str, Any]:
    """Pull a TikTok profile via Apify's TikTok scraper (profile mode).

    Fails softly: missing token, invalid username, timeout, HTTP error, or an
    empty dataset all return ``found: False`` with a ``reason`` so onboarding is
    never blocked.
    """
    clean = _clean_handle(handle)
    if not clean:
        return _empty_tiktok(clean, "invalid_handle")
    if not _TIKTOK_USERNAME_RE.match(clean):
        return _empty_tiktok(clean, "invalid_handle")

    token = (os.environ.get("APIFY_TOKEN") or "").strip()
    if not token:
        _LOG.info("tiktok autofill skipped: APIFY_TOKEN not set")
        return _empty_tiktok(clean, "missing_token")

    actor_id = _tiktok_actor_id()
    url = f"https://api.apify.com/v2/acts/{actor_id}/run-sync-get-dataset-items"
    payload: Dict[str, Any] = {
        "profiles": [clean],
        "resultsPerPage": 1,
        "profileScrapeSections": ["videos"],
        "profileSorting": "latest",
        "excludePinnedPosts": False,
        "shouldDownloadVideos": False,
        "shouldDownloadCovers": False,
        "shouldDownloadSlideshowImages": False,
        "shouldDownloadAvatars": False,
        "shouldDownloadMusicCovers": False,
        "scrapeRelatedVideos": False,
    }

    try:
        import httpx

        timeout = httpx.Timeout(_apify_timeout_seconds(), connect=15.0)
        async with httpx.AsyncClient(timeout=timeout) as client:
            resp = await client.post(url, params={"token": token}, json=payload)
    except httpx.TimeoutException:
        _LOG.info("tiktok autofill timed out (%s)", clean)
        return _empty_tiktok(clean, "timeout")
    except Exception as exc:  # noqa: BLE001 - best-effort, never block onboarding
        _LOG.info("tiktok autofill request failed (%s): %s", clean, exc)
        return _empty_tiktok(clean, "request_failed")

    if resp.status_code < 200 or resp.status_code >= 300:
        _LOG.info("tiktok autofill http %s (%s)", resp.status_code, clean)
        return _empty_tiktok(clean, f"http_{resp.status_code}")

    try:
        data = resp.json()
    except ValueError:
        return _empty_tiktok(clean, "bad_json")

    item: Optional[Dict[str, Any]] = None
    if isinstance(data, list):
        for raw in data:
            if isinstance(raw, dict):
                item = raw
                break
    elif isinstance(data, dict):
        item = data
    if not item:
        return _empty_tiktok(clean, "no_results")

    # The scraper returns video items; profile fields live on `authorMeta`.
    # Merge so authorMeta wins, then extract defensively from either shape.
    author = item.get("authorMeta")
    merged: Dict[str, Any] = dict(item)
    if isinstance(author, dict):
        merged.update(author)

    name = _first_str(
        merged, "nickName", "nickname", "fullName", "name", "displayName"
    )
    avatar = _first_str(
        merged,
        "avatarLarger",
        "avatarMedium",
        "avatar",
        "profilePicUrlHD",
        "profilePicUrl",
    )
    bio = _first_str(merged, "signature", "biography", "bio", "description")
    username = _first_str(merged, "uniqueId", "username", "userName", "name") or clean
    followers = _first_int(merged, "fans", "followers", "followersCount", "followerCount")
    external_url = _first_str(merged, "bioLink", "externalUrl", "website", "url")

    if not (name or avatar or bio):
        return _empty_tiktok(username, "no_results")

    return {
        "found": True,
        "platform": "tiktok",
        "handle": username,
        "name": name,
        "avatar_url": avatar,
        "bio": bio,
        "profile_url": _tiktok_profile_url(username),
        "followers": followers,
        "external_url": external_url,
    }


async def fetch_instagram_profile_apify(handle: str) -> Dict[str, Any]:
    """Pull an Instagram profile via Apify's Instagram Profile Scraper.

    Fails softly: missing token, invalid username, timeout, HTTP error, or an
    empty dataset all return ``found: False`` with a ``reason`` so onboarding is
    never blocked.
    """
    clean = _clean_handle(handle)
    if not clean:
        return _empty_instagram(clean, "invalid_handle")
    if not _INSTAGRAM_USERNAME_RE.match(clean):
        return _empty_instagram(clean, "invalid_handle")

    token = (os.environ.get("APIFY_TOKEN") or "").strip()
    if not token:
        _LOG.info("instagram autofill skipped: APIFY_TOKEN not set")
        return _empty_instagram(clean, "missing_token")

    actor_id = _instagram_actor_id()
    url = (
        f"https://api.apify.com/v2/acts/{actor_id}/run-sync-get-dataset-items"
    )
    payload = {"usernames": [clean]}

    try:
        import httpx

        timeout = httpx.Timeout(_apify_timeout_seconds(), connect=15.0)
        async with httpx.AsyncClient(timeout=timeout) as client:
            resp = await client.post(url, params={"token": token}, json=payload)
    except httpx.TimeoutException:
        _LOG.info("instagram autofill timed out (%s)", clean)
        return _empty_instagram(clean, "timeout")
    except Exception as exc:  # noqa: BLE001 - best-effort, never block onboarding
        _LOG.info("instagram autofill request failed (%s): %s", clean, exc)
        return _empty_instagram(clean, "request_failed")

    if resp.status_code < 200 or resp.status_code >= 300:
        _LOG.info("instagram autofill http %s (%s)", resp.status_code, clean)
        return _empty_instagram(clean, f"http_{resp.status_code}")

    try:
        data = resp.json()
    except ValueError:
        return _empty_instagram(clean, "bad_json")

    item: Optional[Dict[str, Any]] = None
    if isinstance(data, list):
        for raw in data:
            if isinstance(raw, dict):
                item = raw
                break
    elif isinstance(data, dict):
        item = data
    if not item:
        return _empty_instagram(clean, "no_results")

    name = _first_str(item, "fullName", "name", "displayName", "full_name")
    avatar = _first_str(
        item, "profilePicUrlHD", "profilePicUrl", "profilePictureUrl", "avatar"
    )
    bio = _first_str(item, "biography", "bio", "signature", "description")
    username = _first_str(item, "username", "userName") or clean
    followers = _first_int(item, "followersCount", "followers", "followerCount")
    external_url = _first_str(item, "externalUrl", "website", "url")

    if not (name or avatar or bio):
        return _empty_instagram(username, "no_results")

    return {
        "found": True,
        "platform": "instagram",
        "handle": username,
        "name": name,
        "avatar_url": avatar,
        "bio": bio,
        "profile_url": _instagram_profile_url(username),
        "followers": followers,
        "external_url": external_url,
    }


async def fetch_creator_profile(platform: str, handle: str) -> Dict[str, Any]:
    """Best-effort public profile for an Instagram / TikTok handle."""
    plat = (platform or "").strip().lower()
    clean = _clean_handle(handle)
    if plat == "instagram":
        return await fetch_instagram_profile_apify(clean)
    if plat == "tiktok":
        return await fetch_tiktok_profile_apify(clean)
    return _empty(plat, clean)
