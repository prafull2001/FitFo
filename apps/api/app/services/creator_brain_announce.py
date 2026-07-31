"""Turn scraped TikToks into clickbait announcement drafts (never auto-posted).

Produces two ``responseBody`` payloads per video:

  * ``creator_page`` — Feed / creator-page announcement post
  * ``chat_announcement`` — coaching Room chat announcement message

Up to ``MAX_ANNOUNCE_DRAFTS`` (3) drafts live on
``coaching_creator_brain.data_scrape.announce_drafts`` with ``published: false``.
The data scrape cron enqueues draft generation asynchronously (Celery, or a
daemon thread when the broker is unavailable).
"""

from __future__ import annotations

import asyncio
import logging
import os
import threading
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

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

MAX_ANNOUNCE_DRAFTS = 3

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


def _row_key(row: Dict[str, Any]) -> str:
    vid = str(row.get("video_id") or "").strip()
    if vid:
        return f"id:{vid}"
    url = _normalize_url(str(row.get("url") or ""))
    return f"url:{url}" if url else ""


def _draft_key(draft: Dict[str, Any]) -> str:
    source = draft.get("source_video") if isinstance(draft.get("source_video"), dict) else {}
    return _row_key(
        {
            "video_id": source.get("video_id"),
            "url": source.get("url"),
        }
    )


def _is_legacy_single_draft(raw: Any) -> bool:
    return isinstance(raw, dict) and (
        "creator_page" in raw or "chat_announcement" in raw
    ) and "items" not in raw


def normalize_announce_pack(raw: Any) -> Dict[str, Any]:
    """Normalize stored announce_drafts to ``{ items, updated_at, status, ... }``."""
    if _is_legacy_single_draft(raw):
        return {
            "items": [raw],
            "updated_at": raw.get("generated_at") or _now_iso(),
            "status": "idle",
            "status_note": None,
        }
    if not isinstance(raw, dict):
        return {
            "items": [],
            "updated_at": None,
            "status": "idle",
            "status_note": None,
        }
    items_raw = raw.get("items")
    items: List[Dict[str, Any]] = []
    if isinstance(items_raw, list):
        for item in items_raw:
            if isinstance(item, dict) and (
                item.get("creator_page") or item.get("chat_announcement")
            ):
                items.append(item)
    items = items[:MAX_ANNOUNCE_DRAFTS]
    status = str(raw.get("status") or "idle").strip() or "idle"
    if status not in ("idle", "queued", "running", "error"):
        status = "idle"
    return {
        "items": items,
        "updated_at": raw.get("updated_at"),
        "status": status,
        "status_note": raw.get("status_note"),
    }


def get_announce_draft_pack(
    *, coach_id: str, handle: Optional[str] = None
) -> Dict[str, Any]:
    cleaned = (handle or "").lstrip("@").strip().lower() or None
    blob = _load_blob(coach_id, handle=cleaned)
    return normalize_announce_pack(blob.get("announce_drafts"))


def get_announce_drafts(
    *, coach_id: str, handle: Optional[str] = None
) -> Optional[Dict[str, Any]]:
    """Return the announce pack (preferred) or ``None`` when empty/legacy-missing."""
    pack = get_announce_draft_pack(coach_id=coach_id, handle=handle)
    if not pack["items"] and pack.get("status") == "idle" and not pack.get("updated_at"):
        return None
    return pack


def _persist_pack(
    *,
    coach_id: str,
    handle: str,
    pack: Dict[str, Any],
) -> Dict[str, Any]:
    cleaned = handle.lstrip("@").strip().lower()
    normalized = normalize_announce_pack(pack)
    normalized["updated_at"] = _now_iso()
    blob = _load_blob(coach_id, handle=cleaned)
    blob["announce_drafts"] = normalized
    _persist_blob(coach_id, blob, handle=cleaned)
    return normalized


def _set_pack_status(
    *,
    coach_id: str,
    handle: str,
    status: str,
    status_note: Optional[str] = None,
) -> Dict[str, Any]:
    pack = get_announce_draft_pack(coach_id=coach_id, handle=handle)
    pack["status"] = status
    pack["status_note"] = status_note
    return _persist_pack(coach_id=coach_id, handle=handle, pack=pack)


def _merge_items(
    existing: List[Dict[str, Any]],
    incoming: List[Dict[str, Any]],
) -> List[Dict[str, Any]]:
    """Newest-first by generated_at; dedupe by video; cap at MAX_ANNOUNCE_DRAFTS."""
    by_key: Dict[str, Dict[str, Any]] = {}
    order: List[str] = []

    def _touch(draft: Dict[str, Any]) -> None:
        key = _draft_key(draft)
        if not key:
            return
        if key not in by_key:
            order.append(key)
        by_key[key] = draft

    # Incoming wins over existing for the same video.
    for draft in incoming:
        _touch(draft)
    for draft in existing:
        key = _draft_key(draft)
        if key and key not in by_key:
            order.append(key)
            by_key[key] = draft

    merged = [by_key[k] for k in order]

    def _sort_key(d: Dict[str, Any]) -> str:
        source = d.get("source_video") if isinstance(d.get("source_video"), dict) else {}
        return str(
            source.get("scraped_at") or d.get("generated_at") or ""
        )

    merged.sort(key=_sort_key, reverse=True)
    return merged[:MAX_ANNOUNCE_DRAFTS]


def _scraped_rows(*, coach_id: str, handle: str, limit: int) -> List[Dict[str, Any]]:
    rows = list_scraped_urls(handle=handle, coach_id=coach_id, limit=limit)
    if rows:
        return rows
    cursor = load_cursor(handle, coach_id=coach_id)
    url = _normalize_url(str(cursor.get("last_url") or ""))
    if not url:
        return []
    return [
        {
            "url": url,
            "video_id": cursor.get("last_video_id"),
            "handle": handle,
        }
    ]


def _last_scraped_row(*, coach_id: str, handle: str) -> Dict[str, Any]:
    rows = _scraped_rows(coach_id=coach_id, handle=handle, limit=1)
    if not rows:
        raise CreatorBrainDataError(
            "No scraped videos yet. Run Debug scrape 1 on the Data tab first."
        )
    return rows[0]


def announce_drafts_need_sync(*, coach_id: str, handle: str) -> bool:
    """True when any of the last N scraped videos is missing a draft."""
    cleaned = handle.lstrip("@").strip().lower()
    rows = _scraped_rows(coach_id=coach_id, handle=cleaned, limit=MAX_ANNOUNCE_DRAFTS)
    if not rows:
        return False
    pack = get_announce_draft_pack(coach_id=coach_id, handle=cleaned)
    if pack.get("status") in ("queued", "running"):
        return False
    existing = {_draft_key(d) for d in pack["items"] if _draft_key(d)}
    return any(_row_key(r) and _row_key(r) not in existing for r in rows)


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


async def _generate_one_draft(
    *,
    handle: str,
    row: Dict[str, Any],
) -> Dict[str, Any]:
    cleaned = handle.lstrip("@").strip().lower()
    url = _normalize_url(str(row.get("url") or ""))
    if not url:
        raise CreatorBrainDataError("last_video_url_missing")

    material = await _load_video_material(url, handle=cleaned)
    url = _normalize_url(str(material.get("url") or url)) or url
    if not material.get("video_id") and row.get("video_id"):
        material["video_id"] = row.get("video_id")

    if not (material.get("caption") or material.get("transcript")):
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
            page = bundle.get("creator_page") if isinstance(bundle.get("creator_page"), dict) else {}
            body = page.get("responseBody") if isinstance(page.get("responseBody"), dict) else {}
            media = body.get("media_urls") if isinstance(body.get("media_urls"), list) else []
            if url and url not in media:
                body["media_urls"] = [url, *[str(m) for m in media if m]]
                page["responseBody"] = body
                bundle["creator_page"] = page

    return {
        "published": False,
        "generated_at": _now_iso(),
        "source_video": {
            "url": url,
            "video_id": material.get("video_id") or row.get("video_id"),
            "handle": cleaned,
            "caption": (material.get("caption") or "")[:500],
            "transcript_excerpt": (material.get("transcript") or "")[:600],
            "play_count": material.get("play_count") or row.get("play_count") or 0,
            "scraped_at": row.get("scraped_at"),
        },
        "creator_page": bundle.get("creator_page"),
        "chat_announcement": bundle.get("chat_announcement"),
        "model": (os.environ.get("OPENAI_PARSE_MODEL") or llm_json.DEFAULT_MODEL),
    }


async def sync_announce_drafts_from_recent(
    *,
    coach_id: str,
    handle: str,
    limit: int = MAX_ANNOUNCE_DRAFTS,
    force_latest: bool = False,
) -> Dict[str, Any]:
    """Fill missing drafts for the last ``limit`` scraped videos (max 3)."""
    cleaned = handle.lstrip("@").strip().lower()
    if not cleaned:
        raise CreatorBrainDataError("tiktok_handle_required")

    cap = max(1, min(MAX_ANNOUNCE_DRAFTS, int(limit or MAX_ANNOUNCE_DRAFTS)))
    rows = _scraped_rows(coach_id=coach_id, handle=cleaned, limit=cap)
    if not rows:
        raise CreatorBrainDataError(
            "No scraped videos yet. Run Debug scrape 1 on the Data tab first."
        )

    pack = get_announce_draft_pack(coach_id=coach_id, handle=cleaned)
    existing_keys = {_draft_key(d) for d in pack["items"] if _draft_key(d)}
    to_build: List[Dict[str, Any]] = []
    for row in rows:
        key = _row_key(row)
        if not key:
            continue
        if force_latest and row is rows[0]:
            to_build.append(row)
            continue
        if key not in existing_keys:
            to_build.append(row)

    _set_pack_status(
        coach_id=coach_id,
        handle=cleaned,
        status="running",
        status_note=f"drafting {len(to_build)} of last {cap}",
    )

    new_drafts: List[Dict[str, Any]] = []
    try:
        for row in to_build:
            try:
                new_drafts.append(await _generate_one_draft(handle=cleaned, row=row))
            except Exception as exc:  # noqa: BLE001
                _LOG.warning(
                    "announce draft failed for coach=%s url=%s: %s",
                    coach_id,
                    row.get("url"),
                    exc,
                )
        pack = get_announce_draft_pack(coach_id=coach_id, handle=cleaned)
        pack["items"] = _merge_items(pack["items"], new_drafts)
        pack["status"] = "idle"
        pack["status_note"] = (
            f"synced {len(new_drafts)} draft(s)" if new_drafts else "already up to date"
        )
        return _persist_pack(coach_id=coach_id, handle=cleaned, pack=pack)
    except Exception as exc:  # noqa: BLE001
        _set_pack_status(
            coach_id=coach_id,
            handle=cleaned,
            status="error",
            status_note=str(exc)[:240],
        )
        raise


async def generate_announce_drafts(
    *,
    coach_id: str,
    handle: str,
) -> Dict[str, Any]:
    """Force-regenerate a draft for the latest scraped video; return that draft."""
    pack = await sync_announce_drafts_from_recent(
        coach_id=coach_id,
        handle=handle,
        limit=MAX_ANNOUNCE_DRAFTS,
        force_latest=True,
    )
    items = pack.get("items") if isinstance(pack.get("items"), list) else []
    if not items:
        raise CreatorBrainDataError("announce_draft_empty")
    return items[0]


def enqueue_announce_drafts_async(
    *,
    coach_id: str,
    handle: str,
    limit: int = MAX_ANNOUNCE_DRAFTS,
    force_latest: bool = False,
    only_if_needed: bool = True,
) -> Dict[str, Any]:
    """Queue draft sync off the scrape path. Never blocks on LLM/Whisper."""
    cleaned = handle.lstrip("@").strip().lower()
    if not cleaned or not coach_id:
        return {"queued": False, "reason": "missing_handle_or_coach"}

    if only_if_needed and not force_latest and not announce_drafts_need_sync(
        coach_id=coach_id, handle=cleaned
    ):
        pack = get_announce_draft_pack(coach_id=coach_id, handle=cleaned)
        return {"queued": False, "reason": "already_synced", "pack": pack}

    pack = _set_pack_status(
        coach_id=coach_id,
        handle=cleaned,
        status="queued",
        status_note="waiting for worker",
    )

    broker = (os.environ.get("CELERY_BROKER_URL") or "").strip()
    if broker:
        try:
            from app.tasks import run_creator_brain_announce_drafts

            run_creator_brain_announce_drafts.apply_async(
                args=[coach_id, cleaned, limit, force_latest],
                retry=False,
            )
            return {"queued": True, "via": "celery", "pack": pack}
        except Exception as exc:  # noqa: BLE001
            _LOG.warning(
                "announce drafts celery enqueue failed coach=%s: %s — falling back to thread",
                coach_id,
                exc,
            )

    def _run() -> None:
        try:
            asyncio.run(
                sync_announce_drafts_from_recent(
                    coach_id=coach_id,
                    handle=cleaned,
                    limit=limit,
                    force_latest=force_latest,
                )
            )
        except Exception:  # noqa: BLE001
            _LOG.exception(
                "announce drafts background thread failed coach=%s", coach_id
            )

    threading.Thread(
        target=_run,
        name=f"announce-drafts-{coach_id[:8]}",
        daemon=True,
    ).start()
    return {"queued": True, "via": "thread", "pack": pack}


def maybe_enqueue_after_scrape(
    *,
    coach_id: str,
    handle: str,
    scraped: int = 0,
) -> Optional[Dict[str, Any]]:
    """Hook for data cron / manual scrape — fire-and-forget announce sync."""
    cleaned = (handle or "").lstrip("@").strip().lower()
    if not coach_id or not cleaned:
        return None
    if int(scraped or 0) <= 0 and not announce_drafts_need_sync(
        coach_id=coach_id, handle=cleaned
    ):
        return None
    try:
        return enqueue_announce_drafts_async(
            coach_id=coach_id,
            handle=cleaned,
            limit=MAX_ANNOUNCE_DRAFTS,
            force_latest=False,
            only_if_needed=True,
        )
    except Exception as exc:  # noqa: BLE001
        _LOG.warning(
            "announce enqueue after scrape failed coach=%s: %s", coach_id, exc
        )
        return {"queued": False, "error": str(exc)[:200]}
