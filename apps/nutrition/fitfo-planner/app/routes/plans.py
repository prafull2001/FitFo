"""POST /fitfo/v1/plans + job status/result.

/plans is async: the request returns a job_id immediately, a worker (in this
process or a separate one — see RUN_WORKER_INPROCESS) fills the skeleton in
the background, and the caller polls status/result.
"""

import logging

from fastapi import APIRouter, Depends, HTTPException

from app import jobs
from app.auth import require_api_key
from app.config import MAX_CLIENTS_PER_JOB, MAX_LLM_CALLS_PER_JOB
from app.goals import GoalsPolicyMismatch, resolve_client_targets
from app.schemas import JobProgress, JobResultResponse, JobStatusResponse, PlansAcceptedResponse, PlansRequest

logger = logging.getLogger(__name__)
router = APIRouter()


@router.post("/fitfo/v1/plans", response_model=PlansAcceptedResponse, status_code=202)
def submit_plan(req: PlansRequest, _identity: str = Depends(require_api_key)) -> PlansAcceptedResponse:
    if len(req.clients) > MAX_CLIENTS_PER_JOB:
        raise HTTPException(
            status_code=400,
            detail=f"Too many clients in one request ({len(req.clients)}); split into batches of {MAX_CLIENTS_PER_JOB} or fewer.",
        )

    # Front-door goals-policy gate: refuse silent drift before we ever queue
    # a job, rather than discovering the mismatch mid-processing.
    mismatches = []
    for client in req.clients:
        try:
            resolve_client_targets(client)
        except GoalsPolicyMismatch as exc:
            mismatches.append(str(exc))
    if mismatches:
        raise HTTPException(status_code=400, detail={"error": "goals_policy_mismatch", "clients": mismatches})

    job = jobs.create_job(
        req.model_dump(mode="json"),
        llm_calls_budget=MAX_LLM_CALLS_PER_JOB,
        idempotency_key=req.idempotency_key,
    )
    return PlansAcceptedResponse(job_id=job["id"], status=job["status"])


@router.get("/fitfo/v1/plans/jobs/{job_id}", response_model=JobStatusResponse)
def get_job_status(job_id: str, _identity: str = Depends(require_api_key)) -> JobStatusResponse:
    job = jobs.get_job(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="job not found")
    progress = job.get("progress") or {}
    return JobStatusResponse(
        job_id=job["id"],
        status=job["status"],
        progress=JobProgress(
            total_clients=progress.get("total_clients", 0),
            completed_clients=progress.get("completed_clients", 0),
            total_buckets=progress.get("total_buckets", 0),
            completed_buckets=progress.get("completed_buckets", 0),
            llm_calls_used=progress.get("llm_calls_used", job.get("llm_calls_used", 0)),
            llm_calls_budget=progress.get("llm_calls_budget", job.get("llm_calls_budget", 0)),
        ),
        created_at=job["created_at"],
        updated_at=job["updated_at"],
        completed_at=job.get("completed_at"),
    )


@router.get("/fitfo/v1/plans/jobs/{job_id}/result", response_model=JobResultResponse)
def get_job_result(job_id: str, _identity: str = Depends(require_api_key)) -> JobResultResponse:
    job = jobs.get_job(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="job not found")
    if job["status"] in ("queued", "running"):
        raise HTTPException(status_code=409, detail=f"job is still {job['status']}; poll GET .../jobs/{job_id} first")

    result = job.get("result") or {}
    return JobResultResponse(
        job_id=job["id"],
        status=job["status"],
        clients=result.get("clients", []),
        errors=job.get("errors") or [],
    )
