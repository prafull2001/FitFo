from __future__ import annotations

"""
Supabase reads/writes for Creator Brain import jobs and video-level dedupe.

Sits alongside `pipeline_db.py` (creator_sources / content_items) and
`corpus_db.py` (content_sources / chunks / embeddings) in the same style:
function-per-call, explicit kwargs, RuntimeErrors surfaced.

Two invariants are enforced by Postgres rather than by the code here, and the
helpers below are written to cooperate with them instead of racing them:

  * ``creator_import_jobs_one_active_idx`` — at most one non-terminal job per
    (creator_id, platform, job_type). ``claim_import_job`` catches the unique
    violation and returns the winner.
  * ``content_items`` uniqueness — ``external_id``, then ``canonical_url``, then
    ``media_hash`` (partial indexes). ``upsert_video`` looks up in that order
    and absorbs unique violations.

See apps/api/sql/210_creator_brain_ingestion.sql and
``232_creator_brain_video_dedupe.sql``.
"""

import hashlib
import logging
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Iterable, Optional, Tuple
from urllib.parse import urlparse, urlunparse

from app.services.supabase_db import get_supabase

_log = logging.getLogger(__name__)

PLATFORM_TIKTOK = "tiktok"
_TIKTOK_HOSTS = frozenset(
    {"tiktok.com", "www.tiktok.com", "m.tiktok.com", "vm.tiktok.com", "vt.tiktok.com"}
)

JOB_TYPE_VIDEOS = "brain_videos"
JOB_TYPE_COMMENTS = "brain_comments"

# Mirrors creator_import_jobs_one_active_idx. Keep in sync with the migration.
ACTIVE_JOB_STATUSES = (
    "queued",
    "scraping",
    "transcribing",
    "indexing",
    "generating_brain",
)
TERMINAL_JOB_STATUSES = ("completed", "partially_completed", "failed", "cancelled")

_JOB_SELECT = "*"


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _is_unique_violation(exc: BaseException) -> bool:
    """PostgREST surfaces 23505 as a message string, not a typed error."""
    text = str(exc).lower()
    return (
        "23505" in text
        or "duplicate key" in text
        or "already exists" in text
        or "unique constraint" in text
    )


# ── identity / hashes ────────────────────────────────────────────────────


def normalize_video_url(url: Optional[str]) -> str:
    """Canonical page URL for dedupe: https host + path, no query/fragment/slash.

    TikTok mobile/www hosts collapse to ``www.tiktok.com``. Short-link hosts
    (vm/vt) keep their host because expanding them needs a network resolve.
    """
    text = (url or "").strip()
    if not text:
        return ""
    if "://" not in text:
        text = "https://" + text
    try:
        parsed = urlparse(text)
    except ValueError:
        return text.split("?")[0].split("#")[0].rstrip("/")
    host = (parsed.netloc or "").lower()
    if host in {"tiktok.com", "www.tiktok.com", "m.tiktok.com"}:
        host = "www.tiktok.com"
    elif host not in _TIKTOK_HOSTS and host.endswith(".tiktok.com"):
        # Unknown tiktok subdomain — keep as-is after lowercasing.
        pass
    path = (parsed.path or "").rstrip("/")
    # Handles are case-insensitive; keep the /video/<id> digits intact.
    path = re.sub(
        r"^/@([^/]+)",
        lambda m: "/@" + m.group(1).lower(),
        path,
        count=1,
    )
    if not host:
        return path
    return urlunparse(("https", host, path, "", "", ""))


def media_hash_from_scrape_item(item: Optional[Dict[str, Any]]) -> Optional[str]:
    """Optional tertiary identity from scrape media signals (not file bytes).

    Uses cover URL path (query stripped) + duration when present. Returns None
    when there is nothing stable enough to fingerprint.
    """
    if not isinstance(item, dict):
        return None
    meta = item.get("videoMeta") if isinstance(item.get("videoMeta"), dict) else {}
    cover = None
    for key in ("coverUrl", "originalCoverUrl", "dynamicCover", "cover"):
        value = meta.get(key) if meta else None
        if not (isinstance(value, str) and value.startswith("http")):
            value = item.get(key)
        if isinstance(value, str) and value.startswith("http"):
            cover = normalize_video_url(value)
            if cover:
                break
    if not cover:
        return None
    duration_norm = ""
    duration = meta.get("duration") if meta else None
    if isinstance(duration, (int, float)) and duration > 0:
        duration_norm = f"{float(duration):.2f}"
    payload = f"{cover}\x1f{duration_norm}" if duration_norm else cover
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def content_hash(
    *,
    creator_id: str,
    platform: str,
    external_id: str,
    caption: Optional[str] = None,
    published_at: Optional[str] = None,
    duration_seconds: Optional[float] = None,
) -> str:
    """SHA-256 over normalized identity + content fields.

    Staleness signal only (caption/duration edits). Not used as a uniqueness key
    — see ``media_hash`` for tertiary identity and ``external_id`` / ``canonical_url``
    for primary/secondary.
    """
    caption_norm = " ".join((caption or "").split()).lower()
    duration_norm = ""
    if duration_seconds is not None:
        try:
            duration_norm = f"{float(duration_seconds):.2f}"
        except (TypeError, ValueError):
            duration_norm = ""
    parts = [
        str(creator_id).strip(),
        str(platform).strip().lower(),
        str(external_id).strip(),
        caption_norm,
        str(published_at or "").strip(),
        duration_norm,
    ]
    return hashlib.sha256("\x1f".join(parts).encode("utf-8")).hexdigest()


def _find_existing_video(
    creator_id: str,
    platform: str,
    *,
    external_id: Optional[str] = None,
    canonical_url: Optional[str] = None,
    media_hash: Optional[str] = None,
) -> Tuple[Optional[dict[str, Any]], Optional[str]]:
    """Lookup by identity order. Returns ``(row, matched_on)``."""
    supa = get_supabase()
    checks: list[tuple[str, str]] = []
    if external_id:
        checks.append(("external_id", external_id))
    if canonical_url:
        checks.append(("canonical_url", canonical_url))
    if media_hash:
        checks.append(("media_hash", media_hash))
    for column, value in checks:
        rows = (
            supa.table("content_items")
            .select("*")
            .eq("creator_id", creator_id)
            .eq("platform", platform)
            .eq(column, value)
            .limit(1)
            .execute()
            .data
            or []
        )
        if rows:
            return rows[0], column
    return None, None


# ── import jobs ──────────────────────────────────────────────────────────


def active_job(
    creator_id: str,
    *,
    platform: str = PLATFORM_TIKTOK,
    job_type: str = JOB_TYPE_VIDEOS,
) -> Optional[dict[str, Any]]:
    """The creator's in-flight job for this lane, if one exists."""
    supa = get_supabase()
    result = (
        supa.table("creator_import_jobs")
        .select(_JOB_SELECT)
        .eq("creator_id", creator_id)
        .eq("platform", platform)
        .eq("job_type", job_type)
        .in_("status", list(ACTIVE_JOB_STATUSES))
        .order("created_at", desc=True)
        .limit(1)
        .execute()
    )
    return result.data[0] if result.data else None


def claim_import_job(
    creator_id: str,
    *,
    platform: str = PLATFORM_TIKTOK,
    job_type: str = JOB_TYPE_VIDEOS,
    requested_by: Optional[str] = None,
) -> tuple[dict[str, Any], bool]:
    """Create the job, or return the one already running.

    Returns ``(job, created)``. ``created`` is False when an import was already
    in flight — the caller should hand that job back to the client rather than
    starting a second scrape.

    The pre-check is an optimization; the partial unique index is the actual
    guarantee. Two simultaneous requests both passing the pre-check will have
    one insert rejected, and that loser re-reads the winner's row.
    """
    existing = active_job(creator_id, platform=platform, job_type=job_type)
    if existing:
        return existing, False

    payload: dict[str, Any] = {
        "creator_id": creator_id,
        "platform": platform,
        "job_type": job_type,
        "status": "queued",
        "current_stage": "queued",
    }
    if requested_by:
        payload["requested_by"] = requested_by

    supa = get_supabase()
    try:
        result = supa.table("creator_import_jobs").insert(payload).execute()
    except Exception as exc:  # noqa: BLE001
        if not _is_unique_violation(exc):
            raise
        # Lost the race — the other request's job is authoritative.
        winner = active_job(creator_id, platform=platform, job_type=job_type)
        if winner:
            _log.info(
                "creator brain import race lost creator=%s job_type=%s winner=%s",
                creator_id,
                job_type,
                winner.get("id"),
            )
            return winner, False
        raise
    if not result.data:
        raise RuntimeError("Supabase insert (creator_import_jobs) returned no data")
    return result.data[0], True


def get_job(job_id: str) -> Optional[dict[str, Any]]:
    supa = get_supabase()
    result = (
        supa.table("creator_import_jobs")
        .select(_JOB_SELECT)
        .eq("id", job_id)
        .limit(1)
        .execute()
    )
    return result.data[0] if result.data else None


def update_job(
    job_id: str,
    *,
    status: Optional[str] = None,
    current_stage: Optional[str] = None,
    videos_discovered: Optional[int] = None,
    videos_skipped: Optional[int] = None,
    videos_processed: Optional[int] = None,
    videos_failed: Optional[int] = None,
    progress_percent: Optional[int] = None,
    error_message: Optional[str] = None,
    celery_task_id: Optional[str] = None,
    stats: Optional[dict[str, Any]] = None,
    started_at: Optional[str] = None,
    completed_at: Optional[str] = None,
) -> Optional[dict[str, Any]]:
    patch: dict[str, Any] = {}
    for key, value in (
        ("status", status),
        ("current_stage", current_stage),
        ("videos_discovered", videos_discovered),
        ("videos_skipped", videos_skipped),
        ("videos_processed", videos_processed),
        ("videos_failed", videos_failed),
        ("error_message", error_message),
        ("celery_task_id", celery_task_id),
        ("started_at", started_at),
        ("completed_at", completed_at),
    ):
        if value is not None:
            patch[key] = value
    if progress_percent is not None:
        patch["progress_percent"] = max(0, min(100, int(progress_percent)))
    if stats is not None:
        patch["stats"] = stats
    if not patch:
        return get_job(job_id)

    supa = get_supabase()
    result = supa.table("creator_import_jobs").update(patch).eq("id", job_id).execute()
    return result.data[0] if result.data else None


def merge_job_stats(job_id: str, patch: dict[str, Any]) -> dict[str, Any]:
    """Shallow-merge into the job's free-form stats blob."""
    job = get_job(job_id) or {}
    stats = dict(job.get("stats") or {})
    stats.update(patch)
    update_job(job_id, stats=stats)
    return stats


def finish_job(
    job_id: str,
    *,
    processed: int,
    failed: int,
    error_message: Optional[str] = None,
) -> str:
    """Close a job out with the status its outcome earned.

    completed           — everything that was attempted succeeded
    partially_completed — some videos failed but the import made progress
    failed              — nothing usable came out of the run
    """
    if failed and processed:
        status = "partially_completed"
    elif failed and not processed:
        status = "failed"
    else:
        status = "completed"
    update_job(
        job_id,
        status=status,
        current_stage=status,
        progress_percent=100,
        error_message=error_message,
        completed_at=_utc_now_iso(),
    )
    return status


def fail_job(job_id: str, message: str) -> None:
    update_job(
        job_id,
        status="failed",
        current_stage="failed",
        error_message=str(message)[:500],
        completed_at=_utc_now_iso(),
    )


def reap_stale_jobs(*, older_than_minutes: int = 180) -> int:
    """Fail jobs whose worker died without closing them.

    Without this the partial unique index would block the creator from ever
    starting another import.
    """
    cutoff = datetime.now(timezone.utc).timestamp() - older_than_minutes * 60
    cutoff_iso = datetime.fromtimestamp(cutoff, tz=timezone.utc).isoformat()
    supa = get_supabase()
    stale = (
        supa.table("creator_import_jobs")
        .select("id")
        .in_("status", list(ACTIVE_JOB_STATUSES))
        .lt("updated_at", cutoff_iso)
        .execute()
        .data
        or []
    )
    for row in stale:
        fail_job(str(row["id"]), "import_timed_out")
    if stale:
        _log.warning("reaped %d stale creator brain import jobs", len(stale))
    return len(stale)


# ── video dedupe ─────────────────────────────────────────────────────────


def known_external_ids(
    creator_id: str,
    external_ids: Iterable[str],
    *,
    platform: str = PLATFORM_TIKTOK,
) -> set[str]:
    """Which of these video ids this creator already has. Batched."""
    ids = sorted({str(v).strip() for v in external_ids if str(v or "").strip()})
    if not ids:
        return set()
    supa = get_supabase()
    found: set[str] = set()
    # PostgREST caps URL length; chunk the IN list.
    for start in range(0, len(ids), 200):
        batch = ids[start : start + 200]
        rows = (
            supa.table("content_items")
            .select("external_id")
            .eq("creator_id", creator_id)
            .eq("platform", platform)
            .in_("external_id", batch)
            .execute()
            .data
            or []
        )
        found.update(str(r["external_id"]) for r in rows if r.get("external_id"))
    return found


def upsert_video(
    *,
    creator_id: str,
    platform: str,
    external_id: str,
    fields: dict[str, Any],
    source_id: Optional[str] = None,
    job_id: Optional[str] = None,
) -> tuple[dict[str, Any], bool]:
    """Insert a video, or refresh a known one's metadata.

    Returns ``(row, created)``.

    Dedupe order before insert:
      1. ``external_id`` (platform video id)
      2. ``canonical_url`` (normalized page URL)
      3. ``media_hash`` (optional scrape media fingerprint)

    On an existing row we update only cheap metadata (counts, caption,
    last_seen_at) and NEVER touch transcript_status / corpus_status — those are
    owned by the processing stages, so a re-scrape can't cause re-transcription.
    """
    supa = get_supabase()
    now = _utc_now_iso()
    external_id = str(external_id or "").strip()
    if not external_id:
        raise ValueError("external_id_required")

    raw_url = fields.get("url") or fields.get("canonical_url")
    canonical = normalize_video_url(
        str(fields.get("canonical_url") or raw_url or "")
    ) or None
    media_hash = fields.get("media_hash")
    if isinstance(media_hash, str):
        media_hash = media_hash.strip() or None
    else:
        media_hash = None

    hashed = content_hash(
        creator_id=creator_id,
        platform=platform,
        external_id=external_id,
        caption=fields.get("caption"),
        published_at=fields.get("posted_at"),
        duration_seconds=fields.get("duration_seconds"),
    )

    existing, matched_on = _find_existing_video(
        creator_id,
        platform,
        external_id=external_id,
        canonical_url=canonical,
        media_hash=media_hash,
    )

    if existing:
        row = existing
        patch = {k: v for k, v in fields.items() if v is not None}
        if canonical:
            patch["canonical_url"] = canonical
        if media_hash and not row.get("media_hash"):
            patch["media_hash"] = media_hash
        # Never rewrite the identity key that already owns the row.
        patch.pop("external_id", None)
        patch["last_seen_at"] = now
        patch["content_hash"] = hashed
        if job_id:
            patch["last_import_job_id"] = job_id
        for owned in ("transcript_status", "corpus_status", "status", "current_stage"):
            patch.pop(owned, None)
        if matched_on and matched_on != "external_id":
            _log.info(
                "creator_brain creator_id=%s stage=dedupe status=skipped "
                "reason=duplicate_via_%s external_video_id=%s existing_id=%s",
                creator_id,
                matched_on,
                external_id,
                row.get("external_id"),
            )
        updated = (
            supa.table("content_items").update(patch).eq("id", row["id"]).execute().data
        )
        return (updated[0] if updated else row), False

    payload: dict[str, Any] = {
        "creator_id": creator_id,
        "platform": platform,
        "external_id": external_id,
        "content_hash": hashed,
        "first_seen_at": now,
        "last_seen_at": now,
    }
    if canonical:
        payload["canonical_url"] = canonical
    if media_hash:
        payload["media_hash"] = media_hash
    if source_id:
        payload["source_id"] = source_id
    if job_id:
        payload["last_import_job_id"] = job_id
    payload.update({k: v for k, v in fields.items() if v is not None})
    # Prefer the normalized forms we computed above.
    if canonical:
        payload["canonical_url"] = canonical
    if media_hash:
        payload["media_hash"] = media_hash
    for owned in ("transcript_status", "corpus_status", "status", "current_stage"):
        payload.pop(owned, None)

    try:
        result = supa.table("content_items").insert(payload).execute()
    except Exception as exc:  # noqa: BLE001
        if not _is_unique_violation(exc):
            raise
        # Concurrent insert or alternate unique key won the race.
        again, matched_on = _find_existing_video(
            creator_id,
            platform,
            external_id=external_id,
            canonical_url=canonical,
            media_hash=media_hash,
        )
        if again:
            _log.info(
                "creator_brain creator_id=%s stage=dedupe status=skipped "
                "reason=unique_constraint external_video_id=%s matched_on=%s",
                creator_id,
                external_id,
                matched_on or "unknown",
            )
            return again, False
        raise
    if not result.data:
        raise RuntimeError("Supabase insert (content_items) returned no data")
    return result.data[0], True


def set_video_stage(
    item_id: str,
    *,
    transcript_status: Optional[str] = None,
    transcript_error: Optional[str] = None,
    corpus_status: Optional[str] = None,
    corpus_error: Optional[str] = None,
    corpus_source_id: Optional[str] = None,
) -> Optional[dict[str, Any]]:
    patch: dict[str, Any] = {}
    for key, value in (
        ("transcript_status", transcript_status),
        ("transcript_error", transcript_error),
        ("corpus_status", corpus_status),
        ("corpus_error", corpus_error),
        ("corpus_source_id", corpus_source_id),
    ):
        if value is not None:
            patch[key] = value
    if not patch:
        return None
    supa = get_supabase()
    result = supa.table("content_items").update(patch).eq("id", item_id).execute()
    return result.data[0] if result.data else None


def touch_embedded_at(item_id: str) -> None:
    """Stamp when a video's chunks landed in the vector store."""
    try:
        get_supabase().table("content_items").update(
            {"embedded_at": _utc_now_iso()}
        ).eq("id", item_id).execute()
    except Exception as exc:  # noqa: BLE001 — bookkeeping only
        _log.debug("embedded_at stamp failed for %s: %s", item_id, exc)


def set_comments_scraped(item_id: str, count: int) -> None:
    try:
        get_supabase().table("content_items").update(
            {"comments_scraped": int(count)}
        ).eq("id", item_id).execute()
    except Exception as exc:  # noqa: BLE001
        _log.debug("comments_scraped update failed for %s: %s", item_id, exc)


def record_attempt(
    item_id: str,
    *,
    stage: str,
    failed: bool,
    max_attempts: int = 4,
    backoff_minutes: int = 30,
) -> Dict[str, Any]:
    """Bump the attempt counter and schedule/clear the retry.

    A video that keeps failing is parked (``next_retry_at`` cleared) rather than
    retried forever — permanent failures shouldn't burn Apify credits nightly.
    """
    supa = get_supabase()
    rows = (
        supa.table("content_items")
        .select("process_attempts")
        .eq("id", item_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    attempts = int((rows[0].get("process_attempts") if rows else 0) or 0) + 1
    patch: Dict[str, Any] = {"process_attempts": attempts}
    if failed:
        patch["last_error_stage"] = stage
        if attempts < max_attempts:
            retry_at = datetime.now(timezone.utc) + timedelta(
                minutes=backoff_minutes * (2 ** (attempts - 1))
            )
            patch["next_retry_at"] = retry_at.isoformat()
        else:
            # Parked. Still visible as failed for reporting.
            patch["next_retry_at"] = None
    else:
        patch["next_retry_at"] = None
        patch["last_error_stage"] = None
    supa.table("content_items").update(patch).eq("id", item_id).execute()
    return {"attempts": attempts, "parked": failed and attempts >= max_attempts}


def videos_needing_stage(
    creator_id: str,
    *,
    stage: str,
    limit: int = 50,
    platform: str = PLATFORM_TIKTOK,
) -> list[dict[str, Any]]:
    """Videos whose ``stage`` hasn't completed yet.

    ``stage`` is 'transcript' or 'corpus'. Rows already 'completed' are never
    returned, which is what makes a Celery retry cheap: finished work is
    invisible to the next pass.
    """
    column = "transcript_status" if stage == "transcript" else "corpus_status"
    supa = get_supabase()
    query = (
        supa.table("content_items")
        .select("*")
        .eq("creator_id", creator_id)
        .eq("platform", platform)
        .in_(column, ["pending", "failed"])
    )
    if stage == "corpus":
        # Can't chunk what hasn't been transcribed.
        query = query.eq("transcript_status", "completed")
    rows = query.order("posted_at", desc=True).limit(limit).execute().data or []
    return rows


def newest_published_at(
    creator_id: str, *, platform: str = PLATFORM_TIKTOK
) -> Optional[str]:
    """Published timestamp of the newest imported video — the sync watermark."""
    supa = get_supabase()
    rows = (
        supa.table("content_items")
        .select("posted_at")
        .eq("creator_id", creator_id)
        .eq("platform", platform)
        .not_.is_("posted_at", "null")
        .order("posted_at", desc=True)
        .limit(1)
        .execute()
        .data
        or []
    )
    return str(rows[0]["posted_at"]) if rows and rows[0].get("posted_at") else None


def video_counts(creator_id: str, *, platform: str = PLATFORM_TIKTOK) -> dict[str, int]:
    """Corpus coverage for the dashboard."""
    supa = get_supabase()
    rows = (
        supa.table("content_items")
        .select("transcript_status, corpus_status")
        .eq("creator_id", creator_id)
        .eq("platform", platform)
        .limit(5000)
        .execute()
        .data
        or []
    )
    counts = {"total": len(rows), "transcribed": 0, "indexed": 0, "failed": 0}
    for row in rows:
        if row.get("transcript_status") == "completed":
            counts["transcribed"] += 1
        if row.get("corpus_status") == "completed":
            counts["indexed"] += 1
        if "failed" in (row.get("transcript_status"), row.get("corpus_status")):
            counts["failed"] += 1
    return counts
