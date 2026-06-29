from __future__ import annotations

"""
Admin endpoints for the creator corpus.

Gated by the `CORPUS_ADMIN_ENABLED=1` env var. Without that flag every route
returns 503 — so deploying this code to production without flipping the env
var on cannot accidentally expose corpus admin actions. Auth-as-such is
deferred (Q3=skip); flip the dependency to a profile-allowlist check when
you're ready.
"""

import logging
import os
from typing import Any, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from pydantic import BaseModel, Field

from app.services import corpus_db, corpus_pipeline, creator_library_db


_log = logging.getLogger(__name__)

router = APIRouter(prefix="/admin/corpus", tags=["admin-corpus"])


def _admin_enabled() -> None:
    if (os.environ.get("CORPUS_ADMIN_ENABLED") or "").strip() != "1":
        raise HTTPException(
            status_code=503,
            detail="Corpus admin is disabled. Set CORPUS_ADMIN_ENABLED=1 to enable.",
        )


# ─── schemas ────────────────────────────────────────────────────────────


class IngestCreatorRequest(BaseModel):
    handle: str = Field(..., min_length=1, max_length=128)
    results_per_page: int = Field(100, ge=1, le=1000)
    run_full_pipeline: bool = Field(
        True, description="If false, only run discovery; later phases run on demand."
    )


class IngestByCreatorRequest(BaseModel):
    platform: str = Field(
        "tiktok",
        description="Social platform to scrape for the corpus: tiktok or instagram.",
    )
    tiktok_handle: Optional[str] = Field(
        None,
        max_length=256,
        description=(
            "TikTok handle or profile URL to scrape. If set, it's persisted to "
            "the creator before ingest; if omitted, the creator's stored handle "
            "is used."
        ),
    )
    instagram_handle: Optional[str] = Field(
        None,
        max_length=256,
        description=(
            "Instagram handle or profile URL to scrape. If set, it's persisted "
            "before ingest; if omitted, the creator's stored handle is used."
        ),
    )
    results_per_page: int = Field(100, ge=1, le=1000)
    run_full_pipeline: bool = Field(
        True, description="If false, only run discovery; later phases run on demand."
    )


class CoachCreator(BaseModel):
    creator_id: str
    display_name: Optional[str] = None
    coach_name: Optional[str] = None
    fitfo_handle: Optional[str] = None
    tiktok_handle: Optional[str] = None
    instagram_handle: Optional[str] = None
    sources: int = 0
    chunks: int = 0
    approved_chunks: int = 0


class CoachCreatorsResponse(BaseModel):
    items: list[CoachCreator]


class IngestCreatorResponse(BaseModel):
    creator_id: str
    status: Optional[str] = Field(
        None,
        description="When set to 'running', the full pipeline is executing in the background.",
    )
    discovered: int = 0
    new_sources: int = 0
    skipped_no_url: int = 0
    transcribed: Optional[int] = None
    chunks_inserted: Optional[int] = None
    chunks_tagged: Optional[int] = None
    chunks_embedded: Optional[int] = None


class ChunkReviewRequest(BaseModel):
    action: str = Field(..., description="approve | reject | needs_review")
    chunk_text: Optional[str] = None
    chunk_type: Optional[str] = None
    exercise: Optional[list[str]] = None
    muscle_group: Optional[list[str]] = None
    equipment: Optional[list[str]] = None
    goal: Optional[list[str]] = None
    reviewer_notes: Optional[str] = None


class BulkChunkReviewRequest(BaseModel):
    action: str = Field(..., description="approve | reject | needs_review")
    ids: list[str] = Field(..., min_length=1, max_length=2000)
    reviewer_notes: Optional[str] = None


class BulkChunkReviewResponse(BaseModel):
    updated: int


def _run_corpus_ingest_inline(
    creator_id: str,
    *,
    platform: str,
    results_per_page: int,
) -> None:
    """Threadpool entry point for the corpus background ingest task."""
    import asyncio

    try:
        asyncio.run(
            corpus_pipeline.run_full_pipeline_by_id(
                creator_id,
                platform=platform,
                results_per_page=results_per_page,
            )
        )
    except Exception:  # noqa: BLE001 - background task; just log, never crash worker
        _log.exception(
            "Corpus ingest failed for creator %s (%s)", creator_id, platform
        )


# ─── endpoints ──────────────────────────────────────────────────────────


@router.post(
    "/ingest-creator",
    response_model=IngestCreatorResponse,
    dependencies=[Depends(_admin_enabled)],
)
async def ingest_creator(body: IngestCreatorRequest) -> IngestCreatorResponse:
    """
    Run the corpus pipeline for a single creator handle.

    With `run_full_pipeline=true` (default) this is a long-running call —
    discovery + transcription + chunking + tagging + embedding all happen
    inline. Use the CLI for large crawls; this endpoint is meant for small
    incremental top-ups.
    """
    if body.run_full_pipeline:
        result = await corpus_pipeline.run_full_pipeline(
            body.handle, results_per_page=body.results_per_page
        )
        return IngestCreatorResponse(
            creator_id=result.discover.creator_id,
            discovered=result.discover.discovered,
            new_sources=result.discover.new_sources,
            skipped_no_url=result.discover.skipped_no_url,
            transcribed=result.transcribe.processed,
            chunks_inserted=result.chunk.chunks_inserted,
            chunks_tagged=result.tag.chunks_tagged,
            chunks_embedded=result.embed.chunks_embedded,
        )

    discover = await corpus_pipeline.discover_creator(
        body.handle, results_per_page=body.results_per_page
    )
    return IngestCreatorResponse(
        creator_id=discover.creator_id,
        discovered=discover.discovered,
        new_sources=discover.new_sources,
        skipped_no_url=discover.skipped_no_url,
    )


@router.get(
    "/creators",
    response_model=CoachCreatorsResponse,
    dependencies=[Depends(_admin_enabled)],
)
async def list_coach_creators() -> CoachCreatorsResponse:
    """
    Coach-linked creators for the ingest picker, with each one's current TikTok
    handle and corpus depth (sources / chunks / approved). Only coaches with a
    creator row appear — that's the set you're allowed to build a corpus for.
    """
    creators = creator_library_db.list_creators_with_counts()
    ids = [str(c["id"]) for c in creators if c.get("id")]
    counts = corpus_db.corpus_counts_by_creator(ids)

    items: list[CoachCreator] = []
    for creator in creators:
        cid = str(creator["id"])
        coach = corpus_db.get_coach_for_creator(cid)
        bucket = counts.get(cid, {})
        items.append(
            CoachCreator(
                creator_id=cid,
                display_name=creator.get("display_name"),
                coach_name=(coach or {}).get("name"),
                fitfo_handle=creator.get("handle"),
                tiktok_handle=corpus_pipeline.resolve_scrape_handle(creator) or None,
                instagram_handle=corpus_pipeline.resolve_instagram_scrape_handle(creator)
                or None,
                sources=bucket.get("sources", 0),
                chunks=bucket.get("chunks", 0),
                approved_chunks=bucket.get("approved_chunks", 0),
            )
        )
    return CoachCreatorsResponse(items=items)


@router.post(
    "/creators/{creator_id}/ingest",
    response_model=IngestCreatorResponse,
    dependencies=[Depends(_admin_enabled)],
)
async def ingest_creator_by_id(
    creator_id: str,
    body: IngestByCreatorRequest,
    background_tasks: BackgroundTasks,
) -> IngestCreatorResponse:
    """
    Build a coach's knowledge base from an existing creator row.

    Coach-first: the corpus must hang off a real coach. We refuse to ingest
    unless this creator is linked to a `coaching_coaches` row, so no floating
    creator ever accumulates content. The TikTok username to crawl is read from
    the creator row (`social_links.tiktok`, else `handle`); pass `tiktok_handle`
    to set/override it first (the FitFo slug is often not the TikTok username).
    """
    creator = corpus_db.get_creator_by_id(creator_id)
    if not creator:
        raise HTTPException(status_code=404, detail=f"creator {creator_id} not found")

    coach = corpus_db.get_coach_for_creator(creator_id)
    if not coach:
        raise HTTPException(
            status_code=409,
            detail=(
                "This creator isn't linked to a coach yet. Connect the coach "
                "first (Creators tab) before building their knowledge base."
            ),
        )

    if body.tiktok_handle and body.tiktok_handle.strip():
        try:
            corpus_db.set_creator_tiktok_handle(creator_id, body.tiktok_handle.strip())
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    if body.instagram_handle and body.instagram_handle.strip():
        try:
            corpus_db.set_creator_instagram_handle(
                creator_id, body.instagram_handle.strip()
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    platform = (body.platform or "tiktok").strip().lower()
    if platform not in {"tiktok", "instagram"}:
        raise HTTPException(status_code=400, detail="platform must be tiktok or instagram")

    try:
        if body.run_full_pipeline:
            background_tasks.add_task(
                _run_corpus_ingest_inline,
                creator_id,
                platform=platform,
                results_per_page=body.results_per_page,
            )
            return IngestCreatorResponse(
                creator_id=creator_id,
                status="running",
            )

        discover = await corpus_pipeline.discover_creator_by_id(
            creator_id, platform=platform, results_per_page=body.results_per_page
        )
        return IngestCreatorResponse(
            creator_id=discover.creator_id,
            discovered=discover.discovered,
            new_sources=discover.new_sources,
            skipped_no_url=discover.skipped_no_url,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/chunks", dependencies=[Depends(_admin_enabled)])
async def list_chunks(
    status: str = "pending",
    limit: int = 50,
    offset: int = 0,
) -> dict[str, Any]:
    """
    List chunks awaiting review. `status` accepts a comma-separated list:
      ?status=pending,needs_review
    """
    raw = [s.strip() for s in (status or "").split(",") if s.strip()]
    if not raw:
        raw = ["pending"]
    rows = corpus_db.list_chunks_by_status(raw, limit=max(1, min(limit, 200)), offset=max(0, offset))
    return {"items": rows, "limit": limit, "offset": offset}


@router.post(
    "/chunks/bulk-review",
    response_model=BulkChunkReviewResponse,
    dependencies=[Depends(_admin_enabled)],
)
async def bulk_review_chunks(body: BulkChunkReviewRequest) -> BulkChunkReviewResponse:
    """
    Apply one review action to many chunks at once. Used by the
    "Approve all visible" / "Reject all visible" buttons in the admin UI.
    """
    try:
        updated = corpus_db.bulk_review_chunks(
            body.ids,
            action=body.action,
            reviewer_notes=body.reviewer_notes,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return BulkChunkReviewResponse(updated=updated)


@router.post("/chunks/{chunk_id}/review", dependencies=[Depends(_admin_enabled)])
async def review_chunk(chunk_id: str, body: ChunkReviewRequest) -> dict[str, Any]:
    edits: dict[str, Any] = {}
    if body.chunk_text is not None:
        edits["chunk_text"] = body.chunk_text
    if body.chunk_type is not None:
        edits["chunk_type"] = body.chunk_type
    if body.exercise is not None:
        edits["exercise"] = body.exercise
    if body.muscle_group is not None:
        edits["muscle_group"] = body.muscle_group
    if body.equipment is not None:
        edits["equipment"] = body.equipment
    if body.goal is not None:
        edits["goal"] = body.goal
    try:
        result = corpus_db.review_chunk(
            chunk_id,
            action=body.action,
            edits=edits or None,
            reviewer_notes=body.reviewer_notes,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return result


@router.get("/sources", dependencies=[Depends(_admin_enabled)])
async def list_sources(
    creator_id: Optional[str] = None,
    processed_status: Optional[str] = None,
    limit: int = 100,
) -> dict[str, Any]:
    rows = corpus_db.list_content_sources(
        creator_id=creator_id,
        processed_status=processed_status,
        limit=max(1, min(limit, 500)),
    )
    return {"items": rows}


@router.get("/sources/{source_id}", dependencies=[Depends(_admin_enabled)])
async def get_source(source_id: str) -> dict[str, Any]:
    try:
        source = corpus_db.get_content_source(source_id)
    except RuntimeError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    chunks = corpus_db.list_chunks_for_source(source_id)
    return {"source": source, "chunks": chunks}
