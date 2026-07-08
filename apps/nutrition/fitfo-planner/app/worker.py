"""Worker loop: claim -> process -> persist. Runs standalone or in-process.

Standalone (separate container/process, recommended for anything beyond
light load):

    python -m app.worker

In-process (single-container deploys, default — see RUN_WORKER_INPROCESS):
started as a background thread from app/main.py at startup.
"""

import logging
import threading
import time

from app import db, jobs
from app.config import MAX_LLM_CALLS_PER_JOB, WORKER_POLL_INTERVAL_SECONDS
from app.plan_worker import run_plans_job

logger = logging.getLogger(__name__)

_stop_event = threading.Event()


def _memo_get(fingerprint: str):
    try:
        return jobs.get_bucket_memo(fingerprint)
    except Exception:
        logger.exception("bucket memo lookup failed for %s", fingerprint)
        return None


def _memo_put(fingerprint: str, recipes, **kwargs):
    try:
        jobs.put_bucket_memo(fingerprint, recipes, **kwargs)
    except Exception:
        logger.exception("bucket memo write failed for %s", fingerprint)


def process_one_job(job: dict) -> None:
    job_id = job["id"]
    budget = job.get("llm_calls_budget") or MAX_LLM_CALLS_PER_JOB

    def on_progress(progress: dict) -> None:
        try:
            jobs.update_progress(job_id, progress)
        except Exception:
            logger.exception("progress update failed for job %s", job_id)

    try:
        outcome = run_plans_job(
            job["request"],
            llm_calls_budget=budget,
            memo_get=_memo_get,
            memo_put=_memo_put,
            progress_cb=on_progress,
        )
        jobs.complete_job(
            job_id,
            status=outcome.status,
            result={"clients": outcome.clients},
            errors=outcome.errors,
            progress={
                "total_clients": len(job["request"].get("clients", [])),
                "llm_calls_used": outcome.llm_calls_used,
                "llm_calls_budget": budget,
            },
        )
        logger.info("job %s finished status=%s clients=%d errors=%d", job_id, outcome.status, len(outcome.clients), len(outcome.errors))
    except Exception as exc:
        logger.exception("job %s crashed", job_id)
        jobs.complete_job(
            job_id,
            status="failed",
            result={"clients": []},
            errors=[{"stage": "worker", "detail": str(exc)}],
            progress={},
        )


def run_forever(poll_interval: float = None, stop_event: threading.Event = None) -> None:
    stop_event = stop_event or _stop_event
    poll_interval = poll_interval if poll_interval is not None else WORKER_POLL_INTERVAL_SECONDS
    logger.info("fitfo-planner worker starting (poll_interval=%.1fs)", poll_interval)
    while not stop_event.is_set():
        try:
            job = jobs.claim_next_job()
        except Exception:
            logger.exception("job claim failed; backing off")
            job = None

        if job is None:
            stop_event.wait(poll_interval)
            continue

        process_one_job(job)


def start_in_process_thread() -> threading.Thread:
    thread = threading.Thread(target=run_forever, name="fitfo-planner-worker", daemon=True)
    thread.start()
    return thread


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s [%(name)s] %(message)s")
    db.migrate()
    run_forever()
