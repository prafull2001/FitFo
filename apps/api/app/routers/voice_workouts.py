"""POST /workouts/voice-draft — turn a spoken request into a workout draft.

Auth + rate-limit + file validation live here; the actual transcription →
LLM → validation pipeline lives in :mod:`app.services.voice_workout`. Nothing is
persisted: we only ever return a draft for the app to show and let the user edit.
"""

from __future__ import annotations

import asyncio
import json
import logging
import tempfile
from pathlib import Path
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status

from app.routers.deps import require_profile_id
from app.data import exercise_catalog as exercise_catalog_data
from app.schemas.voice_workouts import VoiceDraftPayload, VoiceDraftResponse
from app.services import fitfo_pro_access, recovery_map, supabase_db, voice_workout, whisper
from app.services.whisper import WhisperError
from app.services.rate_limit import voice_draft_limiter

router = APIRouter(prefix="/workouts", tags=["workouts"])

_log = logging.getLogger(__name__)

MAX_AUDIO_BYTES = 15 * 1024 * 1024  # 15 MB ≈ a few minutes of compressed speech
_ALLOWED_AUDIO_TYPES = {
    "audio/m4a",
    "audio/mp4",
    "audio/x-m4a",
    "audio/aac",
    "audio/mpeg",
    "audio/mp3",
    "audio/wav",
    "audio/x-wav",
    "audio/webm",
    "audio/ogg",
    "application/octet-stream",  # iOS sometimes omits a precise type
}
_EXT_BY_TYPE = {
    "audio/mpeg": ".mp3",
    "audio/mp3": ".mp3",
    "audio/wav": ".wav",
    "audio/x-wav": ".wav",
    "audio/webm": ".webm",
    "audio/ogg": ".ogg",
}

# Per-user limit: voice drafts call two paid models, so keep it modest.
_RATE_LIMIT = 10
_RATE_WINDOW_SECONDS = 60.0


def _suffix_for(file: UploadFile) -> str:
    content_type = (file.content_type or "").lower()
    if content_type in _EXT_BY_TYPE:
        return _EXT_BY_TYPE[content_type]
    name = (file.filename or "").lower()
    for ext in (".m4a", ".mp4", ".mp3", ".wav", ".webm", ".ogg", ".aac"):
        if name.endswith(ext):
            return ext
    return ".m4a"


def _validate_audio(file: UploadFile) -> None:
    content_type = (file.content_type or "").lower()
    if content_type and content_type not in _ALLOWED_AUDIO_TYPES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unsupported audio type: {content_type}.",
        )


def _parse_existing_draft(raw: Optional[str]) -> Optional[Dict[str, Any]]:
    if not raw or not raw.strip():
        return None
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="existingWorkoutDraft is not valid JSON.",
        ) from exc
    if not isinstance(parsed, dict):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="existingWorkoutDraft must be a workout plan object.",
        )
    return parsed


def _recovery_block(profile_id: str) -> str:
    try:
        # build_prompt_context only scores the 60 most recent workouts, so
        # don't pull the user's whole history just to throw most of it away.
        completed = supabase_db.list_completed_workouts(profile_id, limit=60)
        return recovery_map.build_prompt_context(completed).prompt_block
    except Exception as exc:  # noqa: BLE001 — recovery is best-effort context
        _log.warning("[voice-draft] recovery context unavailable: %s", exc)
        return recovery_map.unavailable_context().prompt_block


@router.post("/voice-draft", response_model=VoiceDraftResponse)
async def create_voice_draft(
    audio: UploadFile = File(...),
    source: str = Form(...),
    existingWorkoutDraft: Optional[str] = Form(default=None),
    profile_id: str = Depends(require_profile_id),
) -> VoiceDraftResponse:
    if source not in voice_workout.VALID_SOURCES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="source must be 'create_modal' or 'manual_workout_page'.",
        )
    if not voice_draft_limiter.check(
        profile_id, limit=_RATE_LIMIT, window_seconds=_RATE_WINDOW_SECONDS
    ):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="You're creating voice workouts too quickly. Please wait a moment.",
        )

    _validate_audio(audio)
    raw = await audio.read()
    if not raw:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="The recording was empty."
        )
    if len(raw) > MAX_AUDIO_BYTES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="That recording is too long. Keep it under a couple of minutes.",
        )

    existing_plan = _parse_existing_draft(existingWorkoutDraft)

    tmp_path: Optional[Path] = None
    try:
        with tempfile.NamedTemporaryFile(suffix=_suffix_for(audio), delete=False) as tmp:
            tmp.write(raw)
            tmp_path = Path(tmp.name)

        # Transcription is the long pole, so kick it off immediately and load
        # the profile + recovery context (blocking Supabase HTTP calls) in
        # worker threads while it runs, instead of one after another.
        transcription_task = asyncio.create_task(whisper.transcribe_file(tmp_path))
        try:
            profile, recovery_block = await asyncio.gather(
                asyncio.to_thread(supabase_db.get_profile_by_id, profile_id),
                asyncio.to_thread(_recovery_block, profile_id),
            )
            transcription = await transcription_task
        except BaseException:
            transcription_task.cancel()
            raise

        if not fitfo_pro_access.profile_has_fitfo_pro_access(profile or {}):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Voice workouts require Fitfo Pro.",
            )

        onboarding = (profile or {}).get("onboarding") or {}
        profile_equipment = exercise_catalog_data.normalize_equipment_list(
            onboarding.get("available_equipment") or []
        )

        result = await voice_workout.draft_from_transcription(
            transcription,
            source=source,
            profile=profile,
            recovery_block=recovery_block,
            equipment=profile_equipment,
            existing_plan=existing_plan,
        )
    except WhisperError as exc:
        # Don't surface raw provider errors; log a short, non-health detail.
        _log.warning("[voice-draft] transcription failed for profile=%s", profile_id)
        _log.debug("[voice-draft] transcription error detail: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Couldn't transcribe that audio. Please try again.",
        ) from exc
    except voice_workout.VoiceWorkoutError as exc:
        _log.warning("[voice-draft] generation failed for profile=%s", profile_id)
        _log.debug("[voice-draft] generation error detail: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Couldn't build a workout from that. Please try again.",
        ) from exc
    finally:
        if tmp_path is not None:
            tmp_path.unlink(missing_ok=True)

    if not result.success:
        return VoiceDraftResponse(
            success=False,
            transcript=result.transcript,
            reason=result.reason,
            message=result.message,
        )

    return VoiceDraftResponse(
        success=True,
        transcript=result.transcript,
        draft=VoiceDraftPayload(
            plan=result.plan or {},
            difficulty=result.difficulty,
            estimatedDurationMinutes=result.estimated_duration_minutes,
            warnings=result.warnings,
            missingInfo=result.missing_info,
        ),
    )
