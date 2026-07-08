"""Durable job storage: create, claim (SKIP LOCKED), progress, complete.

Jobs live in FitFo's own Postgres (`fitfo_planner_jobs`). The worker claims
one job at a time with `FOR UPDATE SKIP LOCKED` so multiple worker processes
(or API+worker in the same container under a process manager) never double-
process the same job, and a crashed worker never wedges the queue.
"""

import json
import logging
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from app.db import get_cursor

logger = logging.getLogger(__name__)


def _row_to_job(row) -> Dict[str, Any]:
    (
        id_, status, request, progress, result, errors,
        llm_calls_used, llm_calls_budget, idempotency_key,
        created_at, updated_at, claimed_at, completed_at,
    ) = row
    return {
        "id": id_,
        "status": status,
        "request": request,
        "progress": progress,
        "result": result,
        "errors": errors,
        "llm_calls_used": llm_calls_used,
        "llm_calls_budget": llm_calls_budget,
        "idempotency_key": idempotency_key,
        "created_at": created_at.isoformat() if created_at else None,
        "updated_at": updated_at.isoformat() if updated_at else None,
        "claimed_at": claimed_at.isoformat() if claimed_at else None,
        "completed_at": completed_at.isoformat() if completed_at else None,
    }


_SELECT_COLUMNS = """
    id, status, request, progress, result, errors,
    llm_calls_used, llm_calls_budget, idempotency_key,
    created_at, updated_at, claimed_at, completed_at
"""


def find_by_idempotency_key(key: str) -> Optional[Dict[str, Any]]:
    if not key:
        return None
    with get_cursor() as cur:
        cur.execute(
            f"SELECT {_SELECT_COLUMNS} FROM fitfo_planner_jobs WHERE idempotency_key = %s LIMIT 1",
            (key,),
        )
        row = cur.fetchone()
    return _row_to_job(row) if row else None


def create_job(request: Dict[str, Any], *, llm_calls_budget: int, idempotency_key: Optional[str] = None) -> Dict[str, Any]:
    if idempotency_key:
        existing = find_by_idempotency_key(idempotency_key)
        if existing:
            return existing

    job_id = str(uuid.uuid4())
    with get_cursor() as cur:
        cur.execute(
            """
            INSERT INTO fitfo_planner_jobs (id, status, request, progress, errors, llm_calls_budget, idempotency_key)
            VALUES (%s, 'queued', %s::jsonb, '{}'::jsonb, '[]'::jsonb, %s, %s)
            """,
            (job_id, json.dumps(request), llm_calls_budget, idempotency_key),
        )
    return get_job(job_id)


def get_job(job_id: str) -> Optional[Dict[str, Any]]:
    with get_cursor() as cur:
        cur.execute(f"SELECT {_SELECT_COLUMNS} FROM fitfo_planner_jobs WHERE id = %s", (job_id,))
        row = cur.fetchone()
    return _row_to_job(row) if row else None


def claim_next_job() -> Optional[Dict[str, Any]]:
    """Atomically claim the oldest queued job. Safe for concurrent workers."""
    with get_cursor() as cur:
        cur.execute(
            f"""
            UPDATE fitfo_planner_jobs
            SET status = 'running', claimed_at = NOW(), updated_at = NOW()
            WHERE id = (
                SELECT id FROM fitfo_planner_jobs
                WHERE status = 'queued'
                ORDER BY created_at ASC
                FOR UPDATE SKIP LOCKED
                LIMIT 1
            )
            RETURNING {_SELECT_COLUMNS}
            """
        )
        row = cur.fetchone()
    return _row_to_job(row) if row else None


def update_progress(job_id: str, progress: Dict[str, Any]) -> None:
    with get_cursor() as cur:
        cur.execute(
            "UPDATE fitfo_planner_jobs SET progress = %s::jsonb, updated_at = NOW() WHERE id = %s",
            (json.dumps(progress), job_id),
        )


def increment_llm_calls(job_id: str, n: int = 1) -> int:
    with get_cursor() as cur:
        cur.execute(
            """
            UPDATE fitfo_planner_jobs
            SET llm_calls_used = llm_calls_used + %s, updated_at = NOW()
            WHERE id = %s
            RETURNING llm_calls_used
            """,
            (n, job_id),
        )
        row = cur.fetchone()
    return row[0] if row else 0


def complete_job(
    job_id: str,
    *,
    status: str,
    result: Dict[str, Any],
    errors: List[Dict[str, Any]],
    progress: Dict[str, Any],
) -> None:
    assert status in ("completed", "partial", "failed")
    with get_cursor() as cur:
        cur.execute(
            """
            UPDATE fitfo_planner_jobs
            SET status = %s, result = %s::jsonb, errors = %s::jsonb,
                progress = %s::jsonb, updated_at = NOW(), completed_at = NOW()
            WHERE id = %s
            """,
            (status, json.dumps(result), json.dumps(errors), json.dumps(progress), job_id),
        )


def get_bucket_memo(fingerprint: str) -> Optional[List[Dict[str, Any]]]:
    with get_cursor() as cur:
        cur.execute(
            "SELECT recipes FROM fitfo_planner_bucket_memo WHERE fingerprint = %s AND expires_at > NOW()",
            (fingerprint,),
        )
        row = cur.fetchone()
    return row[0] if row else None


def put_bucket_memo(fingerprint: str, recipes: List[Dict[str, Any]], *, prompt_version: str, allowlist_version: str, ttl_hours: int) -> None:
    with get_cursor() as cur:
        cur.execute(
            """
            INSERT INTO fitfo_planner_bucket_memo (fingerprint, recipes, prompt_version, allowlist_version, expires_at)
            VALUES (%s, %s::jsonb, %s, %s, NOW() + (%s || ' hours')::interval)
            ON CONFLICT (fingerprint) DO UPDATE SET
                recipes = EXCLUDED.recipes,
                prompt_version = EXCLUDED.prompt_version,
                allowlist_version = EXCLUDED.allowlist_version,
                created_at = NOW(),
                expires_at = EXCLUDED.expires_at
            """,
            (fingerprint, json.dumps(recipes), prompt_version, allowlist_version, ttl_hours),
        )
