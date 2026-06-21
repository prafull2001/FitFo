from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, HTTPException, Query

from app.schemas.exercises import ExerciseResponse
from app.services import exercise_catalog_db

router = APIRouter(prefix="/exercises", tags=["exercises"])


@router.get("/resolve", response_model=ExerciseResponse)
def resolve_exercise(name: str = Query(..., description="Exercise display name")) -> ExerciseResponse:
    """Resolve an exercise by display name or alias. Used by mobile when only name is available."""
    row = exercise_catalog_db.resolve_exercise_by_name(name)
    if row is None:
        raise HTTPException(status_code=404, detail="Exercise not found.")
    return ExerciseResponse(**row)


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
    if not row.get("poster_url") and not row.get("animation_url"):
        from app.services.exercise_resolver import get_resolver
        video = get_resolver().get_video_for_exercise(exercise_id)
        if video:
            row = dict(row)
            row["poster_url"] = video.poster_url
            row["animation_url"] = video.animation_url
            row["poster_path"] = video.poster_path
            row["animation_path"] = video.animation_path
    return ExerciseResponse(**row)
