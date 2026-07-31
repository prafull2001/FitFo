import os
from celery import Celery
from celery.schedules import crontab
from dotenv import load_dotenv

load_dotenv()


def _env(name: str) -> str | None:
    value = (os.getenv(name) or "").strip()
    return value or None


_default_queue = (os.getenv("CELERY_TASK_DEFAULT_QUEUE") or "imports").strip() or "imports"

celery_app = Celery(
    "fitfo",
    broker=_env("CELERY_BROKER_URL"),
    backend=_env("CELERY_RESULT_BACKEND"),
    include=["app.tasks"],
)

celery_app.conf.update(
    task_default_queue=_default_queue,
    task_routes={
        "run_ingestion_job": {"queue": _default_queue},
        "run_slideshow_job": {"queue": _default_queue},
        "run_library_ingest_job": {"queue": _default_queue},
        "sync_tiktok_creator_source": {"queue": _default_queue},
        "process_content_item": {"queue": _default_queue},
        "run_creator_brain_import": {"queue": _default_queue},
        "run_creator_brain_comments": {"queue": _default_queue},
        "regenerate_creator_brain": {"queue": _default_queue},
        "reap_stale_creator_brain_jobs": {"queue": _default_queue},
        "run_creator_brain_daily_batch": {"queue": _default_queue},
        "run_creator_brain_daily_cron": {"queue": _default_queue},
        "build_creator_brain_profile": {"queue": _default_queue},
        "run_creator_brain_single_video": {"queue": _default_queue},
        "run_creator_brain_announce_drafts": {"queue": _default_queue},
    },
    # Daily backfill + nightly stale-job reap. Celery beat runs these; the
    # cron task is idempotent per day thanks to the daily_quota_date check.
    beat_schedule={
        "creator-brain-daily-backfill": {
            "task": "run_creator_brain_daily_cron",
            # 09:00 UTC — after most creators have posted, before US morning.
            "schedule": crontab(hour=9, minute=0),
        },
        "creator-brain-reap-stale-jobs": {
            "task": "reap_stale_creator_brain_jobs",
            "schedule": crontab(hour="*/3", minute=15),
        },
    },
    task_serializer="json",
    accept_content=["json"],
    result_serializer="json",
    task_ignore_result=_env("CELERY_RESULT_BACKEND") is None,
    task_track_started=True,
    worker_prefetch_multiplier=1,
    task_acks_late=True,
    task_reject_on_worker_lost=True,
    broker_connection_retry_on_startup=True,
    broker_connection_timeout=5,
)
