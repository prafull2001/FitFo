from __future__ import annotations

"""
Admin endpoints for the creator data-ingestion pipeline.

Gated by the same `CORPUS_ADMIN_ENABLED=1` flag as the corpus admin routes —
without it every route returns 503, so deploying without flipping the flag on
cannot accidentally expose these admin actions.

Routes are mounted under `/api/admin` to match the paths the V1 spec and the
Next.js admin client expect.
"""

import asyncio
import logging
import os
from typing import Any, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from pydantic import BaseModel, Field

from app.services import corpus_db, creator_pipeline, job_queue, pipeline_db


_log = logging.getLogger(__name__)

router = APIRouter(prefix="/api/admin", tags=["admin-pipeline"])

PLATFORM_TIKTOK = "tiktok"
PLATFORM_INSTAGRAM = "instagram"


def _admin_enabled() -> None:
    if (os.environ.get("CORPUS_ADMIN_ENABLED") or "").strip() != "1":
        raise HTTPException(
            status_code=503,
            detail="Pipeline admin is disabled. Set CORPUS_ADMIN_ENABLED=1 to enable.",
        )


def _require_creator(creator_id: str) -> dict[str, Any]:
    creator = corpus_db.get_creator_by_id(creator_id)
    if creator is None:
        raise HTTPException(status_code=404, detail="Creator not found")
    return creator


def _use_celery() -> bool:
    return job_queue.pipeline_uses_celery()


def _run_sync_inline(source_id: str, sync_run_id: str) -> None:
    asyncio.run(creator_pipeline.sync_creator_source(source_id, sync_run_id))


def _run_process_inline(content_item_id: str) -> None:
    asyncio.run(creator_pipeline.process_content_item(content_item_id))


# ─── schemas ────────────────────────────────────────────────────────────────


class AddSourceRequest(BaseModel):
    platform: str = Field("tiktok")
    source_type: str = Field("profile")
    source_value: str = Field(..., min_length=1, max_length=256)
    sync_enabled: bool = Field(True)


class SyncRequest(BaseModel):
    mode: str = Field("recent", description="recent | backfill")
    limit: int = Field(30, ge=1, le=500)
    platform: str = Field("tiktok", description="tiktok | instagram")


class SyncResponse(BaseModel):
    sync_run_id: str
    status: str


# ─── 1. add TikTok source ───────────────────────────────────────────────────


@router.post("/creators/{creator_id}/sources", dependencies=[Depends(_admin_enabled)])
async def add_source(creator_id: str, body: AddSourceRequest) -> dict[str, Any]:
    _require_creator(creator_id)
    platform = body.platform.strip().lower()
    if platform not in (PLATFORM_TIKTOK, PLATFORM_INSTAGRAM):
        raise HTTPException(status_code=400, detail="platform must be tiktok or instagram")
    try:
        row = pipeline_db.add_or_update_source(
            creator_id=creator_id,
            platform=platform,
            source_type=body.source_type.strip().lower(),
            source_value=body.source_value.strip(),
            sync_enabled=body.sync_enabled,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"source": row}


# ─── 2. pipeline dashboard summary ──────────────────────────────────────────


@router.get("/creators/{creator_id}/pipeline", dependencies=[Depends(_admin_enabled)])
async def get_pipeline(creator_id: str) -> dict[str, Any]:
    creator = _require_creator(creator_id)
    summary = pipeline_db.get_pipeline_summary(creator_id)
    return {
        "creator": {
            "id": creator["id"],
            "handle": creator.get("handle"),
            "display_name": creator.get("display_name"),
            "platform": creator.get("platform"),
        },
        **summary,
    }


# ─── 3. sync one creator ────────────────────────────────────────────────────


async def _start_sync(
    creator_id: str,
    body: SyncRequest,
    background_tasks: BackgroundTasks,
) -> SyncResponse:
    mode = body.mode.strip().lower()
    if mode not in ("recent", "backfill"):
        raise HTTPException(status_code=400, detail="mode must be recent or backfill")

    platform = body.platform.strip().lower()
    if platform not in (PLATFORM_TIKTOK, PLATFORM_INSTAGRAM):
        raise HTTPException(status_code=400, detail="platform must be tiktok or instagram")

    source = pipeline_db.get_source_by_platform(creator_id, platform)
    if source is None:
        label = "TikTok" if platform == PLATFORM_TIKTOK else "Instagram"
        raise HTTPException(
            status_code=400,
            detail=f"No {label} source for this creator. Add a handle first.",
        )

    run = pipeline_db.create_sync_run(
        creator_id=creator_id,
        source_id=str(source["id"]),
        platform=platform,
        mode=mode,
    )
    sync_run_id = str(run["id"])
    source_id = str(source["id"])

    if _use_celery():
        try:
            job_queue.enqueue_creator_sync(
                source_id=source_id, sync_run_id=sync_run_id
            )
            _log.info(
                "[creator-pipeline] sync %s queued on Celery (%s)",
                sync_run_id,
                platform,
            )
            return SyncResponse(sync_run_id=sync_run_id, status="queued")
        except job_queue.JobQueueError as exc:
            _log.warning(
                "Celery enqueue failed for sync %s, falling back to inline: %s",
                sync_run_id,
                exc,
            )

    _log.info(
        "[creator-pipeline] sync %s running inline (%s)",
        sync_run_id,
        platform,
    )
    background_tasks.add_task(_run_sync_inline, source_id, sync_run_id)
    return SyncResponse(sync_run_id=sync_run_id, status="running")


@router.post(
    "/creators/{creator_id}/sync",
    response_model=SyncResponse,
    dependencies=[Depends(_admin_enabled)],
)
async def sync_creator(
    creator_id: str, body: SyncRequest, background_tasks: BackgroundTasks
) -> SyncResponse:
    _require_creator(creator_id)
    return await _start_sync(creator_id, body, background_tasks)


@router.post(
    "/creators/{creator_id}/tiktok-sync",
    response_model=SyncResponse,
    dependencies=[Depends(_admin_enabled)],
)
async def tiktok_sync(
    creator_id: str, body: SyncRequest, background_tasks: BackgroundTasks
) -> SyncResponse:
    _require_creator(creator_id)
    if not body.platform or body.platform == "tiktok":
        body.platform = PLATFORM_TIKTOK
    return await _start_sync(creator_id, body, background_tasks)


# ─── 4. sync run status ─────────────────────────────────────────────────────


@router.get(
    "/creator-sync-runs/{sync_run_id}", dependencies=[Depends(_admin_enabled)]
)
async def get_sync_run(sync_run_id: str) -> dict[str, Any]:
    run = pipeline_db.get_sync_run(sync_run_id)
    if run is None:
        raise HTTPException(status_code=404, detail="Sync run not found")
    return {"sync_run": run}


# ─── 5. list content items (videos) ─────────────────────────────────────────


@router.get(
    "/creators/{creator_id}/content-items", dependencies=[Depends(_admin_enabled)]
)
async def list_content_items(
    creator_id: str,
    stage: Optional[str] = None,
    status: Optional[str] = None,
    limit: int = 200,
) -> dict[str, Any]:
    _require_creator(creator_id)
    items = pipeline_db.list_content_items(
        creator_id, stage=stage, status=status, limit=limit
    )
    items = pipeline_db.attach_thumbnail_urls(items)
    counts = pipeline_db.count_generated_for_items([str(i["id"]) for i in items])
    for item in items:
        item["generated_count"] = counts.get(str(item["id"]), 0)
    return {"items": items}


# ─── 6. one content item detail ─────────────────────────────────────────────


@router.get(
    "/content-items/{content_item_id}", dependencies=[Depends(_admin_enabled)]
)
async def get_content_item(content_item_id: str) -> dict[str, Any]:
    item = pipeline_db.get_content_item(content_item_id)
    if item is None:
        raise HTTPException(status_code=404, detail="Content item not found")
    enriched = pipeline_db.attach_thumbnail_urls([item])[0]
    return {
        "item": enriched,
        "assets": pipeline_db.list_content_assets(content_item_id),
        "processing_jobs": pipeline_db.list_processing_jobs(content_item_id),
        "generated_content": pipeline_db.list_generated_content(
            str(item["creator_id"]), content_item_id=content_item_id
        ),
    }


# ─── 7. reprocess (retry) one item ──────────────────────────────────────────


@router.post(
    "/content-items/{content_item_id}/reprocess",
    dependencies=[Depends(_admin_enabled)],
)
async def reprocess_content_item(
    content_item_id: str, background_tasks: BackgroundTasks
) -> dict[str, Any]:
    item = pipeline_db.get_content_item(content_item_id)
    if item is None:
        raise HTTPException(status_code=404, detail="Content item not found")

    pipeline_db.set_item_stage(
        content_item_id, stage="discovered", status="discovered", error=""
    )
    if _use_celery():
        try:
            job_queue.enqueue_process_content_item(content_item_id)
            return {"status": "queued", "content_item_id": content_item_id}
        except job_queue.JobQueueError as exc:
            _log.warning(
                "Celery enqueue failed for %s, falling back to inline: %s",
                content_item_id,
                exc,
            )

    background_tasks.add_task(_run_process_inline, content_item_id)
    return {"status": "running", "content_item_id": content_item_id}


def _run_refresh_thumbnails_inline(creator_id: str) -> None:
    asyncio.run(creator_pipeline.refresh_creator_thumbnails(creator_id))


@router.post(
    "/creators/{creator_id}/refresh-thumbnails",
    dependencies=[Depends(_admin_enabled)],
)
async def refresh_creator_thumbnails(
    creator_id: str, background_tasks: BackgroundTasks
) -> dict[str, Any]:
    """Download and store cover images for videos missing a persisted thumbnail."""
    _require_creator(creator_id)
    background_tasks.add_task(_run_refresh_thumbnails_inline, creator_id)
    return {"status": "running", "creator_id": creator_id}


# ─── 8. generated content review queue ──────────────────────────────────────


@router.get(
    "/creators/{creator_id}/generated-content",
    dependencies=[Depends(_admin_enabled)],
)
async def list_generated_content(
    creator_id: str, status: Optional[str] = None
) -> dict[str, Any]:
    _require_creator(creator_id)
    rows = pipeline_db.list_generated_content(creator_id, status=status)
    return {"items": rows}
