from __future__ import annotations

"""
Audience-comment ingestion for Creator Brain.

Comments are kept structurally separate from creator-authored content, because
mixing them is a correctness bug, not just untidy: a top comment saying "you
should do 20 sets a week" is a stranger's opinion, and a brain that treats it as
the creator's philosophy will put words in their mouth.

Separation is enforced in three places:

  * their own table, ``creator_audience_comments``
  * ``content_sources.source_type = 'tiktok_comment'`` when embedded
  * ``match_creator_brain_chunks`` defaults to ``['tiktok_video']``, so a
    section query has to opt in explicitly to see comment chunks

The one exception is a comment written by the creator themselves (a reply from
their own handle). That IS first-party voice — often their bluntest, most
characteristic phrasing — so it is flagged ``is_creator_reply`` and indexed as
creator-authored.
"""

import logging
import time
from datetime import datetime, timezone
from typing import Any, Optional

from app.services import (
    apify_tiktok_comments,
    corpus_db,
    creator_brain_jobs_db as jobs_db,
    embeddings,
)
from app.services.supabase_db import get_supabase

_log = logging.getLogger(__name__)

PLATFORM = "tiktok"
SOURCE_TYPE_COMMENT = "tiktok_comment"
SOURCE_TYPE_VIDEO = "tiktok_video"

# How many videos' comment sections to pull per job, newest first.
DEFAULT_VIDEO_LIMIT = 40
DEFAULT_COMMENTS_PER_POST = 30
# Comments are short; batch many into one embedded chunk to keep vector count
# sane while staying inside the embedding model's context.
COMMENTS_PER_CHUNK = 12
MIN_COMMENT_CHARS = 12


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _normalize_handle(value: Optional[str]) -> str:
    return (value or "").strip().lstrip("@").lower()


def _top_videos_for_comments(
    creator_id: str, *, limit: int
) -> list[dict[str, Any]]:
    """Most-viewed recent videos — where the audience actually talks."""
    supa = get_supabase()
    rows = (
        supa.table("content_items")
        .select("id, external_id, url, view_count, posted_at")
        .eq("creator_id", creator_id)
        .eq("platform", PLATFORM)
        .not_.is_("url", "null")
        .order("view_count", desc=True)
        .limit(limit)
        .execute()
        .data
        or []
    )
    return rows


def _store_comment(
    *,
    creator_id: str,
    video_external_id: Optional[str],
    content_item_id: Optional[str],
    raw: dict[str, Any],
    creator_handle: str,
) -> tuple[Optional[dict[str, Any]], bool]:
    """Upsert one comment. Returns (row, created)."""
    normalized = apify_tiktok_comments.normalize_comment(raw)
    external_comment_id = normalized.get("id")
    text = (normalized.get("text") or "").strip()
    if not external_comment_id or len(text) < MIN_COMMENT_CHARS:
        return None, False

    author = _normalize_handle(normalized.get("author_handle"))
    payload: dict[str, Any] = {
        "creator_id": creator_id,
        "platform": PLATFORM,
        "external_comment_id": str(external_comment_id),
        "video_external_id": video_external_id,
        "content_item_id": content_item_id,
        "comment_text": text[:4000],
        "author_handle": normalized.get("author_handle"),
        "like_count": normalized.get("like_count"),
        "reply_count": normalized.get("reply_count"),
        "is_creator_reply": bool(author and creator_handle and author == creator_handle),
        "raw_metadata": raw,
    }

    supa = get_supabase()
    existing = (
        supa.table("creator_audience_comments")
        .select("id")
        .eq("creator_id", creator_id)
        .eq("platform", PLATFORM)
        .eq("external_comment_id", str(external_comment_id))
        .limit(1)
        .execute()
        .data
        or []
    )
    if existing:
        # Refresh engagement counts; identity fields never change.
        supa.table("creator_audience_comments").update(
            {
                "like_count": payload["like_count"],
                "reply_count": payload["reply_count"],
            }
        ).eq("id", existing[0]["id"]).execute()
        return existing[0], False

    try:
        inserted = (
            supa.table("creator_audience_comments").insert(payload).execute().data or []
        )
    except Exception as exc:  # noqa: BLE001
        text_lower = str(exc).lower()
        if "23505" in text_lower or "duplicate key" in text_lower:
            return None, False
        raise
    return (inserted[0] if inserted else None), True


async def _index_comment_batch(
    *,
    creator_id: str,
    video_external_id: str,
    video_url: str,
    content_item_id: Optional[str],
    comments: list[str],
    is_creator_voice: bool,
) -> int:
    """Embed a group of comments as one corpus chunk set.

    Creator replies land under ``tiktok_video`` (first-party voice); everyone
    else lands under ``tiktok_comment`` so philosophy retrieval can't see them.
    """
    if not comments:
        return 0

    lane = SOURCE_TYPE_VIDEO if is_creator_voice else SOURCE_TYPE_COMMENT
    suffix = "creator_replies" if is_creator_voice else "comments"
    # Distinct platform_video_id per lane so the video's own transcript row and
    # its comment rows never collide on the corpus unique key.
    source = corpus_db.upsert_content_source(
        creator_id=creator_id,
        platform=PLATFORM,
        platform_video_id=f"{video_external_id}:{suffix}",
        original_url=video_url,
        source_type=lane,
        content_item_id=content_item_id,
    )
    source_id = str(source["id"])

    # Replace rather than append so re-running a comment import is idempotent.
    if corpus_db.list_chunks_for_source(source_id):
        corpus_db.delete_chunks_for_source(source_id)

    groups = [
        comments[i : i + COMMENTS_PER_CHUNK]
        for i in range(0, len(comments), COMMENTS_PER_CHUNK)
    ]
    rows = [
        {
            "chunk_index": index,
            "chunk_text": "\n".join(f"- {c}" for c in group)[:4000],
            "chunk_type": "mindset" if is_creator_voice else "other",
            "approval_status": "approved",
        }
        for index, group in enumerate(groups)
    ]
    if not rows:
        return 0

    inserted = corpus_db.insert_chunks(source_id, rows)
    vectors = await embeddings.embed_texts([r["chunk_text"] for r in rows])
    for chunk_row, vector in zip(inserted, vectors):
        corpus_db.upsert_embedding(
            chunk_id=str(chunk_row["id"]),
            embedding=vector.vector,
            model=vector.model,
        )
    corpus_db.update_content_source(source_id, processed_status="embedded")
    return len(rows)


async def run_comment_import(
    job_id: str,
    *,
    creator_handle: str,
    video_limit: int = DEFAULT_VIDEO_LIMIT,
    comments_per_post: int = DEFAULT_COMMENTS_PER_POST,
) -> str:
    """Scrape and index comments for a creator's top videos."""
    job = jobs_db.get_job(job_id)
    if not job:
        raise RuntimeError(f"job {job_id} not found")
    if str(job.get("status")) in jobs_db.TERMINAL_JOB_STATUSES:
        return str(job["status"])

    creator_id = str(job["creator_id"])
    handle = _normalize_handle(creator_handle)

    jobs_db.update_job(
        job_id,
        status="scraping",
        current_stage="scraping",
        started_at=_now_iso(),
        progress_percent=5,
    )

    videos = _top_videos_for_comments(creator_id, limit=video_limit)
    if not videos:
        jobs_db.finish_job(job_id, processed=0, failed=0)
        return "completed"

    by_url = {
        str(v["url"]): v for v in videos if str(v.get("url") or "").startswith("http")
    }
    jobs_db.update_job(job_id, videos_discovered=len(by_url), progress_percent=15)

    started = time.monotonic()
    try:
        raw_comments = await apify_tiktok_comments.fetch_comments(
            list(by_url.keys()), comments_per_post=comments_per_post
        )
    except Exception as exc:  # noqa: BLE001
        jobs_db.fail_job(job_id, f"comment_scrape_failed: {exc}")
        _log.warning(
            "creator_brain job_id=%s creator_id=%s stage=comment_scrape status=failed error=%s",
            job_id,
            creator_id,
            exc,
        )
        return "failed"

    _log.info(
        "creator_brain job_id=%s creator_id=%s stage=comment_scrape status=completed "
        "videos=%s comments=%s duration=%.2f",
        job_id,
        creator_id,
        len(by_url),
        len(raw_comments),
        time.monotonic() - started,
    )

    # Bucket comments back to their video. The actor echoes the post url it
    # scraped; fall back to the single-video case when it doesn't.
    buckets: dict[str, list[dict[str, Any]]] = {}
    for raw in raw_comments:
        post_url = ""
        for key in ("postUrl", "videoUrl", "submittedVideoUrl", "url"):
            value = raw.get(key)
            if isinstance(value, str) and value.startswith("http"):
                post_url = value
                break
        if post_url not in by_url and len(by_url) == 1:
            post_url = next(iter(by_url))
        if post_url in by_url:
            buckets.setdefault(post_url, []).append(raw)

    jobs_db.update_job(
        job_id, status="indexing", current_stage="indexing", progress_percent=45
    )

    stored = 0
    chunks = 0
    failed = 0

    for post_url, items in buckets.items():
        video = by_url[post_url]
        video_external_id = str(video.get("external_id") or "")
        content_item_id = str(video.get("id")) if video.get("id") else None
        audience_texts: list[str] = []
        creator_texts: list[str] = []

        for raw in items:
            try:
                row, created = _store_comment(
                    creator_id=creator_id,
                    video_external_id=video_external_id,
                    content_item_id=content_item_id,
                    raw=raw,
                    creator_handle=handle,
                )
            except Exception as exc:  # noqa: BLE001
                failed += 1
                _log.warning("comment store failed (creator=%s): %s", creator_id, exc)
                continue
            if created:
                stored += 1
            normalized = apify_tiktok_comments.normalize_comment(raw)
            text = (normalized.get("text") or "").strip()
            if len(text) < MIN_COMMENT_CHARS:
                continue
            author = _normalize_handle(normalized.get("author_handle"))
            if author and handle and author == handle:
                creator_texts.append(text)
            else:
                audience_texts.append(text)

        for texts, is_creator in ((audience_texts, False), (creator_texts, True)):
            if not texts:
                continue
            try:
                chunks += await _index_comment_batch(
                    creator_id=creator_id,
                    video_external_id=video_external_id,
                    video_url=post_url,
                    content_item_id=content_item_id,
                    comments=texts,
                    is_creator_voice=is_creator,
                )
            except Exception as exc:  # noqa: BLE001 — one video can't fail the job
                failed += 1
                _log.warning(
                    "creator_brain job_id=%s creator_id=%s external_video_id=%s "
                    "stage=comment_index status=failed error=%s",
                    job_id,
                    creator_id,
                    video_external_id,
                    exc,
                )

    jobs_db.merge_job_stats(
        job_id,
        {
            "comments_stored": stored,
            "comment_chunks": chunks,
            "videos_with_comments": len(buckets),
        },
    )
    jobs_db.update_job(job_id, videos_processed=len(buckets), videos_failed=failed)
    status = jobs_db.finish_job(job_id, processed=len(buckets), failed=failed)
    _log.info(
        "creator_brain job_id=%s creator_id=%s stage=comments status=%s stored=%s chunks=%s",
        job_id,
        creator_id,
        status,
        stored,
        chunks,
    )
    return status
