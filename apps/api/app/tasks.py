import asyncio

from app.celery_app import celery_app
from app.services import (
    creator_library,
    creator_pipeline,
    ingestion_pipeline,
    slideshow_pipeline,
)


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
    asyncio.run(
        creator_pipeline.sync_tiktok_creator_source(source_id, sync_run_id)
    )


@celery_app.task(name="process_content_item")
def process_content_item(content_item_id: str):
    asyncio.run(creator_pipeline.process_content_item(content_item_id))


@celery_app.task(name="test_task")
def test_task(x, y):
    return x + y
