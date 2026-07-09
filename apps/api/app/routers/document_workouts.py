"""POST /workouts/document-draft — turn screenshots or PDFs into a workout draft."""

from __future__ import annotations

import asyncio
import logging
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status

from app.data import exercise_catalog as exercise_catalog_data
from app.routers.deps import require_profile_id
from app.routers.voice_workouts import _parse_existing_draft, _recovery_block
from app.schemas.voice_workouts import VoiceDraftPayload, VoiceDraftResponse
from app.services import (
    document_workout,
    fitfo_pro_access,
    revenuecat_api,
    supabase_db,
)
from app.services.rate_limit import voice_draft_limiter

router = APIRouter(prefix="/workouts", tags=["workouts"])

_log = logging.getLogger(__name__)

MAX_FILE_BYTES = 12 * 1024 * 1024
MAX_FILES = 5
_RATE_LIMIT = 10
_RATE_WINDOW_SECONDS = 60.0

_ALLOWED_TYPES = document_workout.IMAGE_CONTENT_TYPES | document_workout.PDF_CONTENT_TYPES | {
    "application/octet-stream",
}


def _validate_upload(file: UploadFile) -> None:
    content_type = (file.content_type or "").lower().split(";")[0].strip()
    name = (file.filename or "").lower()
    if content_type in _ALLOWED_TYPES:
        return
    if name.endswith((".pdf", ".png", ".jpg", ".jpeg", ".webp", ".heic", ".heif")):
        return
    raise HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail="Upload a workout screenshot (photo) or PDF file.",
    )


@router.post("/document-draft", response_model=VoiceDraftResponse)
async def create_document_draft(
    document: List[UploadFile] = File(...),
    source: str = Form(...),
    existingWorkoutDraft: Optional[str] = Form(default=None),
    profile_id: str = Depends(require_profile_id),
) -> VoiceDraftResponse:
    from app.services import voice_workout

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
            detail="You're importing workouts too quickly. Please wait a moment.",
        )

    if len(document) > MAX_FILES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"You can import up to {MAX_FILES} files at once.",
        )

    files: List[tuple[bytes, str]] = []
    for upload in document:
        _validate_upload(upload)
        raw = await upload.read()
        if not raw:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="One of the files was empty.",
            )
        if len(raw) > MAX_FILE_BYTES:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Each file must be under 12 MB.",
            )
        files.append((raw, upload.content_type or ""))

    existing_plan: Optional[Dict[str, Any]] = _parse_existing_draft(existingWorkoutDraft)

    try:
        profile, recovery_block = await asyncio.gather(
            asyncio.to_thread(supabase_db.get_profile_by_id, profile_id),
            asyncio.to_thread(_recovery_block, profile_id),
        )
        if not fitfo_pro_access.profile_has_fitfo_pro_access(profile or {}):
            # Local mirror can lag a real purchase (webhook not yet delivered),
            # which would wrongly block a paying user. Fall back to an
            # authoritative RevenueCat REST check before denying.
            has_pro_via_rest = await asyncio.to_thread(
                revenuecat_api.sync_pro_from_rest, profile_id
            )
            if not has_pro_via_rest:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Workout notes import requires Fitfo Pro.",
                )
        onboarding = (profile or {}).get("onboarding") or {}
        profile_equipment = exercise_catalog_data.normalize_equipment_list(
            onboarding.get("available_equipment") or []
        )
        result = await document_workout.create_document_draft(
            files,
            source=source,
            profile=profile,
            recovery_block=recovery_block,
            equipment=profile_equipment,
            existing_plan=existing_plan,
        )
    except document_workout.DocumentWorkoutError as exc:
        _log.warning("[document-draft] import failed for profile=%s", profile_id)
        _log.debug("[document-draft] error detail: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc) or "Couldn't read that file. Please try again.",
        ) from exc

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
