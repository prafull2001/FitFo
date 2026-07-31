import asyncio
import logging

from app.celery_app import celery_app
from app.services import (
    creator_library,
    creator_pipeline,
    ingestion_pipeline,
    slideshow_pipeline,
)

_log = logging.getLogger(__name__)


@celery_app.task(name="run_ingestion_job")
def run_ingestion_job(job_id: str, source_url: str):
    asyncio.run(
        ingestion_pipeline.run_ingestion_job(
            job_id,
            source_url,
        )
    )


@celery_app.task(name="run_library_ingest_job")
def run_library_ingest_job(library_workout_id: str):
    asyncio.run(creator_library.process_library_workout(library_workout_id))


@celery_app.task(name="run_slideshow_job")
def run_slideshow_job(job_id: str, source_url: str):
    asyncio.run(
        slideshow_pipeline.run_slideshow_job(
            job_id,
            source_url,
        )
    )


@celery_app.task(name="sync_tiktok_creator_source")
def sync_tiktok_creator_source(source_id: str, sync_run_id: str):
    asyncio.run(creator_pipeline.sync_creator_source(source_id, sync_run_id))


@celery_app.task(name="process_content_item")
def process_content_item(content_item_id: str):
    asyncio.run(creator_pipeline.process_content_item(content_item_id))


# ── Creator Brain ────────────────────────────────────────────────────────
# Long-running (hours for a first backfill). autoretry_for + exponential
# backoff covers transient Apify / OpenAI / Supabase failures; every stage is
# idempotent, so a retry resumes rather than redoing finished work.


@celery_app.task(
    name="run_creator_brain_import",
    bind=True,
    autoretry_for=(Exception,),
    retry_backoff=30,
    retry_backoff_max=900,
    retry_jitter=True,
    max_retries=4,
)
def run_creator_brain_import(self, job_id: str, handle: str, coach_id: str | None = None):
    from app.services import creator_brain_ingest, creator_brain_jobs_db

    creator_brain_jobs_db.update_job(job_id, celery_task_id=self.request.id)
    try:
        return asyncio.run(
            creator_brain_ingest.run_video_import(
                job_id, handle=handle, coach_id=coach_id
            )
        )
    except Exception as exc:
        # Out of retries: close the job so the partial unique index stops
        # blocking the creator's next import.
        if self.request.retries >= self.max_retries:
            _log.exception("creator brain import exhausted retries job_id=%s", job_id)
            creator_brain_jobs_db.fail_job(job_id, f"import_failed: {exc}")
            return "failed"
        raise


@celery_app.task(
    name="run_creator_brain_comments",
    bind=True,
    autoretry_for=(Exception,),
    retry_backoff=30,
    retry_backoff_max=900,
    retry_jitter=True,
    max_retries=3,
)
def run_creator_brain_comments(self, job_id: str, handle: str):
    from app.services import creator_brain_comments, creator_brain_jobs_db

    creator_brain_jobs_db.update_job(job_id, celery_task_id=self.request.id)
    try:
        return asyncio.run(
            creator_brain_comments.run_comment_import(job_id, creator_handle=handle)
        )
    except Exception as exc:
        if self.request.retries >= self.max_retries:
            _log.exception("creator brain comments exhausted retries job_id=%s", job_id)
            creator_brain_jobs_db.fail_job(job_id, f"comment_import_failed: {exc}")
            return "failed"
        raise


@celery_app.task(name="regenerate_creator_brain")
def regenerate_creator_brain(creator_id: str, coach_id: str | None = None, handle: str | None = None):
    """Rebuild the brain from the corpus alone — no scraping."""
    from app.services import coaching_creator_brain

    return asyncio.run(
        coaching_creator_brain.generate_from_corpus(
            creator_id=creator_id, coach_id=coach_id, handle=handle
        )
    )


@celery_app.task(
    name="run_creator_brain_daily_batch",
    bind=True,
    autoretry_for=(Exception,),
    retry_backoff=60,
    retry_backoff_max=1800,
    retry_jitter=True,
    max_retries=3,
)
def run_creator_brain_daily_batch(self, creator_id: str, handle: str, coach_id: str | None = None):
    """One creator's daily 100-video batch.

    Safe to retry: the checkpoint only advances after a batch completes, so a
    retry re-reads the same window and dedupe absorbs it.
    """
    from app.services import creator_brain_backfill

    return asyncio.run(
        creator_brain_backfill.run_daily_batch(
            creator_id=creator_id, handle=handle, coach_id=coach_id
        )
    )


@celery_app.task(name="run_creator_brain_daily_cron")
def run_creator_brain_daily_cron(max_creators: int = 25):
    """Fan the daily batch out across every creator that's due."""
    from app.services import creator_brain_backfill

    return asyncio.run(creator_brain_backfill.run_daily_cron(max_creators=max_creators))


@celery_app.task(name="build_creator_brain_profile")
def build_creator_brain_profile(creator_id: str, coach_id: str | None = None, handle: str | None = None):
    """Rebuild philosophy + tone from the corpus."""
    from app.services import creator_brain_profile

    return asyncio.run(
        creator_brain_profile.build_profile(
            creator_id=creator_id, coach_id=coach_id, handle=handle
        )
    )


@celery_app.task(name="run_creator_brain_single_video")
def run_creator_brain_single_video(
    creator_id: str,
    video_url: str,
    coach_id: str | None = None,
    test_question: str | None = None,
):
    from app.services import creator_brain_single_video

    return asyncio.run(
        creator_brain_single_video.run_single_video(
            creator_id=creator_id,
            video_url=video_url,
            coach_id=coach_id,
            test_question=test_question,
        )
    )


@celery_app.task(
    name="run_creator_brain_announce_drafts",
    bind=True,
    autoretry_for=(Exception,),
    retry_backoff=30,
    retry_backoff_max=600,
    retry_jitter=True,
    max_retries=2,
)
def run_creator_brain_announce_drafts(
    self,
    coach_id: str,
    handle: str,
    limit: int = 3,
    force_latest: bool = False,
):
    """Async: draft up to 3 announcement posts from recent scraped TikToks."""
    from app.services import creator_brain_announce

    return asyncio.run(
        creator_brain_announce.sync_announce_drafts_from_recent(
            coach_id=coach_id,
            handle=handle,
            limit=limit,
            force_latest=force_latest,
        )
    )


@celery_app.task(name="reap_stale_creator_brain_jobs")
def reap_stale_creator_brain_jobs(older_than_minutes: int = 180):
    from app.services import creator_brain_jobs_db

    return creator_brain_jobs_db.reap_stale_jobs(older_than_minutes=older_than_minutes)


@celery_app.task(name="test_task")
def test_task(x, y):
    return x + y
