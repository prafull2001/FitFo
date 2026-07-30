"""Real creator videos for the workout rest-timer browse feed.

The creator-brain pipeline (sql/067 + sql/210) already scrapes each creator's
TikTok and stores one `content_items` row per video with the canonical
`https://www.tiktok.com/@handle/video/<id>` URL, caption, thumbnail, and
engagement counts. This module reads that table so the app's in-workout
TikTok-style feed can play the creators' actual posts instead of deep-linking
to profiles.

Read-only and deliberately forgiving: any failure (table missing, column
missing on an old deploy, Supabase down) returns an empty list and the app
falls back to its bundled cards.
"""

from __future__ import annotations

import logging
import re
from typing import Any, Dict, List

from app.services.supabase_db import get_supabase

_LOG = logging.getLogger(__name__)

_MAX_HANDLES = 6
_MAX_PER_HANDLE = 12
_VIDEO_URL = re.compile(r"tiktok\.com/@[^/]+/video/\d+", re.IGNORECASE)


def _normalize_handle(raw: str) -> str:
    return raw.strip().lstrip("@").lower()


def _clip(row: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "id": str(row.get("external_id") or row.get("id") or ""),
        "handle": _normalize_handle(str(row.get("author_handle") or "")),
        "url": row.get("url"),
        "caption": (str(row.get("caption") or "").strip() or None),
        "thumbnail_url": row.get("thumbnail_url"),
        "posted_at": row.get("posted_at"),
        "like_count": row.get("like_count"),
        "view_count": row.get("view_count"),
        "duration_seconds": row.get("duration_seconds"),
    }


def list_rest_browse_clips(
    handles: List[str], *, limit: int = 30
) -> List[Dict[str, Any]]:
    """Newest playable TikTok posts for the given creator handles, interleaved
    round-robin so one prolific creator doesn't monopolize the feed."""
    wanted = []
    for raw in handles:
        normalized = _normalize_handle(raw)
        if normalized and normalized not in wanted:
            wanted.append(normalized)
        if len(wanted) >= _MAX_HANDLES:
            break
    if not wanted:
        return []

    capped = max(1, min(int(limit), 60))

    # author_handle may be stored with or without the leading @ depending on
    # the scraper run — match both spellings.
    variants: List[str] = []
    for handle in wanted:
        variants.extend([handle, f"@{handle}"])

    try:
        rows = (
            get_supabase()
            .table("content_items")
            .select(
                "id, external_id, url, caption, thumbnail_url, posted_at, "
                "author_handle, like_count, view_count, duration_seconds"
            )
            .eq("platform", "tiktok")
            .in_("author_handle", variants)
            .not_.is_("url", "null")
            .order("posted_at", desc=True)
            .limit(capped * len(wanted))
            .execute()
            .data
            or []
        )
    except Exception:  # noqa: BLE001 — feed content is always best-effort
        _LOG.info("rest-clips query failed", exc_info=True)
        return []

    by_handle: Dict[str, List[Dict[str, Any]]] = {h: [] for h in wanted}
    for row in rows:
        clip = _clip(row)
        url = str(clip.get("url") or "")
        # Only canonical per-video pages are playable in the app's embed player.
        if not _VIDEO_URL.search(url):
            continue
        bucket = by_handle.get(clip["handle"])
        if bucket is None or len(bucket) >= _MAX_PER_HANDLE:
            continue
        if not clip["id"]:
            continue
        bucket.append(clip)

    # Round-robin interleave in the caller's handle order (Jacob → Nuno → …).
    out: List[Dict[str, Any]] = []
    index = 0
    while len(out) < capped:
        added = False
        for handle in wanted:
            bucket = by_handle.get(handle) or []
            if index < len(bucket):
                out.append(bucket[index])
                added = True
                if len(out) >= capped:
                    break
        if not added:
            break
        index += 1
    return out
