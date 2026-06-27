from __future__ import annotations

import importlib
import os
from typing import Literal


ImportMediaType = Literal["video", "slideshow"]


class JobQueueError(RuntimeError):
    pass


class JobQueueNotConfiguredError(JobQueueError):
    pass


def _broker_url() -> str | None:
    value = (os.environ.get("CELERY_BROKER_URL") or "").strip()
    return value or None


def pipeline_uses_celery() -> bool:
    """Use Celery for creator pipeline jobs only when explicitly enabled.

    Without this, sync + per-video processing run in-process (BackgroundTasks)
    so local dev and small deploys work without a separate worker. Production
    can set PIPELINE_USE_CELERY=1 alongside a running Celery worker.
    """
    if (os.environ.get("PIPELINE_USE_CELERY") or "").strip() != "1":
        return False
    return _broker_url() is not None


def enqueue_import_job(
    *,
    job_id: str,
    source_url: str,
    media_type: ImportMediaType,
) -> str:
    """Publish an import job to Celery and return the Celery task id.

    The mobile app tracks progress through Supabase, not Celery results, so
    enqueueing should fail quickly when Redis/Valkey is unavailable. A slow
    publish retry here would put the API back on the critical path.
    """
    if _broker_url() is None:
        raise JobQueueNotConfiguredError("CELERY_BROKER_URL is not configured")

    try:
        tasks = importlib.import_module("app.tasks")
    except ModuleNotFoundError as exc:
        if exc.name != "celery":
            raise
        raise JobQueueNotConfiguredError(
            "Celery is not installed. Install requirements.txt and restart the API."
        ) from exc

    task = (
        tasks.run_slideshow_job
        if media_type == "slideshow"
        else tasks.run_ingestion_job
    )

    try:
        result = task.apply_async(args=[job_id, source_url], retry=False)
    except Exception as exc:  # noqa: BLE001 - broker errors vary by transport
        raise JobQueueError("Import queue is unavailable") from exc

    task_id = getattr(result, "id", None)
    return str(task_id or "")


def enqueue_library_job(library_workout_id: str) -> str:
    """Publish an admin library ingestion job to Celery and return the task id.

    Mirrors `enqueue_import_job`: progress is tracked in Postgres
    (library_workouts.processing_status), so this fails fast when the broker is
    unavailable rather than retrying on the request path.
    """
    if _broker_url() is None:
        raise JobQueueNotConfiguredError("CELERY_BROKER_URL is not configured")

    try:
        tasks = importlib.import_module("app.tasks")
    except ModuleNotFoundError as exc:
        if exc.name != "celery":
            raise
        raise JobQueueNotConfiguredError(
            "Celery is not installed. Install requirements.txt and restart the API."
        ) from exc

    try:
        result = tasks.run_library_ingest_job.apply_async(
            args=[library_workout_id], retry=False
        )
    except Exception as exc:  # noqa: BLE001 - broker errors vary by transport
        raise JobQueueError("Import queue is unavailable") from exc

    task_id = getattr(result, "id", None)
    return str(task_id or "")


def _load_tasks_module():
    """Import app.tasks, mapping a missing-celery error to a friendly one."""
    try:
        return importlib.import_module("app.tasks")
    except ModuleNotFoundError as exc:
        if exc.name != "celery":
            raise
        raise JobQueueNotConfiguredError(
            "Celery is not installed. Install requirements.txt and restart the API."
        ) from exc


def enqueue_creator_sync(*, source_id: str, sync_run_id: str) -> str:
    """Publish a creator TikTok sync job to Celery and return the task id.

    Progress is tracked in Postgres (creator_sync_runs), so this fails fast when
    the broker is unavailable instead of retrying on the request path.
    """
    if _broker_url() is None:
        raise JobQueueNotConfiguredError("CELERY_BROKER_URL is not configured")

    tasks = _load_tasks_module()
    try:
        result = tasks.sync_tiktok_creator_source.apply_async(
            args=[source_id, sync_run_id], retry=False
        )
    except Exception as exc:  # noqa: BLE001 - broker errors vary by transport
        raise JobQueueError("Import queue is unavailable") from exc

    return str(getattr(result, "id", None) or "")


def enqueue_process_content_item(content_item_id: str) -> str:
    """Publish a per-video processing job to Celery and return the task id.

    Progress is tracked in Postgres (content_items.current_stage); fails fast
    when the broker is unavailable.
    """
    if _broker_url() is None:
        raise JobQueueNotConfiguredError("CELERY_BROKER_URL is not configured")

    tasks = _load_tasks_module()
    try:
        result = tasks.process_content_item.apply_async(
            args=[content_item_id], retry=False
        )
    except Exception as exc:  # noqa: BLE001 - broker errors vary by transport
        raise JobQueueError("Import queue is unavailable") from exc

    return str(getattr(result, "id", None) or "")
