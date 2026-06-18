from __future__ import annotations

"""
Apify TikTok post resolver for the creator-corpus (RAG) pipeline.

Uses the same clockworks/tiktok-scraper actor as profile discovery, but with
`postURLs` for a single video. TikWM is no longer used for corpus transcribe.
"""

import os
from typing import Any, Optional

import httpx

from app.services.apify_http_errors import user_message_for_apify_http

APIFY_ACTOR_ID = "clockworks~tiktok-scraper"
APIFY_RUN_SYNC_URL = (
    f"https://api.apify.com/v2/acts/{APIFY_ACTOR_ID}/run-sync-get-dataset-items"
)


class ApifyTiktokError(RuntimeError):
    pass


def _apify_token() -> str:
    token = (os.environ.get("APIFY_TOKEN") or "").strip()
    if not token:
        raise ApifyTiktokError("APIFY_TOKEN is not set")
    return token


def _should_download_videos() -> bool:
    raw = (os.environ.get("APIFY_TIKTOK_SHOULD_DOWNLOAD_VIDEOS") or "1").strip().lower()
    return raw not in ("0", "false", "no", "off")


async def fetch_post(source_url: str) -> dict[str, Any]:
    """Resolve one TikTok post URL via Apify and return the first dataset item."""
    cleaned = (source_url or "").strip()
    if not cleaned:
        raise ApifyTiktokError("Empty TikTok URL")

    payload: dict[str, Any] = {
        "postURLs": [cleaned],
        "shouldDownloadVideos": _should_download_videos(),
        "shouldDownloadCovers": False,
        "shouldDownloadSlideshowImages": False,
        "shouldDownloadAvatars": False,
        "shouldDownloadMusicCovers": False,
        "downloadSubtitlesOptions": "NEVER_DOWNLOAD_SUBTITLES",
        "scrapeRelatedVideos": False,
        "proxyCountryCode": "None",
    }

    timeout = httpx.Timeout(180.0, connect=15.0)
    params = {"token": _apify_token()}

    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            resp = await client.post(APIFY_RUN_SYNC_URL, params=params, json=payload)
    except httpx.TimeoutException as exc:
        raise ApifyTiktokError("Apify request timed out") from exc
    except httpx.RequestError as exc:
        raise ApifyTiktokError(str(exc)) from exc

    if resp.status_code < 200 or resp.status_code >= 300:
        raw = resp.text[:400] if resp.text else ""
        raise ApifyTiktokError(user_message_for_apify_http(resp.status_code, raw))

    try:
        data = resp.json()
    except ValueError as exc:
        raise ApifyTiktokError("Apify returned non-JSON body") from exc

    if not isinstance(data, list) or not data:
        raise ApifyTiktokError("Apify returned no TikTok post data")

    first = data[0]
    if not isinstance(first, dict):
        raise ApifyTiktokError("Apify returned an unexpected item shape")
    return first


def _first_http_url(*candidates: Any) -> Optional[str]:
    for value in candidates:
        if isinstance(value, str):
            stripped = value.strip()
            if stripped.startswith("http"):
                return stripped
        if isinstance(value, list):
            for entry in value:
                found = _first_http_url(entry)
                if found:
                    return found
        if isinstance(value, dict):
            for key in ("url", "play", "download", "downloadLink", "tiktokLink"):
                found = _first_http_url(value.get(key))
                if found:
                    return found
    return None


def pick_download_url(item: dict[str, Any]) -> str:
    """Best-effort extraction of a downloadable video URL from an Apify item."""
    media_urls = item.get("mediaUrls")
    if isinstance(media_urls, list):
        for entry in media_urls:
            if isinstance(entry, str) and entry.startswith("http"):
                return entry
            if isinstance(entry, dict):
                found = _first_http_url(
                    entry.get("url"),
                    entry.get("downloadUrl"),
                    entry.get("videoUrl"),
                )
                if found:
                    return found

    video_meta = item.get("videoMeta")
    if isinstance(video_meta, dict):
        found = _first_http_url(
            video_meta.get("downloadAddr"),
            video_meta.get("originalDownloadAddr"),
            video_meta.get("playAddr"),
            video_meta.get("play"),
            video_meta.get("download"),
            video_meta.get("videoUrl"),
        )
        if found:
            return found

    found = _first_http_url(
        item.get("videoUrl"),
        item.get("video_url"),
        item.get("videoDownloadUrl"),
        item.get("downloadedVideoUrl"),
        item.get("downloadUrl"),
    )
    if found:
        return found

    if item.get("isSlideshow"):
        raise ApifyTiktokError(
            "This TikTok post is a slideshow, not a video — skip or use the slideshow pipeline."
        )

    raise ApifyTiktokError("Apify returned no downloadable video URL for this TikTok post")
