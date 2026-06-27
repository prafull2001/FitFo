from __future__ import annotations

import os
from typing import Any, Optional

import httpx

from app.services.apify_http_errors import user_message_for_apify_http

APIFY_ACTOR_ID = "apify~instagram-scraper"
APIFY_RUN_SYNC_URL = (
    f"https://api.apify.com/v2/acts/{APIFY_ACTOR_ID}/run-sync-get-dataset-items"
)


class ApifyInstagramProfileError(RuntimeError):
    pass


def _apify_token() -> str:
    token = (os.environ.get("APIFY_TOKEN") or "").strip()
    if not token:
        raise ApifyInstagramProfileError("APIFY_TOKEN is not set")
    return token


def _profile_url(handle: str) -> str:
    cleaned = handle.lstrip("@").strip()
    if not cleaned:
        raise ApifyInstagramProfileError("Empty Instagram handle")
    return f"https://www.instagram.com/{cleaned}/"


async def fetch_profile_posts(
    handle: str,
    *,
    results_limit: int = 30,
    timeout_sec: float = 240.0,
) -> list[dict[str, Any]]:
    """Return recent Instagram posts/reels for one profile handle."""
    token = _apify_token()
    profile = _profile_url(handle)
    payload: dict[str, Any] = {
        "directUrls": [profile],
        "resultsType": "posts",
        "resultsLimit": int(results_limit),
    }

    timeout = httpx.Timeout(timeout_sec, connect=15.0)
    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            resp = await client.post(
                APIFY_RUN_SYNC_URL, params={"token": token}, json=payload
            )
    except httpx.TimeoutException as exc:
        raise ApifyInstagramProfileError("Apify request timed out") from exc
    except httpx.RequestError as exc:
        raise ApifyInstagramProfileError(str(exc)) from exc

    if resp.status_code < 200 or resp.status_code >= 300:
        raw = resp.text[:400] if resp.text else ""
        raise ApifyInstagramProfileError(
            user_message_for_apify_http(resp.status_code, raw)
        )

    try:
        data = resp.json()
    except ValueError as exc:
        raise ApifyInstagramProfileError("Apify returned non-JSON body") from exc

    if not isinstance(data, list):
        raise ApifyInstagramProfileError("Apify returned an unexpected payload shape")

    return [item for item in data if isinstance(item, dict)]


def _first_str(item: dict[str, Any], *keys: str) -> Optional[str]:
    for key in keys:
        value = item.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip()
    return None


def is_video_post(item: dict[str, Any]) -> bool:
    post_type = str(item.get("type") or item.get("productType") or "").lower()
    if post_type in {"video", "reel", "clips"}:
        return True
    if item.get("videoUrl") or item.get("video_url"):
        return True
    return False


def pick_post_id(item: dict[str, Any]) -> Optional[str]:
    for key in ("shortCode", "shortcode", "id", "code"):
        value = item.get(key)
        if isinstance(value, (str, int)):
            text = str(value).strip()
            if text:
                return text
    return None


def pick_post_url(item: dict[str, Any]) -> Optional[str]:
    direct = _first_str(item, "url", "webUrl", "inputUrl")
    if direct and direct.startswith("http"):
        return direct
    short_code = pick_post_id(item)
    if short_code:
        return f"https://www.instagram.com/reel/{short_code}/"
    return None


def pick_caption(item: dict[str, Any]) -> Optional[str]:
    return _first_str(item, "caption", "text", "description", "accessibilityCaption")


def pick_thumbnail(item: dict[str, Any]) -> Optional[str]:
    return _first_str(item, "displayUrl", "thumbnailUrl", "imageUrl", "thumbnail")


def pick_posted_at(item: dict[str, Any]) -> Optional[str]:
    return _first_str(item, "timestamp", "takenAtTimestamp", "taken_at", "createdAt")
