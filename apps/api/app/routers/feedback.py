from __future__ import annotations

"""
Public feedback capture (no auth).

Backs the apps/web `/cancel` page: a cancellation request + pricing interview.
Writes one row to `public.cancellation_feedback` via the service-role client.
Kept deliberately small and dependency-light so the public form can't be a
denial-of-service foothold — single insert, validated payload, no fan-out.
"""

import logging
from typing import Any, Optional

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from app.services.cancellation_feedback import (
    find_recent_duplicate,
    merge_submission_payload,
)
from app.services.supabase_db import get_supabase

_log = logging.getLogger(__name__)

router = APIRouter(prefix="/feedback", tags=["feedback"])


class CancellationFeedbackRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=200)
    phone: Optional[str] = Field(None, max_length=60)
    email: Optional[str] = Field(None, max_length=320)
    wants_cancellation: bool = Field(True)
    cancel_reason: Optional[str] = Field(None, max_length=200)
    # Free-form Q1-Q10 responses keyed by question id.
    answers: dict[str, Any] = Field(default_factory=dict)


@router.post("/cancellation")
async def submit_cancellation_feedback(
    body: CancellationFeedbackRequest, request: Request
) -> dict[str, Any]:
    """Store one cancellation + pricing-interview submission."""
    payload = {
        "name": body.name.strip(),
        "phone": (body.phone or "").strip() or None,
        "email": (body.email or "").strip().lower() or None,
        "wants_cancellation": body.wants_cancellation,
        "cancel_reason": (body.cancel_reason or "").strip() or None,
        "answers": body.answers or {},
        "user_agent": (request.headers.get("user-agent") or "")[:500] or None,
    }
    try:
        supa = get_supabase()
        existing = find_recent_duplicate(
            supa,
            email=payload["email"],
            phone=payload["phone"],
        )
        if existing:
            merged = merge_submission_payload(existing, payload)
            result = (
                supa.table("cancellation_feedback")
                .update(merged)
                .eq("id", existing["id"])
                .execute()
            )
        else:
            result = supa.table("cancellation_feedback").insert(payload).execute()
    except Exception as exc:  # noqa: BLE001 - surface a clean error to the form
        _log.exception("cancellation feedback insert failed")
        raise HTTPException(
            status_code=500, detail="Could not submit right now. Please try again."
        ) from exc

    row = (result.data or [{}])[0] if result.data else {}
    return {"ok": True, "id": row.get("id")}


_SUGGESTION_MOVEMENTS = {"compound", "isolation", "cardio", "mobility", "stability"}
_SUGGESTION_MUSCLE_GROUPS = {
    "chest",
    "back",
    "shoulders",
    "arms",
    "legs",
    "core",
    "cardio",
    "mobility",
}
_SUGGESTION_EQUIPMENT = {
    "barbell",
    "dumbbell",
    "kettlebell",
    "cable",
    "machine",
    "smith machine",
    "ez bar",
    "bench",
    "pull-up bar",
    "dip station",
    "resistance band",
    "bodyweight",
}
_EQUIPMENT_ALIASES = {
    "bands": "resistance band",
    "band": "resistance band",
    "body weight": "bodyweight",
    "pull up bar": "pull-up bar",
    "pullup bar": "pull-up bar",
    "dip station": "dip station",
    "smith": "smith machine",
    "ez-bar": "ez bar",
}
_SUGGESTION_MOVEMENT_PATTERNS = {
    "horizontal_push",
    "vertical_push",
    "horizontal_pull",
    "vertical_pull",
    "squat",
    "hinge",
    "lunge",
    "hip_extension",
    "knee_flexion",
    "knee_extension",
    "hip_abduction",
    "hip_adduction",
    "elbow_flexion",
    "elbow_extension",
    "shoulder_abduction",
    "shoulder_flexion",
    "shoulder_horizontal_abduction",
    "core_flexion",
    "core_anti_extension",
    "core_rotation",
    "calf_raise",
    "carry",
    "cardio",
}
_SUGGESTION_PRIMARY_MUSCLE_GROUPS = {
    "chest",
    "mid_back",
    "lats",
    "traps",
    "lower_back",
    "shoulders",
    "biceps",
    "triceps",
    "forearms",
    "quads",
    "hamstrings",
    "calves",
    "glutes",
    "adductors",
    "abductors",
    "core",
}


def _normalize_equipment(raw: str) -> Optional[str]:
    clean = raw.strip().lower()
    if not clean:
        return None
    clean = _EQUIPMENT_ALIASES.get(clean, clean)
    return clean if clean in _SUGGESTION_EQUIPMENT else None


def _merge_muscle_groups(
    coarse_group: Optional[str],
    primary_muscles: list[str],
) -> list[str]:
    merged: list[str] = []
    for value in [coarse_group, *primary_muscles]:
        clean = (value or "").strip().lower()
        if clean and clean not in merged:
            merged.append(clean)
    return merged[:8]


class ExerciseSuggestionRequest(BaseModel):
    """Public exercise-suggestion form — only the exercise name is required."""

    name: str = Field(..., min_length=1, max_length=200)
    coarse_group: Optional[str] = Field(None, max_length=40)
    primary_muscles: list[str] = Field(default_factory=list, max_length=8)
    secondary_muscles: list[str] = Field(default_factory=list, max_length=8)
    # Legacy combined chips — still accepted for older clients.
    muscle_groups: list[str] = Field(default_factory=list, max_length=8)
    equipment: list[str] = Field(default_factory=list, max_length=10)
    movement: Optional[str] = Field(None, max_length=40)
    unilateral: Optional[bool] = None
    default_sets: Optional[int] = Field(None, ge=1, le=20)
    default_reps: Optional[int] = Field(None, ge=1, le=200)
    default_rest_sec: Optional[int] = Field(None, ge=0, le=1200)
    default_duration_sec: Optional[int] = Field(None, ge=1, le=7200)
    step_instructions: Optional[str] = Field(None, max_length=4000)
    benefits: Optional[str] = Field(None, max_length=2000)
    common_mistakes: Optional[str] = Field(None, max_length=2000)
    about: Optional[str] = Field(None, max_length=2000)
    movement_pattern: Optional[str] = Field(None, max_length=60)
    primary_muscle_group: Optional[str] = Field(None, max_length=40)
    media_url: Optional[str] = Field(None, max_length=1000)
    submitter_email: Optional[str] = Field(None, max_length=320)


@router.post("/exercise-suggestion")
async def submit_exercise_suggestion(
    body: ExerciseSuggestionRequest, request: Request
) -> dict[str, Any]:
    """Store one community exercise suggestion (single insert, no fan-out)."""
    movement = (body.movement or "").strip().lower() or None
    if movement is not None and movement not in _SUGGESTION_MOVEMENTS:
        movement = None

    coarse_group = (body.coarse_group or "").strip().lower() or None
    if coarse_group is not None and coarse_group not in _SUGGESTION_MUSCLE_GROUPS:
        coarse_group = None

    primary_muscles = [
        m.strip().lower()[:60]
        for m in body.primary_muscles
        if m.strip()
    ][:8]
    secondary_muscles = [
        m.strip().lower()[:60]
        for m in body.secondary_muscles
        if m.strip()
    ][:8]

    legacy_groups = [
        g.strip().lower()
        for g in body.muscle_groups
        if g.strip().lower() in _SUGGESTION_MUSCLE_GROUPS
    ]
    if not coarse_group and legacy_groups:
        coarse_group = legacy_groups[0]
    if not primary_muscles and legacy_groups:
        primary_muscles = [g for g in legacy_groups if g != coarse_group]

    muscle_groups = _merge_muscle_groups(coarse_group, primary_muscles)
    if not muscle_groups and legacy_groups:
        muscle_groups = legacy_groups[:8]

    equipment: list[str] = []
    for raw in body.equipment:
        normalized = _normalize_equipment(raw)
        if normalized and normalized not in equipment:
            equipment.append(normalized)
        if len(equipment) >= 10:
            break

    movement_pattern = (body.movement_pattern or "").strip().lower() or None
    if movement_pattern is not None and movement_pattern not in _SUGGESTION_MOVEMENT_PATTERNS:
        movement_pattern = None

    primary_muscle_group = (body.primary_muscle_group or "").strip().lower() or None
    if (
        primary_muscle_group is not None
        and primary_muscle_group not in _SUGGESTION_PRIMARY_MUSCLE_GROUPS
    ):
        primary_muscle_group = None

    payload = {
        "name": body.name.strip(),
        "coarse_group": coarse_group,
        "primary_muscles": primary_muscles,
        "secondary_muscles": secondary_muscles,
        "muscle_groups": muscle_groups,
        "equipment": equipment,
        "movement": movement,
        "unilateral": body.unilateral,
        "default_sets": body.default_sets,
        "default_reps": body.default_reps,
        "default_rest_sec": body.default_rest_sec,
        "default_duration_sec": body.default_duration_sec,
        "step_instructions": (body.step_instructions or "").strip() or None,
        "benefits": (body.benefits or "").strip() or None,
        "common_mistakes": (body.common_mistakes or "").strip() or None,
        "about": (body.about or "").strip() or None,
        "movement_pattern": movement_pattern,
        "primary_muscle_group": primary_muscle_group,
        "media_url": (body.media_url or "").strip() or None,
        "submitter_email": (body.submitter_email or "").strip().lower() or None,
        "user_agent": (request.headers.get("user-agent") or "")[:500] or None,
    }
    try:
        result = get_supabase().table("exercise_suggestions").insert(payload).execute()
    except Exception as exc:  # noqa: BLE001 - surface a clean error to the form
        _log.exception("exercise suggestion insert failed")
        raise HTTPException(
            status_code=500, detail="Could not submit right now. Please try again."
        ) from exc

    row = (result.data or [{}])[0] if result.data else {}
    return {"ok": True, "id": row.get("id")}
