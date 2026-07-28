from __future__ import annotations

import os
from typing import Any, Optional

import httpx

from app.services.apify_http_errors import user_message_for_apify_http

# Purpose-built profile actor is faster/cheaper than the general tiktok-scraper
# for "list N recent posts" (Creator Brain, corpus discover, etc.).
_DEFAULT_ACTOR_ID = "clockworks~tiktok-profile-scraper"


class ApifyTiktokProfileError(RuntimeError):
    pass


def _apify_token() -> str:
    token = (os.environ.get("APIFY_TOKEN") or "").strip()
    if not token:
        raise ApifyTiktokProfileError("APIFY_TOKEN is not set")
    return token


def _actor_id() -> str:
    return (
        os.environ.get("APIFY_TIKTOK_PROFILE_ACTOR_ID") or _DEFAULT_ACTOR_ID
    ).strip() or _DEFAULT_ACTOR_ID


def _run_sync_url() -> str:
    return f"https://api.apify.com/v2/acts/{_actor_id()}/run-sync-get-dataset-items"


def _memory_mb() -> int:
    try:
        return max(256, min(4096, int(os.environ.get("APIFY_TIKTOK_PROFILE_MEMORY_MB") or 1024)))
    except ValueError:
        return 1024


def _default_timeout_sec(results_per_page: int) -> float:
    """Smaller fetches should fail fast instead of sitting on a 4-minute sync."""
    try:
        override = os.environ.get("APIFY_TIKTOK_PROFILE_TIMEOUT_SEC")
        if override:
            return max(30.0, float(override))
    except ValueError:
        pass
    if results_per_page <= 12:
        return 90.0
    if results_per_page <= 40:
        return 150.0
    return 240.0


async def fetch_profile_videos(
    handle: str,
    *,
    results_per_page: int = 100,
    timeout_sec: Optional[float] = None,
) -> list[dict[str, Any]]:
    """
    Call Apify's TikTok profile scraper synchronously and return video items
    for one creator handle.

    Downloads and other paid add-ons stay off. ``maxItems`` matches the page
    size so Apify can stop as soon as we have enough posts.
    """
    token = _apify_token()
    cleaned = handle.lstrip("@").strip()
    if not cleaned:
        raise ApifyTiktokProfileError("Empty TikTok handle")

    limit = max(1, int(results_per_page))
    effective_timeout = float(timeout_sec) if timeout_sec is not None else _default_timeout_sec(limit)

    payload: dict[str, Any] = {
        "profiles": [cleaned],
        "resultsPerPage": limit,
        "excludePinnedPosts": False,
        "shouldDownloadVideos": False,
        "shouldDownloadCovers": False,
        "shouldDownloadSlideshowImages": False,
        "shouldDownloadAvatars": False,
        "shouldDownloadSubtitles": False,
        "shouldDownloadMusicCovers": False,
    }

    # General scraper input keys (ignored harmlessly by the profile actor).
    payload.update(
        {
            "profileScrapeSections": ["videos"],
            "profileSorting": "latest",
            "downloadSubtitlesOptions": "NEVER_DOWNLOAD_SUBTITLES",
            "scrapeRelatedVideos": False,
            "proxyCountryCode": "None",
        }
    )

    timeout = httpx.Timeout(effective_timeout, connect=15.0)
    # maxItems / timeout / memory are Apify platform knobs that cut cold-run wait.
    params = {
        "token": token,
        "maxItems": str(limit),
        "timeout": str(max(30, int(effective_timeout))),
        "memory": str(_memory_mb()),
    }

    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            resp = await client.post(
                _run_sync_url(), params=params, json=payload
            )
    except httpx.TimeoutException as exc:
        raise ApifyTiktokProfileError("Apify request timed out") from exc
    except httpx.RequestError as exc:
        raise ApifyTiktokProfileError(str(exc)) from exc

    if resp.status_code < 200 or resp.status_code >= 300:
        raw = resp.text[:400] if resp.text else ""
        raise ApifyTiktokProfileError(user_message_for_apify_http(resp.status_code, raw))

    try:
        data = resp.json()
    except ValueError as exc:
        raise ApifyTiktokProfileError("Apify returned non-JSON body") from exc

    if not isinstance(data, list):
        raise ApifyTiktokProfileError("Apify returned an unexpected payload shape")

    items: list[dict[str, Any]] = []
    for item in data:
        if isinstance(item, dict):
            items.append(item)
    return items[:limit]


def pick_video_url(item: dict[str, Any]) -> Optional[str]:
    """
    The actor returns a canonical TikTok page URL on each item. We pass that
    through to TikWM (which is how the existing pipeline already resolves
    individual TikTok URLs into a downloadable CDN .mp4).

    We deliberately don't use the actor's own `mediaUrls` field even when
    present — those are short-lived and would require us to enable the paid
    video-download add-on. Letting TikWM do the resolve keeps Apify cost flat
    and reuses the existing TikWM error handling.
    """
    for key in ("webVideoUrl", "videoUrl", "url"):
        value = item.get(key)
        if isinstance(value, str) and value.startswith("http"):
            return value
    return None


def pick_video_id(item: dict[str, Any]) -> Optional[str]:
    """Stable platform-side id; used for idempotency keys in content_sources."""
    for key in ("id", "videoId", "video_id", "awemeId"):
        value = item.get(key)
        if isinstance(value, (str, int)):
            text = str(value).strip()
            if text:
                return text
    return None


def pick_caption(item: dict[str, Any]) -> Optional[str]:
    """The actor uses `text` for captions; defensive to alt names too."""
    for key in ("text", "description", "caption", "title"):
        value = item.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip()
    return None


def pick_owner_handle(item: dict[str, Any]) -> Optional[str]:
    author = item.get("authorMeta")
    if isinstance(author, dict):
        for key in ("name", "uniqueId", "handle", "nickname"):
            value = author.get(key)
            if isinstance(value, str) and value.strip():
                return value.strip()
    for key in ("authorName", "uniqueId"):
        value = item.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip()
    return None
