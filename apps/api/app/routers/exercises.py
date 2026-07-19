from __future__ import annotations

import asyncio
from typing import Optional

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile, status

from app.routers.deps import require_profile_id
from app.schemas.exercises import (
    ExerciseIdentifyCandidateResponse,
    ExerciseIdentifyFromPhotoResponse,
    ExerciseResponse,
    ReadWeightFromPhotoResponse,
)
from app.services import exercise_catalog_db, fitfo_pro_access, supabase_db
from app.services.exercise_photo_identify import (
    ExercisePhotoIdentifyError,
    identify_exercise_from_photo,
)
from app.services.weight_photo_read import read_weight_from_photo
from app.services.exercise_resolver import get_resolver
from app.services.rate_limit import voice_draft_limiter

_MAX_PHOTO_BYTES = 8 * 1024 * 1024
_SCAN_RATE_LIMIT = 20
_SCAN_RATE_WINDOW_SECONDS = 60.0

router = APIRouter(prefix="/exercises", tags=["exercises"])

_FORM_GUIDE_FIELDS = (
    "benefits",
    "step_instructions",
    "common_mistakes",
    "about",
)


def _missing(value: object) -> bool:
    return value is None or value == "" or value == []


def _form_guide_is_empty(row: dict) -> bool:
    return all(_missing(row.get(field)) for field in _FORM_GUIDE_FIELDS)


def _needs_form_guide_enrichment(row: dict) -> bool:
    """Sparse rows with media but no steps still need written copy backfilled."""
    if _form_guide_is_empty(row):
        return True
    return _missing(row.get("step_instructions"))


def _copy_missing_form_guide_fields(row: dict, source: dict) -> None:
    for field in _FORM_GUIDE_FIELDS:
        if _missing(row.get(field)) and not _missing(source.get(field)):
            row[field] = source[field]


def _mark_as_closest_demo(row: dict) -> dict:
    row = dict(row)
    row["media_match_quality"] = "similar_movement"
    row["media_canonical_name"] = row.get("name") or row.get("id")
    return row


def _enrich_missing_form_guide(row: dict) -> dict:
    """Backfill written form-guide fields when media exists but copy is sparse."""
    if not _needs_form_guide_enrichment(row):
        return row

    # Best-effort decoration: a resolver/DB failure must never 500 the request.
    try:
        source_id = get_resolver().find_form_guide_source_exercise(row["id"])
        source = exercise_catalog_db.get_exercise_by_id(source_id) if source_id else None
    except Exception:  # noqa: BLE001
        return row
    if not source:
        return row

    row = dict(row)
    _copy_missing_form_guide_fields(row, source)
    if _missing(row.get("media_match_quality")):
        row["media_match_quality"] = "similar_movement"
    if _missing(row.get("media_canonical_name")) and source.get("name"):
        row["media_canonical_name"] = source["name"]
    return row


def _apply_video_fallback(row: dict) -> dict:
    """Attach media from the canonical video fallback chain when direct URLs are missing."""
    row = dict(row)
    has_media = row.get("poster_url") or row.get("animation_url")
    if has_media and row.get("media_match_quality") not in ("equipment_variant", "similar_movement"):
        return _enrich_missing_form_guide(row)

    try:
        video = get_resolver().get_video_for_exercise(row["id"])
    except Exception:  # noqa: BLE001 — media fallback is best-effort decoration
        video = None
    if not video:
        return _enrich_missing_form_guide(row)

    row["poster_url"] = video.poster_url
    row["animation_url"] = video.animation_url
    row["poster_path"] = video.poster_path
    row["animation_path"] = video.animation_path

    if video.is_fallback:
        source = exercise_catalog_db.get_exercise_by_id(video.source_exercise_id)
        if source:
            _copy_missing_form_guide_fields(row, source)

        row["media_match_quality"] = "similar_movement"
        source_name = video.source_exercise_id
        if source and source.get("name"):
            source_name = source["name"]
        row["media_canonical_name"] = source_name

    return _enrich_missing_form_guide(row)


@router.get("/resolve", response_model=ExerciseResponse)
def resolve_exercise(
    name: str = Query(..., description="Exercise display name"),
    notes: Optional[str] = Query(default=None, description="Optional cue/notes to improve matching"),
) -> ExerciseResponse:
    """Resolve an exercise by display name or alias. Used by mobile when only name is available."""
    resolver = get_resolver()
    queries: list[str] = []
    note = (notes or "").strip()
    clean_name = (name or "").strip()
    if note and clean_name:
        queries.append(f"{note} {clean_name}")
    if clean_name:
        queries.append(clean_name)

    resolved = None
    for query in queries:
        resolved = resolver.resolve_exercise(query, source="exercise_router")
        if resolved is not None and not resolved.is_fallback:
            break
        resolved = None

    if resolved is None:
        for query in queries:
            resolved = resolver.resolve_closest_media_exercise(query)
            if resolved is not None:
                row = exercise_catalog_db.get_exercise_by_id(resolved.exercise_id)
                if row is None:
                    raise HTTPException(status_code=404, detail="Exercise not found.")
                return ExerciseResponse(**_mark_as_closest_demo(_apply_video_fallback(row)))
        raise HTTPException(status_code=404, detail="Exercise not found.")

    row = exercise_catalog_db.get_exercise_by_id(resolved.exercise_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Exercise not found.")
    return ExerciseResponse(**_apply_video_fallback(row))


@router.get("", response_model=list[ExerciseResponse])
def list_exercises(
    coarse_group: Optional[str] = Query(default=None),
    equipment: Optional[str] = Query(default=None),
    updated_since: Optional[str] = Query(default=None),
) -> list[ExerciseResponse]:
    rows = exercise_catalog_db.list_exercises(
        status="approved",
        coarse_group=coarse_group,
        equipment=equipment,
        updated_since=updated_since,
    )
    return [ExerciseResponse(**row) for row in rows]


@router.post("/identify-from-photo", response_model=ExerciseIdentifyFromPhotoResponse)
async def identify_exercise_from_photo_route(
    photo: UploadFile = File(...),
    profile_id: str = Depends(require_profile_id),
) -> ExerciseIdentifyFromPhotoResponse:
    if not voice_draft_limiter.check(
        f"exercise-scan:{profile_id}",
        limit=_SCAN_RATE_LIMIT,
        window_seconds=_SCAN_RATE_WINDOW_SECONDS,
    ):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="You're scanning too quickly. Please wait a moment.",
        )

    raw = await photo.read()
    if not raw:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Photo was empty.",
        )
    if len(raw) > _MAX_PHOTO_BYTES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Photo must be under 8 MB.",
        )

    profile = await asyncio.to_thread(supabase_db.get_profile_by_id, profile_id)
    if not fitfo_pro_access.profile_has_fitfo_pro_access(profile or {}):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Machine scan requires Fitfo Pro.",
        )

    try:
        result = await identify_exercise_from_photo(raw, photo.content_type or "")
    except ExercisePhotoIdentifyError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc) or "Couldn't identify that machine. Try another angle.",
        ) from exc

    return ExerciseIdentifyFromPhotoResponse(
        candidates=[
            ExerciseIdentifyCandidateResponse(
                exercise_id=item.exercise_id,
                name=item.name,
                confidence=item.confidence,
                method=item.method,
            )
            for item in result.candidates
        ],
        equipment_label=result.equipment_label,
        vision_confidence=result.vision_confidence,
    )


@router.post("/read-weight-from-photo", response_model=ReadWeightFromPhotoResponse)
async def read_weight_from_photo_route(
    photo: UploadFile = File(...),
    profile_id: str = Depends(require_profile_id),
) -> ReadWeightFromPhotoResponse:
    if not voice_draft_limiter.check(
        f"weight-scan:{profile_id}",
        limit=_SCAN_RATE_LIMIT,
        window_seconds=_SCAN_RATE_WINDOW_SECONDS,
    ):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="You're scanning too quickly. Please wait a moment.",
        )

    raw = await photo.read()
    if not raw:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Photo was empty.",
        )
    if len(raw) > _MAX_PHOTO_BYTES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Photo must be under 8 MB.",
        )

    try:
        result = await read_weight_from_photo(raw, photo.content_type or "")
    except ExercisePhotoIdentifyError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc) or "Couldn't read a weight from that photo.",
        ) from exc

    return ReadWeightFromPhotoResponse(
        weight=result.weight,
        unit=result.unit,
        confidence=result.confidence,
        label=result.label,
    )


@router.get("/{exercise_id}", response_model=ExerciseResponse)
def get_exercise(exercise_id: str) -> ExerciseResponse:
    row = exercise_catalog_db.get_exercise(exercise_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Exercise not found.")
    return ExerciseResponse(**_apply_video_fallback(row))
