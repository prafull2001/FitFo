"""Creator Brain import endpoints — start a scrape, poll its progress.

The start endpoint does four cheap things and returns: validate access, check
for an in-flight import, insert a job row, queue a Celery task. It never waits
for the scrape, so an import that takes hours is unaffected by the browser
closing or the request timing out.

Access control: every route resolves the caller's coach record and refuses any
creator_id that is not linked to it. A coach can only ever touch their own
creator, which is what keeps corpora compartmentalized end to end — the
retrieval RPC then filters by the same creator_id.
"""

from __future__ import annotations

import logging
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.services import (
    coaching_creator_brain,
    corpus_db,
    creator_brain_jobs_db as jobs_db,
)
from app.services.coaching_auth import require_coach
from app.services.coaching_db import SupabaseNotConfiguredError

_LOG = logging.getLogger(__name__)

router = APIRouter(prefix="/creators", tags=["creator-brain-import"])


class StartImportRequest(BaseModel):
    tiktok_handle: Optional[str] = Field(default=None, max_length=120)
    # 'brain_videos' (default) or 'brain_comments'
    job_type: str = Field(default=jobs_db.JOB_TYPE_VIDEOS, max_length=32)


def _require_creator_access(coach: Dict[str, Any], creator_id: str) -> str:
    """Confirm this coach owns this creator. Raises 403/404 otherwise.

    Deliberately returns 404 for a creator that exists but isn't theirs — a
    403 would confirm the id is real.
    """
    linked = str(coach.get("creator_id") or "").strip()
    if linked and linked == str(creator_id).strip():
        return linked

    # Fall back to the reverse lookup for coaches whose row predates the link.
    try:
        owner = corpus_db.get_coach_for_creator(creator_id)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=503, detail="creator_lookup_failed") from exc
    if owner and str(owner.get("id")) == str(coach.get("id")):
        return str(creator_id)

    _LOG.warning(
        "creator access denied coach=%s creator=%s", coach.get("id"), creator_id
    )
    raise HTTPException(status_code=404, detail="creator_not_found")


def _job_payload(job: Dict[str, Any]) -> Dict[str, Any]:
    """Everything the dashboard needs to render a progress line."""
    stats = job.get("stats") if isinstance(job.get("stats"), dict) else {}
    return {
        "job_id": str(job.get("id") or ""),
        "creator_id": str(job.get("creator_id") or ""),
        "platform": job.get("platform"),
        "job_type": job.get("job_type"),
        "status": job.get("status"),
        "current_stage": job.get("current_stage"),
        "videos_discovered": int(job.get("videos_discovered") or 0),
        "videos_skipped": int(job.get("videos_skipped") or 0),
        # Duplicate skips for this run (same counter as videos_skipped; also in stats).
        "videos_duplicates": int(
            stats.get("duplicates")
            if stats.get("duplicates") is not None
            else (job.get("videos_skipped") or 0)
        ),
        "videos_processed": int(job.get("videos_processed") or 0),
        "videos_failed": int(job.get("videos_failed") or 0),
        "progress_percent": int(job.get("progress_percent") or 0),
        "error_message": job.get("error_message"),
        "started_at": job.get("started_at"),
        "completed_at": job.get("completed_at"),
        "created_at": job.get("created_at"),
        "stats": stats,
        "is_active": str(job.get("status")) in jobs_db.ACTIVE_JOB_STATUSES,
    }


@router.post("/{creator_id}/brain/import", status_code=202)
def start_import(
    creator_id: str,
    body: StartImportRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Queue a background import. Returns immediately with the job id.

    If an import is already running for this creator, that job is returned with
    ``created: false`` instead of starting a second scrape.
    """
    _require_creator_access(coach, creator_id)

    job_type = (body.job_type or jobs_db.JOB_TYPE_VIDEOS).strip()
    if job_type not in (jobs_db.JOB_TYPE_VIDEOS, jobs_db.JOB_TYPE_COMMENTS):
        raise HTTPException(status_code=422, detail="invalid_job_type")

    handle = (
        (body.tiktok_handle or "").strip()
        or coaching_creator_brain.default_handle(coach)
        or ""
    ).lstrip("@")
    if not handle:
        raise HTTPException(status_code=422, detail="tiktok_handle_required")

    try:
        job, created = jobs_db.claim_import_job(
            creator_id,
            job_type=job_type,
            requested_by=str(coach.get("id") or "") or None,
        )
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        _LOG.exception("failed to claim creator brain import job creator=%s", creator_id)
        raise HTTPException(status_code=503, detail="import_unavailable") from exc

    if not created:
        # Idempotent by design: a double-click returns the running job.
        return {"created": False, "job": _job_payload(job)}

    job_id = str(job["id"])
    try:
        if job_type == jobs_db.JOB_TYPE_COMMENTS:
            from app.tasks import run_creator_brain_comments

            run_creator_brain_comments.delay(job_id, handle)
        else:
            from app.tasks import run_creator_brain_import

            run_creator_brain_import.delay(job_id, handle, str(coach.get("id") or "") or None)
    except Exception as exc:  # noqa: BLE001
        # Broker unreachable — release the job so the active-import index
        # doesn't wedge this creator forever.
        jobs_db.fail_job(job_id, f"queue_failed: {exc}")
        _LOG.exception("failed to queue creator brain import job=%s", job_id)
        raise HTTPException(status_code=503, detail="queue_unavailable") from exc

    refreshed = jobs_db.get_job(job_id) or job
    return {"created": True, "job": _job_payload(refreshed)}


@router.get("/{creator_id}/brain/import/{job_id}")
def get_import_status(
    creator_id: str,
    job_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Poll one import job. The dashboard hits this on an interval."""
    _require_creator_access(coach, creator_id)

    job = jobs_db.get_job(job_id)
    if not job or str(job.get("creator_id")) != str(creator_id):
        raise HTTPException(status_code=404, detail="job_not_found")

    payload = _job_payload(job)
    try:
        payload["corpus"] = jobs_db.video_counts(creator_id)
    except Exception:  # noqa: BLE001 — counts are decoration
        payload["corpus"] = None
    return payload


@router.get("/{creator_id}/brain/import")
def get_active_import(
    creator_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """The creator's in-flight import, if any. Lets the UI resume polling."""
    _require_creator_access(coach, creator_id)

    videos = jobs_db.active_job(creator_id, job_type=jobs_db.JOB_TYPE_VIDEOS)
    comments = jobs_db.active_job(creator_id, job_type=jobs_db.JOB_TYPE_COMMENTS)
    return {
        "videos": _job_payload(videos) if videos else None,
        "comments": _job_payload(comments) if comments else None,
        "corpus": jobs_db.video_counts(creator_id),
    }


class DebugVideoRequest(BaseModel):
    video_url: str = Field(..., min_length=8, max_length=500)
    include_comments: bool = True
    # Optional question to sanity-check the agent's voice on this video.
    test_question: Optional[str] = Field(default=None, max_length=500)


class AskRequest(BaseModel):
    question: str = Field(..., min_length=2, max_length=1000)
    verify: bool = True


@router.post("/{creator_id}/brain/debug-video")
async def debug_single_video(
    creator_id: str,
    body: DebugVideoRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Run ONE video through the whole pipeline and report every stage.

    Synchronous on purpose — this is the "prove the pipeline works before
    scaling to 300 videos" path, and its whole value is seeing the per-stage
    output inline. Takes 30-90s.
    """
    _require_creator_access(coach, creator_id)
    from app.services import creator_brain_single_video

    try:
        return await creator_brain_single_video.run_single_video(
            creator_id=creator_id,
            video_url=body.video_url,
            coach_id=str(coach.get("id") or "") or None,
            include_comments=body.include_comments,
            test_question=body.test_question,
        )
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        _LOG.exception("single-video debug run failed creator=%s", creator_id)
        raise HTTPException(status_code=500, detail=f"debug_run_failed: {exc}") from exc


@router.get("/{creator_id}/brain/profile")
def get_brain_profile(
    creator_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """The creator's distilled philosophy + voice model."""
    _require_creator_access(coach, creator_id)
    from app.services import creator_brain_profile

    profile = creator_brain_profile.get_profile(creator_id)
    return {
        "creator_id": creator_id,
        "profile": profile,
        "has_knowledge": bool((profile or {}).get("knowledge")),
        "has_tone": bool((profile or {}).get("tone")),
    }


@router.post("/{creator_id}/brain/profile/build", status_code=202)
def build_brain_profile(
    creator_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Rebuild philosophy + tone from the corpus. No scraping."""
    _require_creator_access(coach, creator_id)
    try:
        from app.tasks import build_creator_brain_profile

        build_creator_brain_profile.delay(
            creator_id, str(coach.get("id") or "") or None, None
        )
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=503, detail="queue_unavailable") from exc
    return {"queued": True, "creator_id": creator_id}


@router.post("/{creator_id}/brain/ask")
async def ask_brain(
    creator_id: str,
    body: AskRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Answer a question as the creator, grounded in their own content."""
    _require_creator_access(coach, creator_id)
    from app.services import creator_brain_agent

    try:
        return await creator_brain_agent.answer(
            creator_id=creator_id,
            question=body.question,
            coach_id=str(coach.get("id") or "") or None,
            verify=body.verify,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        _LOG.exception("brain answer failed creator=%s", creator_id)
        raise HTTPException(status_code=500, detail="answer_failed") from exc


@router.get("/{creator_id}/brain/faqs")
def get_audience_faqs(
    creator_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """What the audience keeps asking. Audience signal, not creator belief."""
    _require_creator_access(coach, creator_id)
    from app.services.supabase_db import get_supabase

    rows = (
        get_supabase()
        .table("creator_audience_faqs")
        .select("*")
        .eq("creator_id", creator_id)
        .order("ask_count", desc=True)
        .limit(50)
        .execute()
        .data
        or []
    )
    return {"creator_id": creator_id, "faqs": rows}


@router.post("/{creator_id}/brain/backfill/run", status_code=202)
def run_backfill_now(
    creator_id: str,
    body: StartImportRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Trigger today's batch immediately instead of waiting for the cron."""
    _require_creator_access(coach, creator_id)
    handle = (
        (body.tiktok_handle or "").strip()
        or coaching_creator_brain.default_handle(coach)
        or ""
    ).lstrip("@")
    if not handle:
        raise HTTPException(status_code=422, detail="tiktok_handle_required")
    try:
        from app.tasks import run_creator_brain_daily_batch

        run_creator_brain_daily_batch.delay(
            creator_id, handle, str(coach.get("id") or "") or None
        )
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=503, detail="queue_unavailable") from exc
    return {"queued": True, "creator_id": creator_id, "handle": handle}


@router.get("/{creator_id}/brain/backfill")
def get_backfill_state(
    creator_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Checkpoint + remaining daily quota, for the dashboard."""
    _require_creator_access(coach, creator_id)
    from app.services import creator_brain_backfill

    checkpoint = creator_brain_backfill.load_checkpoint(creator_id)
    return {
        "creator_id": creator_id,
        "checkpoint": checkpoint,
        "daily_cap": creator_brain_backfill.daily_video_cap(),
        "corpus": jobs_db.video_counts(creator_id),
    }


@router.post("/{creator_id}/brain/regenerate", status_code=202)
def regenerate_brain(
    creator_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Rebuild sections from the existing corpus — no scraping.

    Cheap enough to run after a prompt or model change, and it proves the brain
    is reproducible from the corpus rather than from a one-shot scrape.
    """
    _require_creator_access(coach, creator_id)
    try:
        from app.tasks import regenerate_creator_brain

        regenerate_creator_brain.delay(creator_id, str(coach.get("id") or "") or None, None)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=503, detail="queue_unavailable") from exc
    return {"queued": True, "creator_id": creator_id}
