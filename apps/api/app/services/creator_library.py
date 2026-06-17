from __future__ import annotations

"""
Admin creator-library ingestion orchestrator.

A dedicated, batch-friendly pipeline that turns a pasted creator video link
into a reviewable, tagged workout. It deliberately reuses the proven low-level
helpers from `ingestion_pipeline` (download, audio extraction, transcription,
frame OCR, parsing, poster grab) but does NOT touch the per-user
`ingestion_jobs` / `workouts` tables — admin library rows live in
`library_workouts` and a Celery worker drives them through their own
`processing_status` lifecycle.

Entry point: `process_library_workout(workout_id)` — one call per video,
fanned out across Celery workers so an admin can paste ~50 links and watch the
batch fill in. One bad URL fails its own row and never blocks the rest.
"""

import asyncio
import logging
import os
import tempfile
from pathlib import Path
from typing import Any, Optional

from app.services import (
    apify_reel,
    creator_library_db,
    frame_ocr,
    supabase_db,
    tagging,
    tikwm,
    url_detection,
    whisper,
    workout_parser,
)
from app.services.ingestion_pipeline import (
    _bucket,
    _download_to_file,
    _extract_audio_ffmpeg,
    _read_bytes,
    _run_ffmpeg,
    has_audio_stream,
)

_log = logging.getLogger(__name__)


class CreatorLibraryError(RuntimeError):
    pass


# ─── resolve + download ──────────────────────────────────────────────────


def _tiktok_video_id(tikwm_json: dict[str, Any], source_url: str) -> str:
    data = tikwm_json.get("data") if isinstance(tikwm_json, dict) else None
    if isinstance(data, dict):
        for key in ("id", "aweme_id", "video_id"):
            value = data.get(key)
            if value:
                return str(value)
    return source_url  # last-resort idempotency key


def _instagram_video_id(item: dict[str, Any], source_url: str) -> str:
    if isinstance(item, dict):
        for key in ("shortCode", "shortcode", "id", "code"):
            value = item.get(key)
            if value:
                return str(value)
    return source_url


async def _resolve_and_download(
    source_url: str,
    platform: str,
    video_path: Path,
) -> dict[str, Any]:
    """
    Resolve the link via the platform scraper, download the video to
    `video_path`, and return the bits the rest of the pipeline needs:
    platform_video_id, caption, owner handle, and provider_meta.
    """
    if platform == "instagram":
        item = await apify_reel.fetch_reel(source_url)
        download_url = apify_reel.pick_video_url(item)
        caption = apify_reel.pick_caption(item)
        owner = apify_reel.pick_owner_username(item)
        provider_meta = {
            "provider": "apify_instagram_reel",
            "source_type": "instagram",
            "apify": item,
            "caption": caption,
            "owner_username": owner,
        }
        platform_video_id = _instagram_video_id(item, source_url)
    else:
        tikwm_json = await tikwm.resolve_tiktok_url(source_url)
        download_url = tikwm.pick_download_url(tikwm_json)
        data = tikwm_json.get("data") if isinstance(tikwm_json, dict) else {}
        caption = ""
        owner = None
        if isinstance(data, dict):
            caption = str(data.get("title") or data.get("desc") or "").strip()
            author = data.get("author")
            if isinstance(author, dict):
                owner = author.get("unique_id") or author.get("uniqueId")
        provider_meta = {
            "provider": "tikwm",
            "source_type": "tiktok",
            "tikwm": tikwm_json,
            "caption": caption,
            "owner_username": owner,
        }
        platform_video_id = _tiktok_video_id(tikwm_json, source_url)

    await _download_to_file(download_url, video_path)
    provider_meta["downloaded"] = {"video_bytes": video_path.stat().st_size}
    return {
        "platform_video_id": platform_video_id,
        "caption": caption or "",
        "owner_username": owner,
        "provider_meta": provider_meta,
    }


# ─── thumbnail ───────────────────────────────────────────────────────────


def _grab_and_upload_poster(workout_id: str, video_path: Path) -> Optional[str]:
    """
    Grab a jpeg poster frame and upload it to the raw-media bucket. Returns the
    storage path (the API signs it on read) or None on best-effort failure.
    """
    poster_path = video_path.parent / "_fitfo_library_poster.jpg"
    storage_path = f"library/{workout_id}/poster.jpg"
    cmd = [
        "ffmpeg", "-y", "-ss", "0.5", "-i", str(video_path),
        "-vf", "scale=720:-2", "-vframes", "1", "-q:v", "4", str(poster_path),
    ]
    try:
        _run_ffmpeg(cmd, output_path=poster_path, error_prefix="ffmpeg poster grab failed")
        supabase_db.upload_bytes_to_storage(
            bucket=_bucket(),
            path=storage_path,
            content=_read_bytes(poster_path),
            content_type="image/jpeg",
            upsert=True,
        )
    except Exception as exc:  # noqa: BLE001 - thumbnail is best-effort
        _log.warning("[library:%s] poster_skipped reason=%s", workout_id, exc)
        return None
    return storage_path


# ─── tagging ─────────────────────────────────────────────────────────────


async def tag_workout(
    plan: dict[str, Any],
    *,
    transcript: str,
    caption: str,
) -> dict[str, list[str]]:
    """
    Derive muscle_groups / goals / equipment for the whole workout. Reuses the
    locked-taxonomy LLM tagger (`tagging.tag_chunks`) by handing it one blob of
    evidence, then unions in the muscle groups the parser already inferred so
    we never lose a parser-confident tag. Soft-fails to parser values.
    """
    parser_muscles = [
        m for m in (plan.get("muscle_groups") or []) if m in tagging.MUSCLE_GROUPS
    ]
    exercise_names = []
    for block in plan.get("blocks") or []:
        if isinstance(block, dict):
            for ex in block.get("exercises") or []:
                if isinstance(ex, dict) and ex.get("name"):
                    exercise_names.append(str(ex["name"]))

    evidence = "\n".join(
        part
        for part in [
            str(plan.get("title") or ""),
            ", ".join(exercise_names),
            (transcript or "")[:2000],
            (caption or "")[:500],
        ]
        if part.strip()
    )

    muscle_groups = list(parser_muscles)
    goals: list[str] = []
    equipment: list[str] = []
    if evidence.strip():
        try:
            tags = await tagging.tag_chunks([evidence])
            if tags:
                tag = tags[0]
                for m in tag.muscle_group:
                    if m not in muscle_groups:
                        muscle_groups.append(m)
                goals = tag.goal
                equipment = tag.equipment
        except Exception as exc:  # noqa: BLE001 - tagging is non-fatal
            _log.warning("[library] tag_workout failed, using parser values: %s", exc)

    # Parser equipment (free-text) as a fallback / supplement.
    for eq in plan.get("equipment") or []:
        if isinstance(eq, str) and eq.strip().lower() not in equipment:
            equipment.append(eq.strip().lower())

    return {
        "muscle_groups": muscle_groups,
        "goals": goals,
        "equipment": equipment,
    }


# ─── orchestrator ────────────────────────────────────────────────────────


async def process_library_workout(workout_id: str) -> None:
    """
    Run the full pipeline for one queued library workout, advancing
    processing_status as it goes. Any failure is captured on the row
    (processing_status='failed' + error) so the batch keeps moving.
    """
    try:
        row = creator_library_db.get_library_workout(workout_id)
    except Exception:
        _log.exception("[library:%s] could not load row", workout_id)
        return

    source_url = str(row.get("source_url") or "").strip()
    try:
        creator_library_db.update_processing(workout_id, processing_status="fetching")

        normalized, platform = url_detection.assert_valid_source_url(source_url)

        with tempfile.TemporaryDirectory(prefix="fitfo_library_") as d:
            tmp = Path(d)
            video_path = tmp / "video.mp4"
            audio_path = tmp / "audio.mp3"

            resolved = await _resolve_and_download(normalized, platform, video_path)
            platform_video_id = resolved["platform_video_id"]
            caption = resolved["caption"]
            provider_meta = resolved["provider_meta"]

            # Idempotency: if this exact video already lives in the library under
            # a different row, fail this duplicate cleanly rather than double-insert.
            existing = creator_library_db.find_by_platform_video_id(
                platform, platform_video_id
            )
            if existing and existing.get("id") != workout_id:
                creator_library_db.update_processing(
                    workout_id,
                    processing_status="failed",
                    error="Duplicate of an already-ingested video",
                    platform_video_id=None,
                )
                return

            creator_library_db.update_processing(
                workout_id,
                platform_video_id=platform_video_id,
                caption=caption,
                provider_meta=provider_meta,
            )

            # Thumbnail (best-effort, before the long transcription step).
            thumbnail_path = _grab_and_upload_poster(workout_id, video_path)

            # Transcription (non-fatal: caption/OCR can still carry the workout).
            transcript_text = ""
            try:
                if has_audio_stream(video_path):
                    creator_library_db.update_processing(
                        workout_id, processing_status="transcribing"
                    )
                    _extract_audio_ffmpeg(video_path, audio_path)
                    result = await whisper.transcribe_file(audio_path)
                    transcript_text = result.get("text", "") or ""
            except Exception as exc:  # noqa: BLE001 - transcription is non-fatal
                _log.warning("[library:%s] transcription_failed: %s", workout_id, exc)

            # On-screen text (best-effort).
            on_screen_text = ""
            try:
                ocr = await frame_ocr.extract_on_screen_text_from_video(video_path)
                on_screen_text = ocr.text or ""
            except Exception as exc:  # noqa: BLE001 - OCR is additive
                _log.warning("[library:%s] ocr_failed: %s", workout_id, exc)

            # Parse → workout plan.
            creator_library_db.update_processing(workout_id, processing_status="parsing")
            plan = await workout_parser.parse_transcript_to_workout(
                transcript_text,
                on_screen_text=on_screen_text,
                caption=caption,
            )
            plan = workout_parser.clean_plan_exercise_names(plan)

            tags = await tag_workout(
                plan, transcript=transcript_text, caption=caption
            )

            creator_library_db.update_processing(
                workout_id,
                processing_status="ready",
                approval_status="pending",
                title=plan.get("title"),
                plan=plan,
                transcript=transcript_text,
                workout_type=plan.get("workout_type"),
                thumbnail_path=thumbnail_path,
                muscle_groups=tags["muscle_groups"],
                goals=tags["goals"],
                equipment=tags["equipment"],
                error=None,
            )
            _log.info("[library:%s] ready title=%s", workout_id, plan.get("title"))
    except Exception as exc:
        _log.exception("[library:%s] processing failed", workout_id)
        try:
            creator_library_db.update_processing(
                workout_id, processing_status="failed", error=str(exc)
            )
        except Exception:
            pass


def _inline_concurrency() -> int:
    try:
        value = int(os.environ.get("LIBRARY_INLINE_CONCURRENCY") or "3")
    except ValueError:
        value = 3
    return max(1, min(value, 8))


def _process_in_thread(workout_id: str) -> None:
    """Run one workout's pipeline in its own event loop (called off-thread)."""
    asyncio.run(process_library_workout(workout_id))


async def process_library_batch(workout_ids: list[str]) -> None:
    """
    Process many queued workouts in-process with bounded concurrency.

    This is the fallback path used when no Celery worker is available (e.g.
    local dev, or any deploy without a running `imports` worker). Each item runs
    in its own worker thread (via asyncio.to_thread) so the blocking ffmpeg /
    subprocess steps never stall the API's event loop. A semaphore caps how many
    run at once. Each id is isolated — one failure never affects the others,
    since `process_library_workout` captures its own errors onto the row.
    """
    semaphore = asyncio.Semaphore(_inline_concurrency())

    async def _run(workout_id: str) -> None:
        async with semaphore:
            try:
                await asyncio.to_thread(_process_in_thread, workout_id)
            except Exception:  # noqa: BLE001 - already captured on the row
                _log.exception("[library:%s] inline batch item failed", workout_id)

    await asyncio.gather(*(_run(wid) for wid in workout_ids))
