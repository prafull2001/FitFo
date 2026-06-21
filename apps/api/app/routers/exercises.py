from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, HTTPException, Query

from app.schemas.exercises import ExerciseResponse
from app.services import exercise_catalog_db
from app.services.exercise_resolver import get_resolver

router = APIRouter(prefix="/exercises", tags=["exercises"])

_FORM_GUIDE_FIELDS = (
    "benefits",
    "step_instructions",
    "common_mistakes",
    "about",
)


def _missing(value: object) -> bool:
    return value is None or value == "" or value == []


def _copy_missing_form_guide_fields(row: dict, source: dict) -> None:
    for field in _FORM_GUIDE_FIELDS:
        if _missing(row.get(field)) and not _missing(source.get(field)):
            row[field] = source[field]


def _mark_as_closest_demo(row: dict) -> dict:
    row = dict(row)
    row["media_match_quality"] = "similar_movement"
    row["media_canonical_name"] = row.get("name") or row.get("id")
    return row


def _apply_video_fallback(row: dict) -> dict:
    """Attach media from the canonical video fallback chain when direct URLs are missing."""
    has_media = row.get("poster_url") or row.get("animation_url")
    if has_media and row.get("media_match_quality") not in ("equipment_variant", "similar_movement"):
        return row

    video = get_resolver().get_video_for_exercise(row["id"])
    if not video:
        return row

    row = dict(row)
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

    return row


@router.get("/resolve", response_model=ExerciseResponse)
def resolve_exercise(name: str = Query(..., description="Exercise display name")) -> ExerciseResponse:
    """Resolve an exercise by display name or alias. Used by mobile when only name is available."""
    resolver = get_resolver()
    resolved = resolver.resolve_exercise(name, source="exercise_router")
    if resolved is None:
        resolved = resolver.resolve_closest_media_exercise(name)
        if resolved is None:
            raise HTTPException(status_code=404, detail="Exercise not found.")
        row = exercise_catalog_db.get_exercise_by_id(resolved.exercise_id)
        if row is None:
            raise HTTPException(status_code=404, detail="Exercise not found.")
        return ExerciseResponse(**_mark_as_closest_demo(_apply_video_fallback(row)))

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


@router.get("/{exercise_id}", response_model=ExerciseResponse)
def get_exercise(exercise_id: str) -> ExerciseResponse:
    row = exercise_catalog_db.get_exercise(exercise_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Exercise not found.")
    return ExerciseResponse(**_apply_video_fallback(row))
