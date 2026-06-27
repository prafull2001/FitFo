from __future__ import annotations

"""
Creator data-ingestion orchestrator (V1).

Two Celery-driven entry points:

  sync_tiktok_creator_source(source_id, sync_run_id)
      Scrape-ONLY. Crawls one creator's TikTok profile via Apify, upserts
      content_items (de-duped by external video id), and enqueues per-video
      processing for *new* videos only. Never downloads/transcribes here.

  process_content_item(content_item_id)
      Sequential per-video processing. Advances content_items.current_stage
      through the pipeline so the dashboard feels alive:
        asset_downloading -> asset_stored -> transcribing -> classifying
        -> extracting_knowledge -> generating_content -> needs_review

This is intentionally split so the scrape job stays cheap and fast while the
heavy per-video work fans out across workers.
"""

import logging
import os
from typing import Any, Optional

import httpx

from app.services import (
    apify_instagram_profile,
    apify_reel,
    apify_tiktok,
    apify_tiktok_profile,
    llm_json,
    pipeline_db,
    transcribe_only,
    whisper,
)
from app.services.supabase_db import upload_bytes_to_storage
from app.services.tiktok_url import verify_video_via_oembed


_log = logging.getLogger(__name__)

PLATFORM_TIKTOK = "tiktok"
PLATFORM_INSTAGRAM = "instagram"


class CreatorPipelineError(RuntimeError):
    pass


# ─── apify item mapping ─────────────────────────────────────────────────────


def _first_int(item: dict[str, Any], *keys: str) -> Optional[int]:
    for key in keys:
        value = item.get(key)
        if isinstance(value, bool):
            continue
        if isinstance(value, (int, float)):
            return int(value)
        if isinstance(value, str) and value.strip().isdigit():
            return int(value.strip())
    return None


def _extract_hashtags(item: dict[str, Any]) -> list[str]:
    raw = item.get("hashtags")
    tags: list[str] = []
    if isinstance(raw, list):
        for entry in raw:
            if isinstance(entry, dict):
                name = entry.get("name") or entry.get("title")
            else:
                name = entry
            if isinstance(name, str) and name.strip():
                tags.append(name.strip().lstrip("#").lower())
    # De-dupe preserving order.
    return list(dict.fromkeys(tags))


def _extract_music(item: dict[str, Any]) -> Optional[dict[str, Any]]:
    music = item.get("musicMeta") or item.get("music")
    if isinstance(music, dict):
        return {
            k: music.get(k)
            for k in ("musicName", "musicAuthor", "musicId", "musicOriginal")
            if music.get(k) is not None
        } or None
    return None


def _extract_posted_at(item: dict[str, Any]) -> Optional[str]:
    iso = item.get("createTimeISO")
    if isinstance(iso, str) and iso.strip():
        return iso.strip()
    epoch = item.get("createTime")
    if isinstance(epoch, (int, float)) and epoch > 0:
        from datetime import datetime, timezone

        return datetime.fromtimestamp(int(epoch), tz=timezone.utc).isoformat()
    return None


def _extract_thumbnail(item: dict[str, Any]) -> Optional[str]:
    video_meta = item.get("videoMeta")
    if isinstance(video_meta, dict):
        for key in (
            "coverUrl",
            "originalCoverUrl",
            "dynamicCover",
            "originCover",
            "cover",
        ):
            value = video_meta.get(key)
            if isinstance(value, str) and value.startswith("http"):
                return value
    for key in ("covers", "cover", "dynamicCover", "originCover"):
        value = item.get(key)
        if isinstance(value, str) and value.startswith("http"):
            return value
    return None


async def _resolve_thumbnail_source(
    *,
    platform: str,
    page_url: Optional[str],
    scraped_url: Optional[str],
    raw_json: Any,
    stored_url: Optional[str],
) -> Optional[str]:
    """Pick the best thumbnail URL to download. Prefer fresh scrape data."""
    if isinstance(scraped_url, str) and scraped_url.startswith("http"):
        return scraped_url
    if platform == PLATFORM_TIKTOK and page_url:
        ok, _, _, preview = await verify_video_via_oembed(page_url)
        if ok and preview:
            thumb = preview.get("thumbnail_url")
            if isinstance(thumb, str) and thumb.startswith("http"):
                return thumb
    if isinstance(raw_json, dict):
        if platform == PLATFORM_INSTAGRAM:
            thumb = apify_instagram_profile.pick_thumbnail(raw_json)
        else:
            thumb = _extract_thumbnail(raw_json)
        if isinstance(thumb, str) and thumb.startswith("http"):
            return thumb
    if isinstance(stored_url, str) and stored_url.startswith("http"):
        return stored_url
    return None


async def persist_content_thumbnail(
    content_item_id: str,
    remote_url: Optional[str],
) -> bool:
    """Download a cover image and store it in Supabase for stable admin URLs."""
    if not remote_url or not remote_url.startswith("http"):
        return False
    headers = {
        "User-Agent": (
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
            "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36"
        ),
        "Accept": "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
    }
    try:
        async with httpx.AsyncClient(
            timeout=httpx.Timeout(30.0, connect=10.0),
            follow_redirects=True,
            headers=headers,
        ) as client:
            resp = await client.get(remote_url)
            resp.raise_for_status()
            data = resp.content
            content_type = (
                resp.headers.get("content-type", "image/jpeg").split(";")[0].strip()
            )
    except Exception as exc:  # noqa: BLE001 - best-effort poster fetch
        _log.warning(
            "[creator-pipeline] thumbnail download failed item=%s: %s",
            content_item_id,
            exc,
        )
        return False

    if len(data) < 128 or not content_type.startswith("image/"):
        return False

    ext = "jpg"
    if "webp" in content_type:
        ext = "webp"
    elif "png" in content_type:
        ext = "png"

    storage_path = f"pipeline/{content_item_id}/thumbnail.{ext}"
    bucket = (os.environ.get("SUPABASE_STORAGE_BUCKET") or "raw-media").strip()
    try:
        upload_bytes_to_storage(
            bucket=bucket,
            path=storage_path,
            content=data,
            content_type=content_type,
            upsert=True,
        )
        pipeline_db.upsert_thumbnail_asset(
            content_item_id=content_item_id,
            storage_path=storage_path,
            source_url=remote_url,
            byte_size=len(data),
        )
    except Exception as exc:  # noqa: BLE001
        _log.warning(
            "[creator-pipeline] thumbnail upload failed item=%s: %s",
            content_item_id,
            exc,
        )
        return False
    return True


async def refresh_content_item_thumbnail(item: dict[str, Any]) -> bool:
    """Resolve and persist a thumbnail for one scraped video row."""
    platform = str(item.get("platform") or PLATFORM_TIKTOK).strip().lower()
    remote = await _resolve_thumbnail_source(
        platform=platform,
        page_url=item.get("url"),
        scraped_url=None,
        raw_json=item.get("raw_json"),
        stored_url=item.get("thumbnail_url"),
    )
    if not remote:
        return False
    return await persist_content_thumbnail(str(item["id"]), remote)


async def refresh_creator_thumbnails(creator_id: str) -> dict[str, int]:
    """Backfill stored thumbnails for all videos on a creator."""
    items = pipeline_db.list_content_items(creator_id, limit=500)
    stored = pipeline_db.list_thumbnail_assets_for_items(
        [str(i["id"]) for i in items]
    )
    attempted = 0
    saved = 0
    for item in items:
        if str(item["id"]) in stored:
            continue
        attempted += 1
        if await refresh_content_item_thumbnail(item):
            saved += 1
    return {"attempted": attempted, "saved": saved, "skipped": len(stored)}


async def _persist_item_thumbnail_after_upsert(
    row: dict[str, Any],
    fields: dict[str, Any],
) -> None:
    platform = str(row.get("platform") or PLATFORM_TIKTOK).strip().lower()
    remote = await _resolve_thumbnail_source(
        platform=platform,
        page_url=fields.get("url") or row.get("url"),
        scraped_url=fields.get("thumbnail_url"),
        raw_json=fields.get("raw_json") or row.get("raw_json"),
        stored_url=row.get("thumbnail_url"),
    )
    await persist_content_thumbnail(str(row["id"]), remote)


def _map_item_fields(item: dict[str, Any], video_url: Optional[str]) -> dict[str, Any]:
    """Map a raw Apify profile item to content_items metadata columns."""
    return {
        "url": video_url,
        "caption": apify_tiktok_profile.pick_caption(item),
        "posted_at": _extract_posted_at(item),
        "thumbnail_url": _extract_thumbnail(item),
        "view_count": _first_int(item, "playCount", "viewCount"),
        "like_count": _first_int(item, "diggCount", "likeCount"),
        "comment_count": _first_int(item, "commentCount"),
        "share_count": _first_int(item, "shareCount"),
        "favorite_count": _first_int(item, "collectCount", "favoriteCount"),
        "hashtags": _extract_hashtags(item),
        "music_metadata": _extract_music(item),
        "raw_json": item,
    }


# ─── scrape job ─────────────────────────────────────────────────────────────


def _map_instagram_item_fields(
    item: dict[str, Any], post_url: Optional[str]
) -> dict[str, Any]:
    posted_at = apify_instagram_profile.pick_posted_at(item)
    if posted_at and posted_at.isdigit():
        from datetime import datetime, timezone

        posted_at = datetime.fromtimestamp(int(posted_at), tz=timezone.utc).isoformat()
    return {
        "url": post_url,
        "caption": apify_instagram_profile.pick_caption(item),
        "posted_at": posted_at,
        "thumbnail_url": apify_instagram_profile.pick_thumbnail(item),
        "view_count": _first_int(item, "videoViewCount", "viewCount", "playCount"),
        "like_count": _first_int(item, "likesCount", "likeCount", "likes"),
        "comment_count": _first_int(item, "commentsCount", "commentCount", "comments"),
        "share_count": None,
        "favorite_count": None,
        "hashtags": _extract_hashtags(item),
        "music_metadata": None,
        "raw_json": item,
    }


async def sync_creator_source(source_id: str, sync_run_id: str) -> None:
    """Scrape one creator source and queue processing for new videos."""
    source = pipeline_db.get_source(source_id)
    if source is None:
        raise CreatorPipelineError(f"Source {source_id} not found")
    platform = str(source.get("platform") or PLATFORM_TIKTOK).strip().lower()
    if platform == PLATFORM_INSTAGRAM:
        await sync_instagram_creator_source(source_id, sync_run_id)
    else:
        await sync_tiktok_creator_source(source_id, sync_run_id)


async def sync_tiktok_creator_source(source_id: str, sync_run_id: str) -> None:
    """Scrape one creator's TikTok profile and queue processing for new videos."""
    source = pipeline_db.get_source(source_id)
    if source is None:
        pipeline_db.update_sync_run(
            sync_run_id,
            status="failed",
            current_stage="failed",
            error_message=f"Source {source_id} not found",
        )
        raise CreatorPipelineError(f"Source {source_id} not found")

    run = pipeline_db.get_sync_run(sync_run_id) or {}
    mode = str(run.get("mode") or "recent")
    limit = 200 if mode == "backfill" else 30

    creator_id = str(source["creator_id"])
    handle = str(source["source_value"])

    pipeline_db.update_sync_run(
        sync_run_id,
        status="running",
        current_stage="scraping",
        started_at=pipeline_db._utc_now_iso(),
    )

    try:
        items = await apify_tiktok_profile.fetch_profile_videos(
            handle, results_per_page=limit
        )
    except Exception as exc:  # noqa: BLE001 - surface any Apify failure on the run
        pipeline_db.update_sync_run(
            sync_run_id,
            status="failed",
            current_stage="failed",
            error_message=f"Apify scrape failed: {exc}"[:500],
            completed_at=pipeline_db._utc_now_iso(),
        )
        raise CreatorPipelineError(str(exc)) from exc

    pipeline_db.update_sync_run(
        sync_run_id, current_stage="saving_metadata", items_found=len(items)
    )

    created = 0
    updated = 0
    for item in items:
        external_id = apify_tiktok_profile.pick_video_id(item)
        video_url = apify_tiktok_profile.pick_video_url(item)
        if not external_id:
            continue
        fields = _map_item_fields(item, video_url)
        row, is_new = pipeline_db.upsert_content_item(
            creator_id=creator_id,
            source_id=source_id,
            platform=PLATFORM_TIKTOK,
            external_id=external_id,
            fields=fields,
        )
        await _persist_item_thumbnail_after_upsert(row, fields)
        if is_new:
            created += 1
        else:
            updated += 1

    pipeline_db.update_sync_run(
        sync_run_id,
        current_stage="saving_metadata",
        items_created=created,
        items_updated=updated,
    )

    # Scrape-only: new videos land as `discovered` and are NOT processed here.
    # Post-ingestion steps (transcribe / classify / generate) are chosen
    # separately once ingestion is reviewed.

    pipeline_db.mark_source_synced(
        source_id, backfill_completed=True if mode == "backfill" else None
    )
    pipeline_db.update_sync_run(
        sync_run_id,
        status="completed",
        current_stage="completed",
        completed_at=pipeline_db._utc_now_iso(),
    )
    _log.info(
        "[creator-pipeline] tiktok sync done handle=%s found=%d new=%d updated=%d (scrape-only)",
        handle,
        len(items),
        created,
        updated,
    )


async def sync_instagram_creator_source(source_id: str, sync_run_id: str) -> None:
    """Scrape one creator's Instagram profile and queue processing for new reels."""
    source = pipeline_db.get_source(source_id)
    if source is None:
        pipeline_db.update_sync_run(
            sync_run_id,
            status="failed",
            current_stage="failed",
            error_message=f"Source {source_id} not found",
        )
        raise CreatorPipelineError(f"Source {source_id} not found")

    run = pipeline_db.get_sync_run(sync_run_id) or {}
    mode = str(run.get("mode") or "recent")
    limit = 200 if mode == "backfill" else 30

    creator_id = str(source["creator_id"])
    handle = str(source["source_value"])

    pipeline_db.update_sync_run(
        sync_run_id,
        status="running",
        current_stage="scraping",
        started_at=pipeline_db._utc_now_iso(),
    )

    try:
        items = await apify_instagram_profile.fetch_profile_posts(
            handle, results_limit=limit
        )
    except Exception as exc:  # noqa: BLE001
        pipeline_db.update_sync_run(
            sync_run_id,
            status="failed",
            current_stage="failed",
            error_message=f"Apify scrape failed: {exc}"[:500],
            completed_at=pipeline_db._utc_now_iso(),
        )
        raise CreatorPipelineError(str(exc)) from exc

    video_items = [item for item in items if apify_instagram_profile.is_video_post(item)]

    pipeline_db.update_sync_run(
        sync_run_id, current_stage="saving_metadata", items_found=len(video_items)
    )

    created = 0
    updated = 0
    for item in video_items:
        external_id = apify_instagram_profile.pick_post_id(item)
        post_url = apify_instagram_profile.pick_post_url(item)
        if not external_id or not post_url:
            continue
        fields = _map_instagram_item_fields(item, post_url)
        row, is_new = pipeline_db.upsert_content_item(
            creator_id=creator_id,
            source_id=source_id,
            platform=PLATFORM_INSTAGRAM,
            external_id=external_id,
            fields=fields,
        )
        await _persist_item_thumbnail_after_upsert(row, fields)
        if is_new:
            created += 1
        else:
            updated += 1

    pipeline_db.update_sync_run(
        sync_run_id,
        current_stage="saving_metadata",
        items_created=created,
        items_updated=updated,
    )

    # Scrape-only: new reels land as `discovered` and are NOT processed here.
    # Post-ingestion steps (transcribe / classify / generate) are chosen
    # separately once ingestion is reviewed.

    pipeline_db.mark_source_synced(
        source_id, backfill_completed=True if mode == "backfill" else None
    )
    pipeline_db.update_sync_run(
        sync_run_id,
        status="completed",
        current_stage="completed",
        completed_at=pipeline_db._utc_now_iso(),
    )
    _log.info(
        "[creator-pipeline] instagram sync done handle=%s found=%d new=%d updated=%d (scrape-only)",
        handle,
        len(video_items),
        created,
        updated,
    )


# ─── per-video processing ───────────────────────────────────────────────────


async def process_content_item(content_item_id: str) -> None:
    """Run one video through the sequential pipeline to needs_review."""
    item = pipeline_db.get_content_item(content_item_id)
    if item is None:
        raise CreatorPipelineError(f"Content item {content_item_id} not found")

    creator_id = str(item["creator_id"])
    platform = str(item.get("platform") or PLATFORM_TIKTOK).strip().lower()
    source_url = item.get("url")
    caption = item.get("caption") or ""

    # Reprocess: clear any prior drafts so we don't pile up duplicates.
    pipeline_db.delete_generated_for_item(content_item_id)

    try:
        # 1. asset download (resolve a playable URL via Apify; we don't persist
        #    raw bytes — transcribe_only re-resolves for the actual download).
        _stage(content_item_id, "asset_downloading", status="processing")
        download_url = await _resolve_download_url(source_url, platform=platform)
        pipeline_db.add_content_asset(
            content_item_id=content_item_id, kind="video", source_url=download_url
        )
        _stage(content_item_id, "asset_stored")

        # 2. transcribe (reuse the corpus transcript-only flow).
        transcript = ""
        if source_url:
            with _job(content_item_id, "transcribing"):
                _stage(content_item_id, "transcribing")
                if platform == PLATFORM_INSTAGRAM:
                    transcript = await _transcribe_instagram_url(source_url)
                else:
                    result = await transcribe_only.transcribe_tiktok_url(source_url)
                    transcript = (result.text or "").strip()
        else:
            _stage(content_item_id, "transcribing")

        # 3. classify.
        with _job(content_item_id, "classifying"):
            _stage(content_item_id, "classifying")
            classification = await _classify(transcript, caption)

        # 4. extract knowledge.
        with _job(content_item_id, "extracting_knowledge"):
            _stage(content_item_id, "extracting_knowledge")
            knowledge = await _extract_knowledge(transcript, caption)

        # 5. generate content into the review queue.
        with _job(content_item_id, "generating_content"):
            _stage(content_item_id, "generating_content")
            await _generate_and_store(
                content_item_id=content_item_id,
                creator_id=creator_id,
                transcript=transcript,
                caption=caption,
                classification=classification,
                knowledge=knowledge,
            )

        _stage(content_item_id, "needs_review", status="needs_review", error="")
        _log.info("[creator-pipeline] processed item=%s", content_item_id)
    except Exception as exc:  # noqa: BLE001 - any failure parks the item
        _log.warning(
            "[creator-pipeline] processing failed item=%s: %s", content_item_id, exc
        )
        pipeline_db.set_item_stage(
            content_item_id,
            stage="failed",
            status="failed",
            error=str(exc)[:500],
        )
        raise


def _stage(
    content_item_id: str,
    stage: str,
    *,
    status: Optional[str] = None,
    error: Optional[str] = None,
) -> None:
    pipeline_db.set_item_stage(
        content_item_id, stage=stage, status=status, error=error
    )


class _job:
    """Context manager that records a content_processing_jobs row for a stage."""

    def __init__(self, content_item_id: str, stage: str) -> None:
        self.content_item_id = content_item_id
        self.stage = stage
        self.job_id: Optional[str] = None

    def __enter__(self) -> "_job":
        row = pipeline_db.create_processing_job(
            content_item_id=self.content_item_id, stage=self.stage
        )
        self.job_id = str(row["id"])
        return self

    def __exit__(self, exc_type, exc, tb) -> bool:
        if self.job_id is None:
            return False
        if exc is None:
            pipeline_db.finish_processing_job(self.job_id, status="completed")
        else:
            pipeline_db.finish_processing_job(
                self.job_id, status="failed", error_message=str(exc)[:500]
            )
        return False  # never suppress; the caller's try/except parks the item


async def _resolve_download_url(
    source_url: Optional[str], *, platform: str = PLATFORM_TIKTOK
) -> Optional[str]:
    if not source_url:
        return None
    try:
        if platform == PLATFORM_INSTAGRAM:
            item = await apify_reel.fetch_reel(source_url)
            return apify_reel.pick_video_url(item)
        apify_item = await apify_tiktok.fetch_post(source_url)
        return apify_tiktok.pick_download_url(apify_item)
    except Exception as exc:  # noqa: BLE001 - best-effort asset pointer
        _log.info("[creator-pipeline] asset resolve failed for %s: %s", source_url, exc)
        return None


async def _transcribe_instagram_url(source_url: str) -> str:
    """Download an Instagram reel and return a Whisper transcript."""
    import tempfile
    from pathlib import Path

    from app.services.ingestion_pipeline import _extract_audio_ffmpeg, has_audio_stream

    cleaned = (source_url or "").strip()
    if not cleaned:
        return ""

    item = await apify_reel.fetch_reel(cleaned)
    download_url = apify_reel.pick_video_url(item)

    with tempfile.TemporaryDirectory() as tmp:
        video_path = Path(tmp) / "video.mp4"
        audio_path = Path(tmp) / "audio.mp3"
        await transcribe_only._download_to_file(download_url, video_path)
        if not has_audio_stream(video_path):
            return ""
        _extract_audio_ffmpeg(video_path, audio_path)
        result = await whisper.transcribe_file(audio_path)
        return (result.get("text") or "").strip()


# ─── LLM helpers ────────────────────────────────────────────────────────────


async def _chat_json(
    system_prompt: str, user_payload: dict[str, Any], *, label: str
) -> dict[str, Any]:
    """One JSON-mode chat completion with shared retry policy. Returns {} on a
    non-200 final response or unparseable body so the pipeline degrades instead
    of dying on a single bad LLM call. Delegates to the shared `llm_json` helper."""
    return await llm_json.chat_json(
        system_prompt, user_payload, label=f"creator_pipeline:{label}"
    )


_CLASSIFY_SYSTEM = """\
You classify a fitness creator's short-form video for a content pipeline.
Return ONLY JSON: {"is_training_content": bool, "content_type": str, \
"primary_topic": str, "summary": str}. content_type is one of \
"workout", "exercise_tip", "nutrition", "mindset", "qna", "promo", "other". \
Keep summary to one sentence."""

_EXTRACT_SYSTEM = """\
You extract structured training knowledge from a fitness creator's video \
transcript and caption. Return ONLY JSON: {"exercises": [{"name": str, \
"target_muscles": [str], "cues": [str]}], "key_points": [str], \
"faq_pairs": [{"question": str, "answer": str}]}. Use only what is supported \
by the transcript/caption; return empty arrays when nothing applies."""

_GENERATE_SYSTEM = """\
You turn one fitness creator's video into draft content for an admin review \
queue. Write in the creator's voice based on the transcript and caption. \
Return ONLY JSON with this shape:
{
  "workout_draft": {"title": str, "summary": str, "blocks": [{"name": str, \
"sets": str, "reps": str, "notes": str}]} | null,
  "community_posts": [{"title": str, "body": str}],
  "exercise_cues": [{"exercise": str, "cue": str}],
  "faq_answers": [{"question": str, "answer": str}],
  "sales_post": {"title": str, "body": str} | null
}
Only produce a workout_draft when the video describes a workout or exercises. \
Produce 1-3 community_posts. Keep everything concise and usable as-is."""


async def _classify(transcript: str, caption: str) -> dict[str, Any]:
    return await _chat_json(
        _CLASSIFY_SYSTEM,
        {"transcript": transcript[:6000], "caption": caption[:1000]},
        label="classify",
    )


async def _extract_knowledge(transcript: str, caption: str) -> dict[str, Any]:
    return await _chat_json(
        _EXTRACT_SYSTEM,
        {"transcript": transcript[:6000], "caption": caption[:1000]},
        label="extract",
    )


async def _generate_and_store(
    *,
    content_item_id: str,
    creator_id: str,
    transcript: str,
    caption: str,
    classification: dict[str, Any],
    knowledge: dict[str, Any],
) -> None:
    bundle = await _chat_json(
        _GENERATE_SYSTEM,
        {
            "transcript": transcript[:6000],
            "caption": caption[:1000],
            "classification": classification,
            "knowledge": knowledge,
        },
        label="generate",
    )

    def _store(kind: str, title: Optional[str], body: dict[str, Any]) -> None:
        pipeline_db.insert_generated_content(
            content_item_id=content_item_id,
            creator_id=creator_id,
            kind=kind,
            title=title,
            body=body,
        )

    workout = bundle.get("workout_draft")
    if isinstance(workout, dict) and (workout.get("blocks") or workout.get("summary")):
        _store("workout_draft", workout.get("title"), workout)

    for post in bundle.get("community_posts") or []:
        if isinstance(post, dict) and (post.get("body") or post.get("title")):
            _store("community_post", post.get("title"), post)

    for cue in bundle.get("exercise_cues") or []:
        if isinstance(cue, dict) and cue.get("cue"):
            _store("exercise_cue", cue.get("exercise"), cue)

    for faq in bundle.get("faq_answers") or []:
        if isinstance(faq, dict) and faq.get("answer"):
            _store("faq_answer", faq.get("question"), faq)

    sales = bundle.get("sales_post")
    if isinstance(sales, dict) and sales.get("body"):
        _store("sales_post", sales.get("title"), sales)
