"""Turn the coach's last scraped TikTok into clickbait announcement drafts.

Produces two ``responseBody`` payloads (never auto-posted):

  * ``creator_page`` — Feed / creator-page announcement post
  * ``chat_announcement`` — coaching Room chat announcement message

Drafts land on ``coaching_creator_brain.data_scrape.announce_drafts`` with
``published: false`` so the coach can copy/paste into the UI themselves.
"""

from __future__ import annotations

import logging
import os
from datetime import datetime, timezone
from typing import Any, Dict, Optional

from app.services import apify_tiktok_profile, llm_json, transcribe_only
from app.services.creator_brain_data import (
    CreatorBrainDataError,
    _load_blob,
    _normalize_url,
    _persist_blob,
    list_scraped_urls,
    load_cursor,
)

_LOG = logging.getLogger(__name__)

_ANNOUNCE_SYSTEM = """\
You are a ruthless fitness-community copywriter. Turn ONE creator TikTok into
TWO clickbait announcement packages for their FitFo community.

Voice: loud, internet-native, gym-bro / sigma energy, short punches, FOMO.
Never invent medical claims. Stay grounded in the video's topic. Swearing ok.
Clickbait the fuck out of the hooks — curiosity gaps, "stop scrolling",
callouts, stakes — but the body must still deliver a real takeaway from the video.

Return ONLY JSON:
{
  "creator_page": {
    "component": "CreatorPageAnnouncement",
    "responseBody": {
      "kind": "announcement",
      "channel": "general",
      "title": string,
      "body": string,
      "cta": string,
      "hooks": [string, string, string],
      "media_urls": [string],
      "hashtags": [string]
    }
  },
  "chat_announcement": {
    "component": "ChatAnnouncement",
    "responseBody": {
      "room_type": "announcement",
      "content": string,
      "hooks": [string, string],
      "media_hint": string | null
    }
  }
}

Rules:
- creator_page.title: max ~70 chars, all-caps energy ok, must stop the scroll
- creator_page.body: 2-5 short paragraphs / line breaks, usable as a feed post
- creator_page.cta: one line (e.g. watch / drop a 🔥 / try this tomorrow)
- chat_announcement.content: one chat message, under 500 chars, punchy, can include emoji
- Put the TikTok URL in creator_page.responseBody.media_urls when provided
- Do NOT say you are an AI. Do NOT mention FitFo internals.
"""


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _last_scraped_row(*, coach_id: str, handle: str) -> Dict[str, Any]:
    rows = list_scraped_urls(handle=handle, coach_id=coach_id, limit=1)
    if rows:
        return rows[0]
    cursor = load_cursor(handle, coach_id=coach_id)
    url = _normalize_url(str(cursor.get("last_url") or ""))
    if not url:
        raise CreatorBrainDataError(
            "No scraped videos yet. Run Debug scrape 1 on the Data tab first."
        )
    return {
        "url": url,
        "video_id": cursor.get("last_video_id"),
        "handle": handle,
    }


def _handle_from_url(url: str) -> Optional[str]:
    if "/@" not in url:
        return None
    return url.split("/@", 1)[1].split("/", 1)[0].strip().lower() or None


async def _load_video_material(url: str, *, handle: str) -> Dict[str, Any]:
    """Caption + transcript for one TikTok URL."""
    caption = ""
    video_id: Optional[str] = None
    play_count = 0
    profile_handle = _handle_from_url(url) or handle
    try:
        items = await apify_tiktok_profile.fetch_profile_videos(
            profile_handle, results_per_page=30
        )
        target = _normalize_url(url)
        matched = None
        for item in items:
            item_url = _normalize_url(apify_tiktok_profile.pick_video_url(item) or "")
            if item_url == target:
                matched = item
                break
        # Newest video as fallback when the cursor URL aged out of the window.
        if matched is None and items:
            matched = items[0]
            url = _normalize_url(apify_tiktok_profile.pick_video_url(matched) or url) or url
        if matched:
            caption = apify_tiktok_profile.pick_caption(matched) or ""
            video_id = apify_tiktok_profile.pick_video_id(matched)
            for key in ("playCount", "play_count", "viewCount"):
                try:
                    play_count = int(matched.get(key) or 0)
                    break
                except (TypeError, ValueError):
                    continue
    except Exception as exc:  # noqa: BLE001
        _LOG.info("announce draft: profile fetch skipped for %s: %s", url, exc)

    transcript = ""
    try:
        tr = await transcribe_only.transcribe_tiktok_url(url)
        transcript = (tr.text or "").strip()[:4000]
    except Exception as exc:  # noqa: BLE001
        _LOG.info("announce draft: transcript failed for %s: %s", url, exc)

    return {
        "url": url,
        "video_id": video_id,
        "caption": caption,
        "transcript": transcript,
        "play_count": play_count,
    }


def _empty_bundle(source: Dict[str, Any]) -> Dict[str, Any]:
    url = source.get("url") or ""
    return {
        "creator_page": {
            "component": "CreatorPageAnnouncement",
            "responseBody": {
                "kind": "announcement",
                "channel": "general",
                "title": "THIS VIDEO WILL RUIN YOUR EXCUSES",
                "body": (
                    "Stop scrolling.\n\n"
                    "Your last post just cooked the community — and half of y'all "
                    "are still skipping the one thing that would actually change your body.\n\n"
                    "Watch it. Steal the cue. Do it tomorrow. No debate."
                ),
                "cta": "Drop a 🔥 if you're running it this week",
                "hooks": [
                    "You're about to get exposed",
                    "This is why your results are mid",
                    "Save this before it disappears",
                ],
                "media_urls": [url] if url else [],
                "hashtags": ["#FitFo", "#NoExcuses", "#TrainHard"],
            },
        },
        "chat_announcement": {
            "component": "ChatAnnouncement",
            "responseBody": {
                "room_type": "announcement",
                "content": (
                    "🚨 NEW DROP — stop asking for motivation and watch this. "
                    "If you're still guessing your training, this is the slap. "
                    f"{url}".strip()
                ),
                "hooks": ["Stop asking. Start watching.", "Community check: who watched?"],
                "media_hint": url or None,
            },
        },
    }


async def generate_announce_drafts(
    *,
    coach_id: str,
    handle: str,
) -> Dict[str, Any]:
    """LLM-generate two announcement drafts from the last scraped video."""
    cleaned = handle.lstrip("@").strip().lower()
    if not cleaned:
        raise CreatorBrainDataError("tiktok_handle_required")

    last = _last_scraped_row(coach_id=coach_id, handle=cleaned)
    url = _normalize_url(str(last.get("url") or ""))
    if not url:
        raise CreatorBrainDataError("last_video_url_missing")

    material = await _load_video_material(url, handle=cleaned)
    url = _normalize_url(str(material.get("url") or url)) or url
    if not material.get("video_id") and last.get("video_id"):
        material["video_id"] = last.get("video_id")

    if not (material.get("caption") or material.get("transcript")):
        # Still return a blunt clickbait shell tied to the URL so the coach
        # has something to edit — LLM has nothing to ground on.
        bundle = _empty_bundle(material)
    else:
        bundle = await llm_json.chat_json(
            _ANNOUNCE_SYSTEM,
            {
                "tiktok_url": url,
                "video_id": material.get("video_id"),
                "caption": (material.get("caption") or "")[:1500],
                "transcript": (material.get("transcript") or "")[:3500],
                "play_count": material.get("play_count") or 0,
                "creator_handle": cleaned,
            },
            label="creator_brain_announce",
            temperature=0.9,
            max_tokens=1600,
        )
        if not isinstance(bundle, dict) or not bundle.get("creator_page"):
            _LOG.warning("announce draft LLM empty; using fallback shell")
            bundle = _empty_bundle(material)
        else:
            # Ensure media URL is present even if the model forgot.
            page = bundle.get("creator_page") if isinstance(bundle.get("creator_page"), dict) else {}
            body = page.get("responseBody") if isinstance(page.get("responseBody"), dict) else {}
            media = body.get("media_urls") if isinstance(body.get("media_urls"), list) else []
            if url and url not in media:
                body["media_urls"] = [url, *[str(m) for m in media if m]]
                page["responseBody"] = body
                bundle["creator_page"] = page

    draft = {
        "published": False,
        "generated_at": _now_iso(),
        "source_video": {
            "url": url,
            "video_id": material.get("video_id") or last.get("video_id"),
            "handle": cleaned,
            "caption": (material.get("caption") or "")[:500],
            "transcript_excerpt": (material.get("transcript") or "")[:600],
            "play_count": material.get("play_count") or last.get("play_count") or 0,
            "scraped_at": last.get("scraped_at"),
        },
        "creator_page": bundle.get("creator_page"),
        "chat_announcement": bundle.get("chat_announcement"),
        "model": (os.environ.get("OPENAI_PARSE_MODEL") or llm_json.DEFAULT_MODEL),
    }

    blob = _load_blob(coach_id, handle=cleaned)
    blob["announce_drafts"] = draft
    _persist_blob(coach_id, blob, handle=cleaned)
    return draft


def get_announce_drafts(*, coach_id: str, handle: Optional[str] = None) -> Optional[Dict[str, Any]]:
    cleaned = (handle or "").lstrip("@").strip().lower() or None
    blob = _load_blob(coach_id, handle=cleaned)
    drafts = blob.get("announce_drafts")
    return drafts if isinstance(drafts, dict) else None
