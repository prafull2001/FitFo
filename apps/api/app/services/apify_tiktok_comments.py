from __future__ import annotations

"""
TikTok comment scraping via Apify's ``clockworks/tiktok-comments-scraper``.

Mirrors the style of ``apify_tiktok_profile.py`` (single run-sync call, explicit
input, surface RuntimeErrors). Used by the per-coach FitFo enrichment to pull a
small sample of comments (demand signal) for one creator's recent videos. Kept
deliberately small/cheap: a handful of post URLs, ~20 comments each, no replies.
"""

import os
from typing import Any, Optional

import httpx

from app.services.apify_http_errors import user_message_for_apify_http

APIFY_ACTOR_ID = "clockworks~tiktok-comments-scraper"
APIFY_RUN_SYNC_URL = (
    f"https://api.apify.com/v2/acts/{APIFY_ACTOR_ID}/run-sync-get-dataset-items"
)


class ApifyTiktokCommentsError(RuntimeError):
    pass


def _apify_token() -> str:
    token = (os.environ.get("APIFY_TOKEN") or "").strip()
    if not token:
        raise ApifyTiktokCommentsError("APIFY_TOKEN is not set")
    return token


async def fetch_comments(
    post_urls: list[str],
    *,
    comments_per_post: int = 20,
    timeout_sec: float = 180.0,
) -> list[dict[str, Any]]:
    """
    Scrape up to ``comments_per_post`` top-level comments for each TikTok post URL
    in one synchronous Apify run. Returns the raw comment items (one per comment).
    Replies are disabled to keep cost and latency down.
    """
    token = _apify_token()
    urls = [u for u in (post_urls or []) if isinstance(u, str) and u.startswith("http")]
    if not urls:
        return []

    payload: dict[str, Any] = {
        "postURLs": urls,
        "commentsPerPost": int(comments_per_post),
        "maxRepliesPerComment": 0,
        "resultsPerPage": int(comments_per_post),
    }

    timeout = httpx.Timeout(timeout_sec, connect=15.0)
    params = {"token": token}

    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            resp = await client.post(APIFY_RUN_SYNC_URL, params=params, json=payload)
    except httpx.TimeoutException as exc:
        raise ApifyTiktokCommentsError("Apify request timed out") from exc
    except httpx.RequestError as exc:
        raise ApifyTiktokCommentsError(str(exc)) from exc

    if resp.status_code < 200 or resp.status_code >= 300:
        raw = resp.text[:400] if resp.text else ""
        raise ApifyTiktokCommentsError(
            user_message_for_apify_http(resp.status_code, raw)
        )

    try:
        data = resp.json()
    except ValueError as exc:
        raise ApifyTiktokCommentsError("Apify returned non-JSON body") from exc

    if not isinstance(data, list):
        raise ApifyTiktokCommentsError("Apify returned an unexpected payload shape")

    return [item for item in data if isinstance(item, dict)]


# ─── field pickers ──────────────────────────────────────────────────────────


def pick_text(item: dict[str, Any]) -> Optional[str]:
    for key in ("text", "comment", "content"):
        value = item.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip()
    return None


def pick_like_count(item: dict[str, Any]) -> Optional[int]:
    for key in ("diggCount", "likesCount", "likeCount"):
        value = item.get(key)
        if isinstance(value, bool):
            continue
        if isinstance(value, (int, float)):
            return int(value)
        if isinstance(value, str) and value.strip().isdigit():
            return int(value.strip())
    return None


def pick_reply_count(item: dict[str, Any]) -> Optional[int]:
    for key in ("repliesCount", "replyCommentTotal", "replyCount"):
        value = item.get(key)
        if isinstance(value, bool):
            continue
        if isinstance(value, (int, float)):
            return int(value)
        if isinstance(value, str) and value.strip().isdigit():
            return int(value.strip())
    return None


def pick_comment_id(item: dict[str, Any]) -> Optional[str]:
    for key in ("cid", "id", "commentId"):
        value = item.get(key)
        if isinstance(value, (str, int)):
            text = str(value).strip()
            if text:
                return text
    return None


def pick_author_handle(item: dict[str, Any]) -> Optional[str]:
    user = item.get("user")
    if isinstance(user, dict):
        for key in ("uniqueId", "nickname", "name"):
            value = user.get(key)
            if isinstance(value, str) and value.strip():
                return value.strip()
    for key in ("uniqueId", "uniqueIdAuthor", "username"):
        value = item.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip()
    return None


def normalize_comment(item: dict[str, Any]) -> dict[str, Any]:
    """Flatten a raw Apify comment into the shape the enrichment LLM consumes."""
    return {
        "id": pick_comment_id(item),
        "text": pick_text(item) or "",
        "like_count": pick_like_count(item) or 0,
        "reply_count": pick_reply_count(item) or 0,
        "author_handle": pick_author_handle(item),
    }
