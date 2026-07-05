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


class ExerciseSuggestionRequest(BaseModel):
    """Public exercise-suggestion form — only the exercise name is required."""

    name: str = Field(..., min_length=1, max_length=200)
    muscle_groups: list[str] = Field(default_factory=list, max_length=8)
    equipment: list[str] = Field(default_factory=list, max_length=10)
    movement: Optional[str] = Field(None, max_length=40)
    unilateral: Optional[bool] = None
    default_sets: Optional[int] = Field(None, ge=1, le=20)
    default_reps: Optional[int] = Field(None, ge=1, le=200)
    default_rest_sec: Optional[int] = Field(None, ge=0, le=1200)
    step_instructions: Optional[str] = Field(None, max_length=4000)
    benefits: Optional[str] = Field(None, max_length=2000)
    common_mistakes: Optional[str] = Field(None, max_length=2000)
    about: Optional[str] = Field(None, max_length=2000)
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
    muscle_groups = [
        g.strip().lower()
        for g in body.muscle_groups
        if g.strip().lower() in _SUGGESTION_MUSCLE_GROUPS
    ]
    equipment = [e.strip()[:60] for e in body.equipment if e.strip()][:10]

    payload = {
        "name": body.name.strip(),
        "muscle_groups": muscle_groups,
        "equipment": equipment,
        "movement": movement,
        "unilateral": body.unilateral,
        "default_sets": body.default_sets,
        "default_reps": body.default_reps,
        "default_rest_sec": body.default_rest_sec,
        "step_instructions": (body.step_instructions or "").strip() or None,
        "benefits": (body.benefits or "").strip() or None,
        "common_mistakes": (body.common_mistakes or "").strip() or None,
        "about": (body.about or "").strip() or None,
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
