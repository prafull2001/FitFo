from __future__ import annotations

"""
Creator Brain ingestion: durable, resumable, creator-scoped.

Runs entirely inside a Celery worker so an import survives the browser closing,
the HTTP request ending, and API redeploys. The web request only creates a
`creator_import_jobs` row and returns.

    scrape  → upsert videos (dedupe)  → transcribe  → corpus (chunk + embed)

Three properties this module is built around:

1. **Nothing expensive runs twice.** Every stage checks the per-video status
   column before doing work, so a Celery retry resumes at the failure instead
   of restarting the video. `videos_needing_stage` only ever returns rows that
   are pending or failed.

2. **The database is the dedupe authority.** `content_items` has
   `unique (creator_id, platform, external_id)`; the scrape-side "have I seen
   this id" check is only an optimization to avoid pointless work.

3. **One bad video never fails the import.** Per-video errors are recorded on
   the row and counted on the job; the loop keeps going.

Reuses, unmodified: apify_tiktok_profile (scrape), transcribe_only
(transcription), chunking + embeddings + content_chunks/content_embeddings
(corpus). See sql/210_creator_brain_ingestion.sql.
"""

import asyncio
import logging
import os
import time
from datetime import datetime, timezone
from typing import Any, Optional

from app.services import (
    apify_tiktok_profile,
    chunking,
    corpus_db,
    creator_brain_jobs_db as jobs_db,
    creator_brain_topics,
    embeddings,
    transcribe_only,
)

_log = logging.getLogger(__name__)

PLATFORM = "tiktok"
SOURCE_TYPE_VIDEO = "tiktok_video"

# ── tunables (env-overridable; defaults chosen for a first real backfill) ──


def _int_env(name: str, default: int) -> int:
    try:
        return max(1, int((os.environ.get(name) or "").strip() or default))
    except (TypeError, ValueError):
        return default


def _backfill_limit() -> int:
    """Videos requested from Apify on a creator's FIRST import."""
    return _int_env("CREATOR_BRAIN_BACKFILL_LIMIT", 300)


def _incremental_limit() -> int:
    """Videos requested on later imports — just the recent window."""
    return _int_env("CREATOR_BRAIN_INCREMENTAL_LIMIT", 60)


def _known_streak_stop() -> int:
    """Stop paginating after this many consecutive already-known videos.

    Deliberately not 1: TikTok pins videos to the top of a profile and Apify
    ordering is not strictly chronological, so the first few results are very
    often already known even when new videos exist further down.
    """
    return _int_env("CREATOR_BRAIN_KNOWN_STREAK_STOP", 20)


def _transcribe_concurrency() -> int:
    return _int_env("CREATOR_BRAIN_TRANSCRIBE_CONCURRENCY", 3)


def _transcribe_batch() -> int:
    return _int_env("CREATOR_BRAIN_TRANSCRIBE_BATCH", 200)


def _corpus_batch() -> int:
    return _int_env("CREATOR_BRAIN_CORPUS_BATCH", 200)


def _transcribe_timeout_sec() -> float:
    try:
        return float((os.environ.get("CREATOR_BRAIN_TRANSCRIBE_TIMEOUT") or "").strip() or 180.0)
    except (TypeError, ValueError):
        return 180.0


class CreatorBrainIngestError(RuntimeError):
    pass


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _log_stage(
    *,
    job_id: str,
    creator_id: str,
    stage: str,
    status: str,
    external_video_id: Optional[str] = None,
    attempt: int = 1,
    duration: Optional[float] = None,
    error: Optional[str] = None,
) -> None:
    """Structured one-line log — the shape the spec asks to be able to grep."""
    _log.info(
        "creator_brain job_id=%s creator_id=%s external_video_id=%s stage=%s "
        "attempt=%s status=%s duration=%.3f error=%s",
        job_id,
        creator_id,
        external_video_id or "-",
        stage,
        attempt,
        status,
        duration if duration is not None else 0.0,
        (str(error)[:200] if error else "-"),
    )


# ── stage 1: scrape + dedupe ─────────────────────────────────────────────


def _extract_posted_at(item: dict[str, Any]) -> Optional[str]:
    raw = item.get("createTimeISO") or item.get("createTime") or item.get("createdAt")
    if isinstance(raw, str) and raw.strip():
        text = raw.strip()
        if text.isdigit():
            try:
                return datetime.fromtimestamp(int(text), tz=timezone.utc).isoformat()
            except (ValueError, OSError):
                return None
        return text
    if isinstance(raw, (int, float)) and raw > 0:
        try:
            return datetime.fromtimestamp(int(raw), tz=timezone.utc).isoformat()
        except (ValueError, OSError):
            return None
    return None


def _first_int(item: dict[str, Any], *keys: str) -> Optional[int]:
    for key in keys:
        value = item.get(key)
        if isinstance(value, bool):
            continue
        if isinstance(value, (int, float)):
            return int(value)
        if isinstance(value, str) and value.strip().isdigit():
            return int(value.strip())
    return None


def _duration_seconds(item: dict[str, Any]) -> Optional[float]:
    meta = item.get("videoMeta")
    if isinstance(meta, dict):
        value = meta.get("duration")
        if isinstance(value, (int, float)) and value > 0:
            return float(value)
    return None


def _map_video_fields(item: dict[str, Any]) -> dict[str, Any]:
    """Raw Apify item → content_items metadata columns."""
    url = apify_tiktok_profile.pick_video_url(item)
    canonical = jobs_db.normalize_video_url(url or "") or None
    return {
        "url": url,
        "canonical_url": canonical,
        "media_hash": jobs_db.media_hash_from_scrape_item(item),
        "caption": apify_tiktok_profile.pick_caption(item),
        "posted_at": _extract_posted_at(item),
        "author_handle": apify_tiktok_profile.pick_owner_handle(item),
        "duration_seconds": _duration_seconds(item),
        "view_count": _first_int(item, "playCount", "viewCount"),
        "like_count": _first_int(item, "diggCount", "likeCount"),
        "comment_count": _first_int(item, "commentCount"),
        "share_count": _first_int(item, "shareCount"),
        "raw_json": item,
    }


async def scrape_videos(
    *,
    job_id: str,
    creator_id: str,
    handle: str,
    initial: bool,
) -> dict[str, int]:
    """Scrape the profile and upsert every returned video.

    Known videos get their cheap metadata refreshed (views/likes/caption/
    last_seen_at) and are counted as skipped — they are never re-transcribed.
    """
    started = time.monotonic()
    jobs_db.update_job(
        job_id,
        status="scraping",
        current_stage="scraping",
        started_at=_now_iso(),
        progress_percent=5,
    )

    limit = _backfill_limit() if initial else _incremental_limit()
    try:
        items = await apify_tiktok_profile.fetch_profile_videos(
            handle, results_per_page=limit
        )
    except Exception as exc:  # noqa: BLE001
        _log_stage(
            job_id=job_id,
            creator_id=creator_id,
            stage="scrape",
            status="failed",
            duration=time.monotonic() - started,
            error=exc,
        )
        raise CreatorBrainIngestError(f"scrape_failed: {exc}") from exc

    discovered = len(items)
    jobs_db.update_job(job_id, videos_discovered=discovered, progress_percent=10)

    # One batched lookup instead of a query per video.
    candidate_ids = [
        vid
        for vid in (apify_tiktok_profile.pick_video_id(item) for item in items)
        if vid
    ]
    known = jobs_db.known_external_ids(creator_id, candidate_ids, platform=PLATFORM)

    created = 0
    skipped = 0
    known_streak = 0
    stop_threshold = _known_streak_stop()

    for item in items:
        external_id = apify_tiktok_profile.pick_video_id(item)
        if not external_id:
            continue

        # Early-stop: a long unbroken run of known ids means we've paged back
        # into already-imported history. The DB constraint still guards
        # correctness — this only saves work. We finish handling the current
        # video (so its metadata still gets refreshed) and stop after it.
        if external_id in known:
            known_streak += 1
        else:
            known_streak = 0
        stop_after_this = known_streak >= stop_threshold

        fields = _map_video_fields(item)
        try:
            _row, is_new = jobs_db.upsert_video(
                creator_id=creator_id,
                platform=PLATFORM,
                external_id=external_id,
                fields=fields,
                job_id=job_id,
            )
        except Exception as exc:  # noqa: BLE001 — one bad row can't stop the scrape
            _log_stage(
                job_id=job_id,
                creator_id=creator_id,
                stage="upsert",
                status="failed",
                external_video_id=external_id,
                error=exc,
            )
            continue
        if is_new:
            created += 1
        else:
            skipped += 1
            _log.info(
                "creator_brain job_id=%s creator_id=%s stage=dedupe status=skipped "
                "reason=duplicate external_video_id=%s",
                job_id,
                creator_id,
                external_id,
            )

        if stop_after_this:
            _log.info(
                "creator_brain job_id=%s creator_id=%s stage=scrape status=early_stop "
                "after %s consecutive known videos",
                job_id,
                creator_id,
                known_streak,
            )
            break

    jobs_db.update_job(
        job_id,
        videos_discovered=discovered,
        videos_skipped=skipped,
        progress_percent=20,
    )
    jobs_db.merge_job_stats(
        job_id,
        {
            "duplicates": skipped,
            "new_videos": created,
            "discovered": discovered,
        },
    )
    _log_stage(
        job_id=job_id,
        creator_id=creator_id,
        stage="scrape",
        status="completed",
        duration=time.monotonic() - started,
    )
    _log.info(
        "creator_brain job_id=%s creator_id=%s stage=scrape discovered=%s new=%s "
        "duplicates=%s",
        job_id,
        creator_id,
        discovered,
        created,
        skipped,
    )
    return {
        "discovered": discovered,
        "created": created,
        "skipped": skipped,
        "duplicates": skipped,
    }


# ── stage 2: transcribe ──────────────────────────────────────────────────


async def transcribe_pending(
    *, job_id: str, creator_id: str
) -> dict[str, int]:
    """Transcribe every video that hasn't been transcribed yet.

    Videos already at transcript_status='completed' are invisible to this
    query, which is what makes a job retry cheap.
    """
    pending = jobs_db.videos_needing_stage(
        creator_id, stage="transcript", limit=_transcribe_batch()
    )
    if not pending:
        return {"transcribed": 0, "failed": 0}

    jobs_db.update_job(
        job_id,
        status="transcribing",
        current_stage="transcribing",
        progress_percent=30,
    )

    sem = asyncio.Semaphore(_transcribe_concurrency())
    counters = {"transcribed": 0, "failed": 0}
    lock = asyncio.Lock()
    timeout = _transcribe_timeout_sec()

    async def _one(item: dict[str, Any]) -> None:
        item_id = str(item["id"])
        external_id = str(item.get("external_id") or "")
        url = str(item.get("url") or "").strip()
        if not url:
            jobs_db.set_video_stage(
                item_id,
                transcript_status="unavailable",
                transcript_error="no_video_url",
            )
            return

        async with sem:
            started = time.monotonic()
            jobs_db.set_video_stage(item_id, transcript_status="running")
            try:
                result = await asyncio.wait_for(
                    transcribe_only.transcribe_tiktok_url(url), timeout=timeout
                )
            except asyncio.TimeoutError:
                jobs_db.set_video_stage(
                    item_id,
                    transcript_status="failed",
                    transcript_error=f"timeout_after_{int(timeout)}s",
                )
                async with lock:
                    counters["failed"] += 1
                _log_stage(
                    job_id=job_id,
                    creator_id=creator_id,
                    stage="transcribe",
                    status="failed",
                    external_video_id=external_id,
                    duration=time.monotonic() - started,
                    error="timeout",
                )
                return
            except Exception as exc:  # noqa: BLE001 — never kill the batch
                jobs_db.set_video_stage(
                    item_id,
                    transcript_status="failed",
                    transcript_error=str(exc)[:500],
                )
                async with lock:
                    counters["failed"] += 1
                _log_stage(
                    job_id=job_id,
                    creator_id=creator_id,
                    stage="transcribe",
                    status="failed",
                    external_video_id=external_id,
                    duration=time.monotonic() - started,
                    error=exc,
                )
                return

            text = (result.text or "").strip()
            if not text:
                # A silent/music-only video is a permanent outcome, not a
                # failure to retry forever.
                jobs_db.set_video_stage(
                    item_id,
                    transcript_status="unavailable",
                    transcript_error="empty_transcript",
                )
                return

            # FULL transcript into the corpus — no 4000-char clip.
            source = corpus_db.upsert_content_source(
                creator_id=creator_id,
                platform=PLATFORM,
                platform_video_id=external_id,
                original_url=url,
                caption=item.get("caption"),
                source_type=SOURCE_TYPE_VIDEO,
                published_at=item.get("posted_at"),
                author_handle=item.get("author_handle"),
                content_item_id=item_id,
            )
            corpus_db.update_content_source(
                str(source["id"]),
                transcript=text,
                transcript_model=result.model,
                transcript_language=result.language,
                processed_status="transcribed",
            )
            jobs_db.set_video_stage(
                item_id,
                transcript_status="completed",
                corpus_source_id=str(source["id"]),
            )
            async with lock:
                counters["transcribed"] += 1
            _log_stage(
                job_id=job_id,
                creator_id=creator_id,
                stage="transcribe",
                status="completed",
                external_video_id=external_id,
                duration=time.monotonic() - started,
            )

    await asyncio.gather(*[_one(item) for item in pending])

    jobs_db.update_job(
        job_id,
        videos_processed=counters["transcribed"],
        videos_failed=counters["failed"],
        progress_percent=55,
    )
    return counters


# ── stage 3: corpus (chunk + embed) ──────────────────────────────────────


async def index_pending(*, job_id: str, creator_id: str) -> dict[str, int]:
    """Chunk + embed every transcribed video that isn't in the corpus yet."""
    pending = jobs_db.videos_needing_stage(
        creator_id, stage="corpus", limit=_corpus_batch()
    )
    if not pending:
        return {"indexed": 0, "chunks": 0, "failed": 0}

    jobs_db.update_job(
        job_id, status="indexing", current_stage="indexing", progress_percent=60
    )

    indexed = 0
    total_chunks = 0
    failed = 0

    for item in pending:
        item_id = str(item["id"])
        external_id = str(item.get("external_id") or "")
        source_id = item.get("corpus_source_id")
        started = time.monotonic()
        if not source_id:
            jobs_db.set_video_stage(
                item_id, corpus_status="failed", corpus_error="no_corpus_source"
            )
            failed += 1
            continue

        jobs_db.set_video_stage(item_id, corpus_status="running")
        try:
            source = corpus_db.get_content_source(str(source_id))
            transcript = str(source.get("transcript") or "")
            caption = str(source.get("caption") or "")
            if not transcript.strip() and not caption.strip():
                jobs_db.set_video_stage(item_id, corpus_status="skipped")
                continue

            # Re-running is safe: drop this source's existing chunks first so we
            # never double-insert on a retry (chunks cascade to embeddings).
            existing = corpus_db.list_chunks_for_source(str(source_id))
            if existing:
                corpus_db.delete_chunks_for_source(str(source_id))

            candidates = await chunking.chunk_transcript(transcript, caption=caption)
            rows = [
                {
                    "chunk_index": index,
                    "chunk_text": cand.text,
                    "chunk_type": cand.chunk_type,
                    # Coach-owned brains have no admin review queue; these are
                    # the coach's own words. The retrieval RPC only excludes
                    # explicitly rejected chunks.
                    "approval_status": "approved",
                }
                for index, cand in enumerate(candidates)
            ]
            # Subject topics + engagement so retrieval can filter and rank.
            # Same call the single-video debug path makes, so both produce
            # identical rows.
            if rows:
                topics = await creator_brain_topics.classify_chunks(rows)
                engagement = item.get("view_count") or item.get("like_count")
                for index, row in enumerate(rows):
                    row["topic"] = topics[index] if index < len(topics) else None
                    row["posted_at"] = item.get("posted_at")
                    row["engagement"] = int(engagement) if engagement else None
                    row["is_creator_authored"] = True
            if not rows:
                jobs_db.set_video_stage(item_id, corpus_status="skipped")
                corpus_db.update_content_source(str(source_id), processed_status="chunked")
                continue

            inserted = corpus_db.insert_chunks(str(source_id), rows)
            vectors = await embeddings.embed_texts([r["chunk_text"] for r in rows])
            for chunk_row, vector in zip(inserted, vectors):
                corpus_db.upsert_embedding(
                    chunk_id=str(chunk_row["id"]),
                    embedding=vector.vector,
                    model=vector.model,
                )

            corpus_db.update_content_source(str(source_id), processed_status="embedded")
            jobs_db.set_video_stage(item_id, corpus_status="completed")
            jobs_db.touch_embedded_at(item_id)
            indexed += 1
            total_chunks += len(rows)
            _log_stage(
                job_id=job_id,
                creator_id=creator_id,
                stage="corpus",
                status="completed",
                external_video_id=external_id,
                duration=time.monotonic() - started,
            )
        except Exception as exc:  # noqa: BLE001 — one video can't fail the import
            jobs_db.set_video_stage(
                item_id, corpus_status="failed", corpus_error=str(exc)[:500]
            )
            failed += 1
            _log_stage(
                job_id=job_id,
                creator_id=creator_id,
                stage="corpus",
                status="failed",
                external_video_id=external_id,
                duration=time.monotonic() - started,
                error=exc,
            )

    jobs_db.merge_job_stats(
        job_id, {"chunks_indexed": total_chunks, "videos_indexed": indexed}
    )
    jobs_db.update_job(job_id, progress_percent=80)
    return {"indexed": indexed, "chunks": total_chunks, "failed": failed}


# ── orchestration ────────────────────────────────────────────────────────


async def run_video_import(job_id: str, *, handle: str, coach_id: Optional[str] = None) -> str:
    """Full import for one job. Safe to re-run: every stage is idempotent."""
    job = jobs_db.get_job(job_id)
    if not job:
        raise CreatorBrainIngestError(f"job {job_id} not found")
    if str(job.get("status")) in jobs_db.TERMINAL_JOB_STATUSES:
        _log.info("creator_brain job_id=%s already terminal; nothing to do", job_id)
        return str(job["status"])

    creator_id = str(job["creator_id"])
    # A creator with no imported videos yet gets the deep backfill.
    counts = jobs_db.video_counts(creator_id, platform=PLATFORM)
    initial = counts["total"] == 0

    try:
        scrape = await scrape_videos(
            job_id=job_id, creator_id=creator_id, handle=handle, initial=initial
        )
        transcribe = await transcribe_pending(job_id=job_id, creator_id=creator_id)
        index = await index_pending(job_id=job_id, creator_id=creator_id)
    except CreatorBrainIngestError as exc:
        jobs_db.fail_job(job_id, str(exc))
        raise

    processed = index["indexed"]
    failed = transcribe["failed"] + index["failed"]

    jobs_db.merge_job_stats(
        job_id,
        {
            "discovered": scrape["discovered"],
            "new_videos": scrape["created"],
            "already_imported": scrape["skipped"],
            "transcribed": transcribe["transcribed"],
            "indexed": index["indexed"],
            "chunks": index["chunks"],
        },
    )
    jobs_db.update_job(
        job_id,
        status="generating_brain",
        current_stage="generating_brain",
        videos_processed=processed,
        videos_failed=failed,
        progress_percent=85,
    )

    # Distill from the corpus. Failures here shouldn't discard the ingestion
    # work that already landed, and the two distillations are independent —
    # a broken tone pass must not cost us the section rules.
    brain_error: Optional[str] = None
    try:
        from app.services import coaching_creator_brain

        await coaching_creator_brain.generate_from_corpus(
            creator_id=creator_id, coach_id=coach_id, handle=handle
        )
    except Exception as exc:  # noqa: BLE001
        brain_error = str(exc)[:500]
        _log_stage(
            job_id=job_id,
            creator_id=creator_id,
            stage="generate_brain",
            status="failed",
            error=exc,
        )

    try:
        from app.services import creator_brain_profile

        await creator_brain_profile.build_profile(
            creator_id=creator_id, coach_id=coach_id, handle=handle
        )
    except Exception as exc:  # noqa: BLE001
        _log_stage(
            job_id=job_id,
            creator_id=creator_id,
            stage="build_profile",
            status="failed",
            error=exc,
        )

    status = jobs_db.finish_job(
        job_id, processed=processed, failed=failed, error_message=brain_error
    )
    _log.info(
        "creator_brain job_id=%s creator_id=%s stage=done status=%s processed=%s failed=%s",
        job_id,
        creator_id,
        status,
        processed,
        failed,
    )
    return status
