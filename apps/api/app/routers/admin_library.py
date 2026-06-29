from __future__ import annotations

"""
Admin endpoints for the creator workout library.

Gated by `CORPUS_ADMIN_ENABLED=1` (same flag as admin_corpus) — without it
every route returns 503, so shipping this code can't accidentally expose admin
actions. Auth-as-such is deferred; flip `_admin_enabled` to a profile-allowlist
check when ready.

The ingest endpoint is the "paste ~50 links and it just goes" entry point: it
inserts one queued row per URL and enqueues one Celery task each, returning
immediately. Workers (run_library_ingest_job) drive each row to `ready`; the
admin UI polls list/counts to watch the batch fill in.
"""

import logging
import os
from typing import Any, Optional

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    File,
    HTTPException,
    UploadFile,
    status,
)
from pydantic import BaseModel, Field

from app.services import corpus_db, creator_library, creator_library_db, job_queue


def _use_celery() -> bool:
    """
    Prefer Celery only when explicitly enabled AND a broker is configured.
    Otherwise we process the batch in-process (BackgroundTasks) so ingestion
    works without a separate worker — the common case for dev and small deploys.
    """
    if (os.environ.get("LIBRARY_USE_CELERY") or "").strip() != "1":
        return False
    return bool((os.environ.get("CELERY_BROKER_URL") or "").strip())

_log = logging.getLogger(__name__)

router = APIRouter(prefix="/admin/library", tags=["admin-library"])


def _admin_enabled() -> None:
    if (os.environ.get("CORPUS_ADMIN_ENABLED") or "").strip() != "1":
        raise HTTPException(
            status_code=503,
            detail="Library admin is disabled. Set CORPUS_ADMIN_ENABLED=1 to enable.",
        )


# ─── schemas ────────────────────────────────────────────────────────────


class CreateCreatorRequest(BaseModel):
    platform: str = Field("tiktok", min_length=1, max_length=32)
    handle: str = Field(..., min_length=1, max_length=128)
    display_name: Optional[str] = Field(None, max_length=256)
    avatar_url: Optional[str] = Field(None, max_length=2048)
    coach_type: Optional[str] = Field(None, max_length=64)
    tagline: Optional[str] = Field(None, max_length=512)
    bio: Optional[str] = Field(None, max_length=4000)
    accent_color: Optional[str] = Field(None, max_length=32)
    location: Optional[str] = Field(None, max_length=256)
    years_coaching: Optional[int] = Field(None, ge=0, le=80)
    audience: Optional[str] = Field(None, max_length=512)
    certifications: Optional[list[str]] = None
    specialties: Optional[list[str]] = None
    training_styles: Optional[list[str]] = None
    social_links: Optional[dict[str, Any]] = None
    featured: Optional[bool] = None
    sort_order: Optional[int] = None
    metadata: Optional[dict[str, Any]] = None
    notes: Optional[str] = None


class UpdateCreatorRequest(BaseModel):
    platform: Optional[str] = Field(None, min_length=1, max_length=32)
    handle: Optional[str] = Field(None, min_length=1, max_length=128)
    display_name: Optional[str] = Field(None, max_length=256)
    avatar_url: Optional[str] = Field(None, max_length=2048)
    coach_type: Optional[str] = Field(None, max_length=64)
    tagline: Optional[str] = Field(None, max_length=512)
    bio: Optional[str] = Field(None, max_length=4000)
    accent_color: Optional[str] = Field(None, max_length=32)
    location: Optional[str] = Field(None, max_length=256)
    years_coaching: Optional[int] = Field(None, ge=0, le=80)
    audience: Optional[str] = Field(None, max_length=512)
    certifications: Optional[list[str]] = None
    specialties: Optional[list[str]] = None
    training_styles: Optional[list[str]] = None
    social_links: Optional[dict[str, Any]] = None
    featured: Optional[bool] = None
    sort_order: Optional[int] = None
    metadata: Optional[dict[str, Any]] = None
    notes: Optional[str] = None


class IngestRequest(BaseModel):
    urls: list[str] = Field(..., min_length=1, max_length=100)
    creator_id: Optional[str] = None


class IngestResponse(BaseModel):
    queued: int
    enqueued: int
    mode: str = "inline"  # "celery" | "inline"
    items: list[dict[str, Any]]


class ReviewRequest(BaseModel):
    action: str = Field(..., description="approve | reject | needs_review")
    title: Optional[str] = None
    plan: Optional[dict[str, Any]] = None
    muscle_groups: Optional[list[str]] = None
    goals: Optional[list[str]] = None
    equipment: Optional[list[str]] = None
    thumbnail_url: Optional[str] = None
    creator_id: Optional[str] = None
    reviewer_notes: Optional[str] = None


class BulkReviewRequest(BaseModel):
    action: str = Field(..., description="approve | reject | needs_review")
    ids: list[str] = Field(..., min_length=1, max_length=2000)
    reviewer_notes: Optional[str] = None


class BulkReviewResponse(BaseModel):
    updated: int


class FitfoEnrichRequest(BaseModel):
    """Optional manual Type 1 / Type 2 override for FitFo enrichment."""

    creator_type: Optional[str] = Field(
        default=None,
        description="type_a (Type 1), type_b (Type 2), hybrid, or omit/auto for LLM classify",
    )


# ─── creators ───────────────────────────────────────────────────────────


@router.get("/creators", dependencies=[Depends(_admin_enabled)])
async def list_creators(background_tasks: BackgroundTasks) -> dict[str, Any]:
    items = creator_library_db.list_creators_with_counts()
    background_tasks.add_task(_enrich_sparse_coach_creators_bg)
    return {"items": items}


async def _enrich_sparse_coach_creators_bg() -> None:
    from app.services import creator_profile_enrich

    try:
        await creator_profile_enrich.enrich_sparse_coach_creators()
    except Exception:
        _log.exception("background coach creator profile enrich failed")


@router.post("/creators", dependencies=[Depends(_admin_enabled)])
async def create_creator(body: CreateCreatorRequest) -> dict[str, Any]:
    try:
        payload = body.model_dump(exclude_unset=True)
        platform = payload.pop("platform")
        handle = payload.pop("handle")
        creator = creator_library_db.create_creator(
            platform=platform,
            handle=handle,
            profile=payload or None,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return creator


@router.patch("/creators/{creator_id}", dependencies=[Depends(_admin_enabled)])
async def update_creator(creator_id: str, body: UpdateCreatorRequest) -> dict[str, Any]:
    # Only fields the client actually sent are patched, so omitting a field
    # leaves it untouched (vs. clearing it).
    fields = body.model_dump(exclude_unset=True)
    if not fields:
        raise HTTPException(status_code=400, detail="No creator fields to update")
    try:
        return creator_library_db.update_creator(creator_id, fields=fields)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.delete(
    "/creators/{creator_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[Depends(_admin_enabled)],
)
async def delete_creator(creator_id: str) -> None:
    """Delete a creator and all of their library workouts."""
    try:
        creator_library_db.delete_creator(creator_id)
    except RuntimeError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return None


@router.post(
    "/creators/{creator_id}/fetch-profile",
    dependencies=[Depends(_admin_enabled)],
)
async def fetch_creator_profile(creator_id: str) -> dict[str, Any]:
    """Best-effort TikTok/Instagram scrape into the creator row."""
    from app.services import creator_profile_enrich

    if not corpus_db.get_creator_by_id(creator_id):
        raise HTTPException(status_code=404, detail="Creator not found.")
    try:
        return await creator_profile_enrich.enrich_creator_from_social(
            creator_id, force=True
        )
    except Exception as exc:
        raise HTTPException(
            status_code=400, detail=f"Profile fetch failed: {exc}"
        ) from exc


def _run_fitfo_enrich_inline(
    creator_id: str, creator_type_override: str | None = None
) -> None:
    """Threadpool entry point for the FitFo enrichment background task.

    Wrapping the async service in ``asyncio.run`` keeps the heavy work (Apify
    scrapes, ≤10 video transcriptions, LLM calls) off the request path AND off
    the main event loop — FastAPI runs sync background functions in a worker
    thread, so a long enrichment can't time out the gateway (502) or block other
    requests like the creators list."""
    import asyncio

    from app.services import creator_fitfo_enrich

    try:
        asyncio.run(
            creator_fitfo_enrich.enrich_creator_fitfo(
                creator_id,
                force=True,
                creator_type_override=creator_type_override,
            )
        )
    except Exception:  # noqa: BLE001 - background task; just log, never crash worker
        _log.exception("FitFo enrich failed for creator %s", creator_id)


@router.post(
    "/creators/{creator_id}/enrich-fitfo",
    dependencies=[Depends(_admin_enabled)],
)
async def enrich_creator_fitfo(
    creator_id: str,
    background_tasks: BackgroundTasks,
    body: FitfoEnrichRequest | None = None,
) -> dict[str, Any]:
    """Kick off creator classification (Type 1 extract / Type 2 demand-from-comments)
    + ``metadata.fitfo`` enrichment in the background and return immediately.

    Pass ``creator_type`` in the body to force Type 1 (``type_a``) or Type 2
    (``type_b``) instead of auto-classifying.

    The work is too slow to run inline (it would time out the gateway → 502), so
    it runs as a threadpool background task; the admin UI refreshes to pick up the
    written ``metadata.fitfo`` once it completes."""
    if not corpus_db.get_creator_by_id(creator_id):
        raise HTTPException(status_code=404, detail="Creator not found.")
    override = (body.creator_type if body else None) or None
    if override:
        normalized = override.strip().lower()
        if normalized not in ("type_a", "type_b", "hybrid", "auto"):
            raise HTTPException(
                status_code=400,
                detail="creator_type must be type_a, type_b, hybrid, or auto",
            )
        if normalized == "auto":
            override = None
    background_tasks.add_task(_run_fitfo_enrich_inline, creator_id, override)
    return {"status": "running", "creator_id": creator_id}


@router.post("/creators/{creator_id}/avatar", dependencies=[Depends(_admin_enabled)])
async def upload_creator_avatar(
    creator_id: str,
    file: UploadFile = File(...),
) -> dict[str, Any]:
    """Upload a JPEG/PNG/WebP from disk and set ``creators.avatar_url``."""
    try:
        raw = await file.read()
        if len(raw) > creator_library_db.AVATAR_MAX_UPLOAD_BYTES:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Photo must be smaller than 2.5 MB.",
            )
        public_url = creator_library_db.upload_creator_avatar_bytes(creator_id, raw)
        return creator_library_db.update_creator(
            creator_id,
            fields={"avatar_url": public_url},
        )
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to upload avatar: {exc}",
        ) from exc


# ─── workouts ───────────────────────────────────────────────────────────


@router.post(
    "/workouts/ingest",
    response_model=IngestResponse,
    dependencies=[Depends(_admin_enabled)],
)
async def ingest_workouts(
    body: IngestRequest, background_tasks: BackgroundTasks
) -> IngestResponse:
    """
    Insert a queued row per URL, then start processing. Returns immediately.

    Processing path:
    - Celery (when LIBRARY_USE_CELERY=1 and a broker is configured): one task
      per URL, fanned out across workers.
    - In-process (default): a single background task processes the batch with
      bounded concurrency, so ingestion works without a separate worker.
    """
    rows = creator_library_db.insert_queued_workouts(
        body.urls, creator_id=body.creator_id
    )
    ids = [row["id"] for row in rows]

    if _use_celery():
        enqueued = 0
        failed: list[str] = []
        for wid in ids:
            try:
                job_queue.enqueue_library_job(wid)
                enqueued += 1
            except job_queue.JobQueueError as exc:
                _log.warning("enqueue_library_job failed for %s: %s", wid, exc)
                failed.append(wid)
        # Anything the broker rejected still gets processed in-process so it
        # never sticks in `queued` forever.
        if failed:
            background_tasks.add_task(creator_library.process_library_batch, failed)
        return IngestResponse(
            queued=len(rows), enqueued=enqueued, mode="celery", items=rows
        )

    background_tasks.add_task(creator_library.process_library_batch, ids)
    return IngestResponse(
        queued=len(rows), enqueued=len(ids), mode="inline", items=rows
    )


@router.get("/workouts", dependencies=[Depends(_admin_enabled)])
async def list_workouts(
    processing_status: Optional[str] = None,
    approval_status: Optional[str] = None,
    creator_id: Optional[str] = None,
    limit: int = 100,
    offset: int = 0,
) -> dict[str, Any]:
    """
    List library workouts. `processing_status` / `approval_status` accept
    comma-separated lists. Includes aggregate status counts for the live
    progress header.
    """

    def _split(value: Optional[str]) -> Optional[list[str]]:
        if not value:
            return None
        parts = [s.strip() for s in value.split(",") if s.strip()]
        return parts or None

    items = creator_library_db.list_library_workouts(
        processing_status=_split(processing_status),
        approval_status=_split(approval_status),
        creator_id=creator_id,
        limit=max(1, min(limit, 200)),
        offset=max(0, offset),
    )
    return {
        "items": items,
        "counts": creator_library_db.status_counts(creator_id=creator_id),
        "limit": limit,
        "offset": offset,
    }


@router.get("/workouts/{workout_id}", dependencies=[Depends(_admin_enabled)])
async def get_workout(workout_id: str) -> dict[str, Any]:
    try:
        return creator_library_db.get_library_workout(workout_id)
    except RuntimeError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.post("/workouts/{workout_id}/review", dependencies=[Depends(_admin_enabled)])
async def review_workout(workout_id: str, body: ReviewRequest) -> dict[str, Any]:
    edits: dict[str, Any] = {}
    for field in (
        "title",
        "plan",
        "muscle_groups",
        "goals",
        "equipment",
        "thumbnail_url",
        "creator_id",
    ):
        value = getattr(body, field)
        if value is not None:
            edits[field] = value
    try:
        return creator_library_db.review_workout(
            workout_id,
            action=body.action,
            edits=edits or None,
            reviewer_notes=body.reviewer_notes,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.post(
    "/workouts/bulk-review",
    response_model=BulkReviewResponse,
    dependencies=[Depends(_admin_enabled)],
)
async def bulk_review_workouts(body: BulkReviewRequest) -> BulkReviewResponse:
    try:
        updated = creator_library_db.bulk_review_workouts(
            body.ids, action=body.action, reviewer_notes=body.reviewer_notes
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return BulkReviewResponse(updated=updated)


@router.post("/workouts/process-pending", dependencies=[Depends(_admin_enabled)])
async def process_pending(
    background_tasks: BackgroundTasks, include_failed: bool = False
) -> dict[str, Any]:
    """
    Kick off processing for rows stuck in `queued` (e.g. enqueued before a
    worker existed, or a broker hiccup). Optionally also reprocess `failed`.
    """
    statuses = ["queued"] + (["failed"] if include_failed else [])
    ids = creator_library_db.list_ids_by_processing_status(statuses)
    if not ids:
        return {"scheduled": 0, "mode": "inline"}

    if include_failed:
        for wid in ids:
            try:
                creator_library_db.requeue_workout(wid)
            except RuntimeError:
                pass

    if _use_celery():
        scheduled = 0
        failed: list[str] = []
        for wid in ids:
            try:
                job_queue.enqueue_library_job(wid)
                scheduled += 1
            except job_queue.JobQueueError:
                failed.append(wid)
        if failed:
            background_tasks.add_task(creator_library.process_library_batch, failed)
        return {"scheduled": len(ids), "mode": "celery"}

    background_tasks.add_task(creator_library.process_library_batch, ids)
    return {"scheduled": len(ids), "mode": "inline"}


@router.post("/workouts/{workout_id}/retry", dependencies=[Depends(_admin_enabled)])
async def retry_workout(
    workout_id: str, background_tasks: BackgroundTasks
) -> dict[str, Any]:
    """Reset a failed row to queued and reprocess it (Celery or in-process)."""
    try:
        row = creator_library_db.requeue_workout(workout_id)
    except RuntimeError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    if _use_celery():
        try:
            job_queue.enqueue_library_job(workout_id)
            return row
        except job_queue.JobQueueError as exc:
            _log.warning("retry enqueue failed for %s, running inline: %s", workout_id, exc)

    background_tasks.add_task(creator_library.process_library_batch, [workout_id])
    return row
