from __future__ import annotations

"""
Supabase reads/writes for the creator data-ingestion pipeline tables
(creator_sources, creator_sync_runs, content_items, content_assets,
content_processing_jobs, generated_content).

Mirrors the style of `corpus_db.py` / `supabase_db.py`: function-per-call,
explicit kwargs, surface RuntimeErrors. Postgres is the source of truth; the
admin dashboard reads these through the API.
"""

import os
from datetime import datetime, timezone
from typing import Any, Optional

from app.services.supabase_db import create_signed_download_url_for_path, get_supabase


PLATFORM_TIKTOK = "tiktok"
PLATFORM_INSTAGRAM = "instagram"


def get_source_by_platform(creator_id: str, platform: str) -> Optional[dict[str, Any]]:
    """Return the creator's pipeline source for a platform, if configured."""
    supa = get_supabase()
    result = (
        supa.table("creator_sources")
        .select("*")
        .eq("creator_id", creator_id)
        .eq("platform", platform.strip().lower())
        .order("created_at", desc=False)
        .limit(1)
        .execute()
    )
    return result.data[0] if result.data else None


# content_items.current_stage progression. Anything before needs_review counts
# as "in flight" for the dashboard "Processing" tally.
PROCESSING_STAGES = (
    "asset_downloading",
    "asset_stored",
    "transcribing",
    "classifying",
    "extracting_knowledge",
    "generating_content",
)
TERMINAL_STAGE = "needs_review"
FAILED_STAGE = "failed"


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


# ─── creator_sources ───────────────────────────────────────────────────────


def add_or_update_source(
    *,
    creator_id: str,
    platform: str,
    source_type: str,
    source_value: str,
    sync_enabled: bool = True,
) -> dict[str, Any]:
    """Insert a creator source, or update the existing row keyed by
    (creator_id, platform, source_type, source_value)."""
    supa = get_supabase()
    cleaned_value = source_value.strip()
    if not cleaned_value:
        raise ValueError("Empty source value")

    existing = (
        supa.table("creator_sources")
        .select("*")
        .eq("creator_id", creator_id)
        .eq("platform", platform)
        .eq("source_type", source_type)
        .eq("source_value", cleaned_value)
        .limit(1)
        .execute()
    )
    if existing.data:
        row = existing.data[0]
        result = (
            supa.table("creator_sources")
            .update({"sync_enabled": sync_enabled})
            .eq("id", row["id"])
            .execute()
        )
        return result.data[0] if result.data else row

    result = (
        supa.table("creator_sources")
        .insert(
            {
                "creator_id": creator_id,
                "platform": platform,
                "source_type": source_type,
                "source_value": cleaned_value,
                "sync_enabled": sync_enabled,
            }
        )
        .execute()
    )
    if not result.data:
        raise RuntimeError("Supabase insert (creator_sources) returned no data")
    return result.data[0]


def get_source(source_id: str) -> Optional[dict[str, Any]]:
    supa = get_supabase()
    result = (
        supa.table("creator_sources").select("*").eq("id", source_id).limit(1).execute()
    )
    return result.data[0] if result.data else None


def get_tiktok_source(creator_id: str) -> Optional[dict[str, Any]]:
    """The creator's TikTok source, if one has been added."""
    return get_source_by_platform(creator_id, PLATFORM_TIKTOK)


def list_sources(creator_id: str) -> list[dict[str, Any]]:
    supa = get_supabase()
    result = (
        supa.table("creator_sources")
        .select("*")
        .eq("creator_id", creator_id)
        .order("created_at", desc=False)
        .execute()
    )
    return list(result.data or [])


def mark_source_synced(
    source_id: str, *, backfill_completed: Optional[bool] = None
) -> None:
    supa = get_supabase()
    patch: dict[str, Any] = {"last_synced_at": _utc_now_iso()}
    if backfill_completed is not None:
        patch["backfill_completed"] = backfill_completed
    supa.table("creator_sources").update(patch).eq("id", source_id).execute()


# ─── creator_sync_runs ─────────────────────────────────────────────────────


def create_sync_run(
    *,
    creator_id: str,
    source_id: str,
    platform: str,
    mode: str,
) -> dict[str, Any]:
    supa = get_supabase()
    result = (
        supa.table("creator_sync_runs")
        .insert(
            {
                "creator_id": creator_id,
                "source_id": source_id,
                "platform": platform,
                "mode": mode,
                "status": "queued",
            }
        )
        .execute()
    )
    if not result.data:
        raise RuntimeError("Supabase insert (creator_sync_runs) returned no data")
    return result.data[0]


def update_sync_run(sync_run_id: str, **fields: Any) -> dict[str, Any]:
    """Patch a sync run. Pass any column(s): status, current_stage, items_*,
    error_message, started_at, completed_at."""
    patch = {k: v for k, v in fields.items() if v is not None}
    if not patch:
        return get_sync_run(sync_run_id) or {}
    supa = get_supabase()
    result = (
        supa.table("creator_sync_runs").update(patch).eq("id", sync_run_id).execute()
    )
    if not result.data:
        raise RuntimeError("Supabase update (creator_sync_runs) returned no data")
    return result.data[0]


def get_sync_run(sync_run_id: str) -> Optional[dict[str, Any]]:
    supa = get_supabase()
    result = (
        supa.table("creator_sync_runs")
        .select("*")
        .eq("id", sync_run_id)
        .limit(1)
        .execute()
    )
    return result.data[0] if result.data else None


def latest_sync_run(creator_id: str) -> Optional[dict[str, Any]]:
    supa = get_supabase()
    result = (
        supa.table("creator_sync_runs")
        .select("*")
        .eq("creator_id", creator_id)
        .order("created_at", desc=True)
        .limit(1)
        .execute()
    )
    return result.data[0] if result.data else None


# ─── content_items ─────────────────────────────────────────────────────────


def upsert_content_item(
    *,
    creator_id: str,
    source_id: Optional[str],
    platform: str,
    external_id: str,
    fields: dict[str, Any],
) -> tuple[dict[str, Any], bool]:
    """Insert or update a content item keyed by (creator_id, platform,
    external_id). De-dupes scraped videos.

    Returns (row, created) where `created` is True only when a new row was
    inserted. On update we refresh metadata fields but never reset the
    processing `status`/`current_stage`.
    """
    supa = get_supabase()
    existing = (
        supa.table("content_items")
        .select("*")
        .eq("creator_id", creator_id)
        .eq("platform", platform)
        .eq("external_id", external_id)
        .limit(1)
        .execute()
    )

    # Only metadata columns are upserted; status/current_stage are owned by the
    # processing job and must not be reset by a re-sync.
    metadata = {k: v for k, v in fields.items() if v is not None}

    if existing.data:
        row = existing.data[0]
        if metadata:
            result = (
                supa.table("content_items")
                .update(metadata)
                .eq("id", row["id"])
                .execute()
            )
            row = result.data[0] if result.data else row
        return row, False

    payload: dict[str, Any] = {
        "creator_id": creator_id,
        "source_id": source_id,
        "platform": platform,
        "external_id": external_id,
        "status": "discovered",
        "current_stage": "discovered",
        **metadata,
    }
    result = supa.table("content_items").insert(payload).execute()
    if not result.data:
        raise RuntimeError("Supabase insert (content_items) returned no data")
    return result.data[0], True


def set_item_stage(
    content_item_id: str,
    *,
    stage: str,
    status: Optional[str] = None,
    error: Optional[str] = None,
) -> dict[str, Any]:
    """Advance a content item's pipeline stage. Updating `current_stage` is what
    makes the dashboard feel alive."""
    patch: dict[str, Any] = {"current_stage": stage}
    if status is not None:
        patch["status"] = status
    # Pass error="" to explicitly clear a previous failure.
    if error is not None:
        patch["error"] = error or None
    supa = get_supabase()
    result = (
        supa.table("content_items").update(patch).eq("id", content_item_id).execute()
    )
    if not result.data:
        raise RuntimeError("Supabase update (content_items) returned no data")
    return result.data[0]


def get_content_item(content_item_id: str) -> Optional[dict[str, Any]]:
    supa = get_supabase()
    result = (
        supa.table("content_items")
        .select("*")
        .eq("id", content_item_id)
        .limit(1)
        .execute()
    )
    return result.data[0] if result.data else None


def list_content_items(
    creator_id: str,
    *,
    stage: Optional[str] = None,
    status: Optional[str] = None,
    limit: int = 200,
) -> list[dict[str, Any]]:
    supa = get_supabase()
    query = supa.table("content_items").select("*").eq("creator_id", creator_id)
    if stage:
        query = query.eq("current_stage", stage)
    if status:
        query = query.eq("status", status)
    result = (
        query.order("posted_at", desc=True)
        .order("created_at", desc=True)
        .limit(max(1, min(limit, 500)))
        .execute()
    )
    return list(result.data or [])


# ─── content_assets ────────────────────────────────────────────────────────


def add_content_asset(
    *,
    content_item_id: str,
    kind: str,
    source_url: Optional[str] = None,
    storage_path: Optional[str] = None,
    byte_size: Optional[int] = None,
    duration_seconds: Optional[float] = None,
) -> dict[str, Any]:
    supa = get_supabase()
    payload: dict[str, Any] = {"content_item_id": content_item_id, "kind": kind}
    for key, value in (
        ("source_url", source_url),
        ("storage_path", storage_path),
        ("byte_size", byte_size),
        ("duration_seconds", duration_seconds),
    ):
        if value is not None:
            payload[key] = value
    result = supa.table("content_assets").insert(payload).execute()
    if not result.data:
        raise RuntimeError("Supabase insert (content_assets) returned no data")
    return result.data[0]


def list_content_assets(content_item_id: str) -> list[dict[str, Any]]:
    supa = get_supabase()
    result = (
        supa.table("content_assets")
        .select("*")
        .eq("content_item_id", content_item_id)
        .order("created_at", desc=False)
        .execute()
    )
    return list(result.data or [])


def _storage_bucket() -> str:
    return (os.environ.get("SUPABASE_STORAGE_BUCKET") or "raw-media").strip()


def upsert_thumbnail_asset(
    *,
    content_item_id: str,
    storage_path: str,
    source_url: Optional[str] = None,
    byte_size: Optional[int] = None,
) -> dict[str, Any]:
    """Replace any prior thumbnail asset row for this content item."""
    supa = get_supabase()
    supa.table("content_assets").delete().eq(
        "content_item_id", content_item_id
    ).eq("kind", "thumbnail").execute()
    return add_content_asset(
        content_item_id=content_item_id,
        kind="thumbnail",
        storage_path=storage_path,
        source_url=source_url,
        byte_size=byte_size,
    )


def list_thumbnail_assets_for_items(
    content_item_ids: list[str],
) -> dict[str, str]:
    """Map content_item_id -> storage_path for persisted thumbnails."""
    if not content_item_ids:
        return {}
    supa = get_supabase()
    result = (
        supa.table("content_assets")
        .select("content_item_id, storage_path")
        .in_("content_item_id", content_item_ids)
        .eq("kind", "thumbnail")
        .execute()
    )
    out: dict[str, str] = {}
    for row in result.data or []:
        item_id = str(row.get("content_item_id") or "")
        path = row.get("storage_path")
        if item_id and isinstance(path, str) and path.strip():
            out[item_id] = path.strip()
    return out


def attach_thumbnail_urls(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Swap expiring CDN URLs for signed storage URLs when we have a poster."""
    if not items:
        return items
    paths = list_thumbnail_assets_for_items([str(i["id"]) for i in items])
    if not paths:
        return items
    bucket = _storage_bucket()
    enriched: list[dict[str, Any]] = []
    for item in items:
        row = dict(item)
        storage_path = paths.get(str(item["id"]))
        if storage_path:
            signed = create_signed_download_url_for_path(
                bucket=bucket, path=storage_path
            )
            if signed:
                row["thumbnail_url"] = signed
        enriched.append(row)
    return enriched


# ─── content_processing_jobs ───────────────────────────────────────────────


def create_processing_job(
    *,
    content_item_id: str,
    stage: str,
    celery_task_id: Optional[str] = None,
) -> dict[str, Any]:
    supa = get_supabase()
    result = (
        supa.table("content_processing_jobs")
        .insert(
            {
                "content_item_id": content_item_id,
                "stage": stage,
                "status": "running",
                "attempts": 1,
                "celery_task_id": celery_task_id,
                "started_at": _utc_now_iso(),
            }
        )
        .execute()
    )
    if not result.data:
        raise RuntimeError("Supabase insert (content_processing_jobs) returned no data")
    return result.data[0]


def finish_processing_job(
    job_id: str, *, status: str, error_message: Optional[str] = None
) -> None:
    supa = get_supabase()
    supa.table("content_processing_jobs").update(
        {
            "status": status,
            "error_message": error_message,
            "completed_at": _utc_now_iso(),
        }
    ).eq("id", job_id).execute()


def list_processing_jobs(content_item_id: str) -> list[dict[str, Any]]:
    supa = get_supabase()
    result = (
        supa.table("content_processing_jobs")
        .select("*")
        .eq("content_item_id", content_item_id)
        .order("created_at", desc=False)
        .execute()
    )
    return list(result.data or [])


# ─── generated_content ─────────────────────────────────────────────────────


def insert_generated_content(
    *,
    content_item_id: str,
    creator_id: str,
    kind: str,
    title: Optional[str],
    body: dict[str, Any],
) -> dict[str, Any]:
    supa = get_supabase()
    result = (
        supa.table("generated_content")
        .insert(
            {
                "content_item_id": content_item_id,
                "creator_id": creator_id,
                "kind": kind,
                "title": title,
                "body": body,
                "status": "needs_review",
            }
        )
        .execute()
    )
    if not result.data:
        raise RuntimeError("Supabase insert (generated_content) returned no data")
    return result.data[0]


def delete_generated_for_item(content_item_id: str) -> None:
    """Clear prior drafts for an item before regenerating (reprocess)."""
    supa = get_supabase()
    supa.table("generated_content").delete().eq(
        "content_item_id", content_item_id
    ).execute()


def list_generated_content(
    creator_id: str,
    *,
    content_item_id: Optional[str] = None,
    status: Optional[str] = None,
) -> list[dict[str, Any]]:
    supa = get_supabase()
    query = supa.table("generated_content").select("*").eq("creator_id", creator_id)
    if content_item_id:
        query = query.eq("content_item_id", content_item_id)
    if status:
        query = query.eq("status", status)
    result = query.order("created_at", desc=True).execute()
    return list(result.data or [])


def count_generated_for_items(content_item_ids: list[str]) -> dict[str, int]:
    """Map content_item_id -> number of generated artifacts. Used to fill the
    "Generated" column of the video table in one query."""
    if not content_item_ids:
        return {}
    supa = get_supabase()
    counts: dict[str, int] = {}
    chunk_size = 200
    for offset in range(0, len(content_item_ids), chunk_size):
        chunk = content_item_ids[offset : offset + chunk_size]
        result = (
            supa.table("generated_content")
            .select("content_item_id")
            .in_("content_item_id", chunk)
            .execute()
        )
        for row in result.data or []:
            cid = str(row.get("content_item_id") or "")
            if cid:
                counts[cid] = counts.get(cid, 0) + 1
    return counts


# ─── dashboard summary ─────────────────────────────────────────────────────


def get_pipeline_summary(creator_id: str) -> dict[str, Any]:
    """Single roll-up for the admin dashboard: source info, last sync, and the
    headline counts (videos found, new, processing, failed, needs_review,
    generated content)."""
    supa = get_supabase()
    items = (
        supa.table("content_items")
        .select("id, status, current_stage")
        .eq("creator_id", creator_id)
        .execute()
    )
    rows = items.data or []

    videos_found = len(rows)
    new_videos = 0
    processing = 0
    failed = 0
    needs_review = 0
    for row in rows:
        stage = str(row.get("current_stage") or "")
        status = str(row.get("status") or "")
        if status == "failed" or stage == FAILED_STAGE:
            failed += 1
        elif stage == TERMINAL_STAGE or status == "needs_review":
            needs_review += 1
        elif stage == "discovered":
            new_videos += 1
        elif stage in PROCESSING_STAGES:
            processing += 1

    generated = (
        supa.table("generated_content")
        .select("id", count="exact")
        .eq("creator_id", creator_id)
        .execute()
    )
    generated_count = generated.count or 0

    return {
        "videos_found": videos_found,
        "new_videos": new_videos,
        "processing": processing,
        "failed": failed,
        "needs_review": needs_review,
        "generated_content": generated_count,
        "source": get_tiktok_source(creator_id),
        "sources": {
            PLATFORM_TIKTOK: get_source_by_platform(creator_id, PLATFORM_TIKTOK),
            PLATFORM_INSTAGRAM: get_source_by_platform(creator_id, PLATFORM_INSTAGRAM),
        },
        "last_sync_run": latest_sync_run(creator_id),
    }
