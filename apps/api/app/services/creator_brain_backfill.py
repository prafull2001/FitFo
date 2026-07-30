from __future__ import annotations

"""
Daily backfill: 100 new videos per creator per day, with a checkpoint that
cannot skip work.

The dangerous failure mode this module is designed around: if the cursor is
advanced before a batch finishes and video 60 of 100 fails, videos 60–100 are
never seen again. So the order is strictly:

    load checkpoint
      → fetch a page
      → process each video, marking each success/failure individually
      → ONLY IF the batch completed, save the new checkpoint

A batch that fails outright leaves the checkpoint untouched, so tomorrow's run
re-reads the same window. Re-reading is free because every video is deduped by
``(creator_id, platform, external_id)`` and every stage skips completed work —
the checkpoint is an optimization, never the correctness mechanism.

Failed videos get exponential-backoff retries via ``content_items.next_retry_at``
and are picked up by later runs independently of the cursor.
"""

import asyncio
import logging
import os
import time
from datetime import date, datetime, timezone
from typing import Any, Dict, List, Optional

from app.services import (
    apify_tiktok_profile,
    creator_brain_ingest,
    creator_brain_jobs_db as jobs_db,
    pipeline_db,
)
from app.services.supabase_db import get_supabase

_log = logging.getLogger(__name__)

PLATFORM_TIKTOK = "tiktok"


def _int_env(name: str, default: int) -> int:
    try:
        return max(1, int((os.environ.get(name) or "").strip() or default))
    except (TypeError, ValueError):
        return default


def daily_video_cap() -> int:
    """Max NEW videos processed per creator per day."""
    return _int_env("CREATOR_BRAIN_DAILY_VIDEO_CAP", 100)


def _page_size() -> int:
    """Videos requested from the scraper per page.

    Larger than the daily cap because a page mixes known and new videos; we need
    headroom to actually find `cap` unseen ones.
    """
    return _int_env("CREATOR_BRAIN_PAGE_SIZE", 200)


def _empty_runs_to_finish() -> int:
    """Consecutive empty runs before declaring the backfill complete.

    More than one because a single empty page can mean a scraper hiccup rather
    than the true end of a catalogue.
    """
    return _int_env("CREATOR_BRAIN_EMPTY_RUNS_TO_FINISH", 2)


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


# ── checkpoint ───────────────────────────────────────────────────────────


def load_checkpoint(creator_id: str, *, platform: str = PLATFORM_TIKTOK) -> Dict[str, Any]:
    """Where the last successful batch left off."""
    source = pipeline_db.get_source_by_platform(creator_id, platform)
    if not source:
        return {
            "source_id": None,
            "last_cursor": None,
            "last_processed_video_id": None,
            "last_processed_posted_at": None,
            "backfill_complete": False,
            "quota_remaining": daily_video_cap(),
            "empty_run_streak": 0,
        }

    cap = daily_video_cap()
    quota_date = source.get("daily_quota_date")
    used = int(source.get("daily_quota_used") or 0)
    today = date.today().isoformat()
    # Quota resets on date rollover rather than via a separate cron, so a missed
    # day can't hand out double quota.
    if str(quota_date or "") != today:
        used = 0

    return {
        "source_id": str(source["id"]),
        "last_cursor": source.get("last_cursor"),
        "last_processed_video_id": source.get("last_processed_video_id"),
        "last_processed_posted_at": source.get("last_processed_posted_at"),
        "backfill_complete": bool(source.get("backfill_complete")),
        "quota_used_today": used,
        "quota_remaining": max(0, cap - used),
        "empty_run_streak": int(source.get("empty_run_streak") or 0),
    }


def save_checkpoint(
    source_id: str,
    *,
    cursor: Optional[str] = None,
    last_video_id: Optional[str] = None,
    last_posted_at: Optional[str] = None,
    quota_consumed: int = 0,
    backfill_complete: Optional[bool] = None,
    empty_run_streak: Optional[int] = None,
) -> None:
    """Advance the checkpoint. Only called after a batch completes."""
    supa = get_supabase()
    today = date.today().isoformat()
    rows = (
        supa.table("creator_sources")
        .select("daily_quota_used, daily_quota_date")
        .eq("id", source_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    prior = rows[0] if rows else {}
    used = int(prior.get("daily_quota_used") or 0)
    if str(prior.get("daily_quota_date") or "") != today:
        used = 0

    patch: Dict[str, Any] = {
        "daily_quota_used": used + max(0, quota_consumed),
        "daily_quota_date": today,
        "last_batch_finished_at": _now_iso(),
        "last_successful_sync_at": _now_iso(),
    }
    if cursor is not None:
        patch["last_cursor"] = cursor
    if last_video_id is not None:
        patch["last_processed_video_id"] = last_video_id
    if last_posted_at is not None:
        patch["last_processed_posted_at"] = last_posted_at
    if backfill_complete is not None:
        patch["backfill_complete"] = bool(backfill_complete)
        patch["initial_backfill_completed"] = bool(backfill_complete)
    if empty_run_streak is not None:
        patch["empty_run_streak"] = int(empty_run_streak)

    supa.table("creator_sources").update(patch).eq("id", source_id).execute()


def _ensure_source(creator_id: str, handle: str, *, platform: str) -> Dict[str, Any]:
    """The creator_sources row that owns this creator's checkpoint."""
    existing = pipeline_db.get_source_by_platform(creator_id, platform)
    if existing:
        return existing
    supa = get_supabase()
    inserted = (
        supa.table("creator_sources")
        .insert(
            {
                "creator_id": creator_id,
                "platform": platform,
                "source_type": "profile",
                "source_value": handle.lstrip("@"),
            }
        )
        .execute()
        .data
        or []
    )
    if not inserted:
        raise RuntimeError("could not create creator_sources row")
    return inserted[0]


# ── batch ────────────────────────────────────────────────────────────────


def _posted_at_of(item: Dict[str, Any]) -> Optional[str]:
    return creator_brain_ingest._extract_posted_at(item)


def due_retries(
    creator_id: str, *, platform: str = PLATFORM_TIKTOK, limit: int = 25
) -> List[Dict[str, Any]]:
    """Previously-failed videos whose backoff has elapsed."""
    supa = get_supabase()
    rows = (
        supa.table("content_items")
        .select("*")
        .eq("creator_id", creator_id)
        .eq("platform", platform)
        .in_("transcript_status", ["failed", "pending"])
        .not_.is_("next_retry_at", "null")
        .lt("next_retry_at", _now_iso())
        .limit(limit)
        .execute()
        .data
        or []
    )
    return rows


async def run_daily_batch(
    *,
    creator_id: str,
    handle: str,
    job_id: Optional[str] = None,
    coach_id: Optional[str] = None,
    platform: str = PLATFORM_TIKTOK,
) -> Dict[str, Any]:
    """One day's batch for one creator.

    Returns a summary. Never raises for per-video problems; raises only when the
    batch itself could not run, in which case the checkpoint is left untouched.
    """
    started = time.monotonic()
    source = _ensure_source(creator_id, handle, platform=platform)
    source_id = str(source["id"])
    checkpoint = load_checkpoint(creator_id, platform=platform)

    quota = checkpoint["quota_remaining"]
    if quota <= 0:
        _log.info(
            "creator_brain backfill creator=%s status=quota_exhausted used=%s cap=%s",
            creator_id,
            checkpoint.get("quota_used_today"),
            daily_video_cap(),
        )
        return {
            "status": "quota_exhausted",
            "processed": 0,
            "skipped": 0,
            "failed": 0,
            "quota_remaining": 0,
        }

    get_supabase().table("creator_sources").update(
        {"last_batch_started_at": _now_iso()}
    ).eq("id", source_id).execute()

    # ── fetch a page ─────────────────────────────────────────────────────
    try:
        items = await apify_tiktok_profile.fetch_profile_videos(
            handle, results_per_page=_page_size()
        )
    except Exception as exc:  # noqa: BLE001
        # Checkpoint untouched — tomorrow re-reads the same window.
        _log.warning(
            "creator_brain backfill creator=%s stage=scrape status=failed error=%s",
            creator_id,
            exc,
        )
        raise

    candidate_ids = [
        vid for vid in (apify_tiktok_profile.pick_video_id(i) for i in items) if vid
    ]
    known = jobs_db.known_external_ids(creator_id, candidate_ids, platform=platform)

    # Newest-first: ingest recent content before digging into history.
    # Progress is tracked by the oldest video successfully claimed in the batch
    # (`last_processed_*`) plus dedupe of known external IDs — so the next run
    # continues older without redoing successes.
    unseen = [
        item
        for item in items
        if (apify_tiktok_profile.pick_video_id(item) or "") not in known
    ]
    unseen.sort(key=lambda i: _posted_at_of(i) or "", reverse=True)

    batch = unseen[:quota]
    skipped = len(items) - len(unseen)

    if not batch:
        # Nothing new. Bump the empty-run streak; declare completion only after
        # a couple of consecutive empties.
        streak = int(checkpoint["empty_run_streak"]) + 1
        complete = streak >= _empty_runs_to_finish()
        save_checkpoint(
            source_id,
            empty_run_streak=streak,
            backfill_complete=complete or None,
            quota_consumed=0,
        )
        _log.info(
            "creator_brain backfill creator=%s status=no_new_videos streak=%s complete=%s",
            creator_id,
            streak,
            complete,
        )
        return {
            "status": "no_new_videos",
            "processed": 0,
            "skipped": skipped,
            "failed": 0,
            "backfill_complete": complete,
            "quota_remaining": quota,
        }

    # ── insert the batch ─────────────────────────────────────────────────
    inserted_ids: List[str] = []
    for item in batch:
        external_id = apify_tiktok_profile.pick_video_id(item)
        if not external_id:
            continue
        try:
            row, _created = jobs_db.upsert_video(
                creator_id=creator_id,
                platform=platform,
                external_id=external_id,
                fields={
                    **creator_brain_ingest._map_video_fields(item),
                    "scraped_at": _now_iso(),
                },
                source_id=source_id,
                job_id=job_id,
            )
            inserted_ids.append(str(row["id"]))
        except Exception as exc:  # noqa: BLE001 — one row can't stop the batch
            _log.warning(
                "creator_brain backfill creator=%s external_video_id=%s stage=upsert "
                "status=failed error=%s",
                creator_id,
                external_id,
                exc,
            )

    # ── process: transcribe then index ───────────────────────────────────
    # Reuses the batch path's stage functions verbatim, so the single-video debug
    # run and the daily backfill exercise the same code.
    transcribe = await creator_brain_ingest.transcribe_pending(
        job_id=job_id or "backfill", creator_id=creator_id
    )
    index = await creator_brain_ingest.index_pending(
        job_id=job_id or "backfill", creator_id=creator_id
    )

    processed = index["indexed"]
    failed = transcribe["failed"] + index["failed"]

    # ── record per-video retry state ─────────────────────────────────────
    for item_id in inserted_ids:
        row = _video_row(item_id)
        if not row:
            continue
        stage_failed = "failed" in (
            row.get("transcript_status"),
            row.get("corpus_status"),
        )
        try:
            jobs_db.record_attempt(
                item_id,
                stage=(
                    "transcript"
                    if row.get("transcript_status") == "failed"
                    else "corpus"
                ),
                failed=stage_failed,
            )
        except Exception as exc:  # noqa: BLE001
            _log.debug("record_attempt failed for %s: %s", item_id, exc)

    # ── advance the checkpoint (batch finished) ──────────────────────────
    # Watermark = oldest video in this newest-first batch: how far back into
    # the catalogue this run reached. Next run skips known IDs and takes the
    # next newest-unseen window.
    oldest_item = min(batch, key=lambda i: _posted_at_of(i) or "")
    oldest_at = _posted_at_of(oldest_item) or None
    oldest_id = apify_tiktok_profile.pick_video_id(oldest_item)
    save_checkpoint(
        source_id,
        # Apify's profile actor is not cursor-based; post-date watermark is the
        # documented fallback when the scraper gives no pagination cursor.
        cursor=None,
        last_video_id=oldest_id,
        last_posted_at=oldest_at,
        quota_consumed=len(batch),
        empty_run_streak=0,
    )

    duration = time.monotonic() - started
    _log.info(
        "creator_brain backfill creator=%s status=completed batch=%s processed=%s "
        "skipped=%s failed=%s duration=%.1f",
        creator_id,
        len(batch),
        processed,
        skipped,
        failed,
        duration,
    )

    return {
        "status": "completed" if not failed else "partially_completed",
        "batch_size": len(batch),
        "processed": processed,
        "skipped": skipped,
        "failed": failed,
        "transcribed": transcribe["transcribed"],
        "chunks": index["chunks"],
        "quota_remaining": max(0, quota - len(batch)),
        "last_processed_posted_at": oldest_at,
        "last_processed_video_id": oldest_id,
    }


def _video_row(item_id: str) -> Optional[Dict[str, Any]]:
    rows = (
        get_supabase()
        .table("content_items")
        .select("transcript_status, corpus_status")
        .eq("id", item_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    return rows[0] if rows else None


# ── cron entry point ─────────────────────────────────────────────────────


def creators_due_for_backfill(*, limit: int = 50) -> List[Dict[str, Any]]:
    """Creators with a TikTok source that haven't had today's batch yet."""
    supa = get_supabase()
    rows = (
        supa.table("creator_sources")
        .select("id, creator_id, platform, source_value, daily_quota_date, backfill_complete, sync_enabled")
        .eq("platform", PLATFORM_TIKTOK)
        .eq("sync_enabled", True)
        .limit(limit)
        .execute()
        .data
        or []
    )
    today = date.today().isoformat()
    return [r for r in rows if str(r.get("daily_quota_date") or "") != today]


async def run_daily_cron(*, max_creators: int = 25) -> Dict[str, Any]:
    """Process one daily batch for each creator that's due.

    Creators are independent: one creator's failure never stops the others.
    """
    due = creators_due_for_backfill(limit=max_creators)
    results: List[Dict[str, Any]] = []
    for source in due:
        creator_id = str(source["creator_id"])
        handle = str(source.get("source_value") or "").lstrip("@")
        if not handle:
            continue
        try:
            summary = await run_daily_batch(creator_id=creator_id, handle=handle)
            results.append({"creator_id": creator_id, **summary})
        except Exception as exc:  # noqa: BLE001
            _log.warning(
                "creator_brain backfill creator=%s status=failed error=%s", creator_id, exc
            )
            results.append(
                {"creator_id": creator_id, "status": "failed", "error": str(exc)[:200]}
            )
    _log.info("creator_brain daily cron creators=%s", len(results))
    return {"creators": len(results), "results": results}
