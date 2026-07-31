from __future__ import annotations

"""
Public feedback capture (no auth).

Backs the apps/web `/cancel` page: a cancellation request + pricing interview.
Writes one row to `public.cancellation_feedback` via the service-role client.
Kept deliberately small and dependency-light so the public form can't be a
denial-of-service foothold — single insert, validated payload, no fan-out.
"""

import logging
import os
import re
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional
from urllib.parse import urlparse

from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile
from pydantic import BaseModel, Field

from app.services.cancellation_feedback import (
    find_recent_duplicate,
    merge_submission_payload,
    normalize_reason_code,
)
from app.services.coach_application_email import send_coach_application_email
from app.services.developer_application_compat import (
    is_missing_developer_application_column,
    join_legacy_metadata,
    split_legacy_metadata,
)
from app.services.supabase_db import (
    create_signed_download_url_for_path,
    get_supabase,
    upload_bytes_to_storage,
)

_log = logging.getLogger(__name__)

router = APIRouter(prefix="/feedback", tags=["feedback"])


class CancellationFeedbackRequest(BaseModel):
    # `name` is optional so in-app surfaces (which identify by user_id/email)
    # can submit without collecting a full name like the public web forms do.
    name: Optional[str] = Field(None, max_length=200)
    phone: Optional[str] = Field(None, max_length=60)
    email: Optional[str] = Field(None, max_length=320)
    wants_cancellation: bool = Field(True)
    cancel_reason: Optional[str] = Field(None, max_length=200)
    # Free-form Q1-Q10 responses keyed by question id.
    answers: dict[str, Any] = Field(default_factory=dict)
    # In-app cancel context (all optional; web forms omit these).
    user_id: Optional[str] = Field(None, max_length=64)
    product: Optional[str] = Field(None, max_length=40)
    source: Optional[str] = Field(None, max_length=60)
    platform: Optional[str] = Field(None, max_length=20)
    app_version: Optional[str] = Field(None, max_length=40)
    # Caller-supplied canonical reason code; server re-derives if absent/unknown.
    reason_code: Optional[str] = Field(None, max_length=40)


class CoachingCancellationRequest(BaseModel):
    """Public web coaching cancel — comprehensive exit survey required."""

    name: str = Field(..., min_length=1, max_length=200)
    phone: str = Field(..., min_length=3, max_length=60)
    email: str = Field(..., min_length=3, max_length=320)
    survey: dict[str, Any] = Field(...)


def _answers_look_like_coaching_survey(answers: dict[str, Any]) -> bool:
    """True when answers match the comprehensive coaching exit survey shape."""
    if not isinstance(answers, dict) or not answers:
        return False
    if answers.get("survey_version") == 1:
        return True
    required_text = (
        "primary_reason_detail",
        "retention_needs",
        "what_we_could_do_differently",
        "least_valuable",
        "most_frustrating",
        "coach_feedback",
        "product_feedback",
        "anything_else",
    )
    for key in required_text:
        entry = answers.get(key)
        if not isinstance(entry, dict):
            return False
        value = str(entry.get("value") or "").strip()
        if len(value) < 60:
            return False
    return True


@router.post("/cancellation")
async def submit_cancellation_feedback(
    body: CancellationFeedbackRequest, request: Request
) -> dict[str, Any]:
    """Store one cancellation + pricing-interview submission.

    Coaching product cancels must use ``/feedback/cancellation/coaching`` (or
    the authenticated mobile survey). Thin coaching payloads are rejected here
    so there is no shortcut past the comprehensive exit interview.
    """
    email = (body.email or "").strip().lower() or None
    # Every row needs a display name (column is NOT NULL); fall back to the
    # best identifier we have for in-app submissions.
    name = (body.name or "").strip() or email or "FitFo user"
    cancel_reason = (body.cancel_reason or "").strip() or None
    reason_code = (body.reason_code or "").strip() or None
    if not reason_code or reason_code == "other":
        reason_code = normalize_reason_code(cancel_reason)
    product = (body.product or "").strip().lower() or None
    source = (body.source or "").strip() or None
    answers = body.answers or {}
    coaching_intent = product == "coaching" or (
        source is not None and "coaching" in source.lower()
    )
    if coaching_intent and not _answers_look_like_coaching_survey(answers):
        raise HTTPException(
            status_code=422,
            detail={
                "code": "cancel_survey_required",
                "message": (
                    "Coaching cancellation requires the full exit interview at "
                    "/coaching/cancel (or in the FitFo app)."
                ),
            },
        )
    # FitFo Pro / generic cancel forms: reason + real-word free-text required.
    from app.services.cancel_text_quality import text_quality_issue

    pro_intent = product == "pro" or (
        source is not None and "pro_cancel" in source.lower()
    )
    # Also apply to the public /cancelation form (no product) when details exist.
    detail_entry = answers.get("details") if isinstance(answers, dict) else None
    detail_text = ""
    if isinstance(detail_entry, dict):
        detail_text = str(detail_entry.get("value") or "").strip()
    elif isinstance(detail_entry, str):
        detail_text = detail_entry.strip()
    needs_detail_gate = pro_intent or bool(detail_text) or bool(
        answers.get("cancel_reason")
    )
    if needs_detail_gate and body.wants_cancellation:
        if not cancel_reason:
            raise HTTPException(
                status_code=422,
                detail={
                    "code": "cancel_feedback_required",
                    "message": "Pick a reason and explain why you are leaving.",
                },
            )
        quality_issue = text_quality_issue(
            detail_text,
            min_chars=80,
            min_words=12,
            min_unique_words=8,
            prompt="Why are you canceling?",
        )
        if quality_issue:
            raise HTTPException(
                status_code=422,
                detail={
                    "code": "cancel_feedback_low_quality",
                    "message": quality_issue,
                },
            )
    payload = {
        "name": name,
        "phone": (body.phone or "").strip() or None,
        "email": email,
        "wants_cancellation": body.wants_cancellation,
        "cancel_reason": cancel_reason,
        "reason_code": reason_code,
        "answers": answers,
        "user_agent": (request.headers.get("user-agent") or "")[:500] or None,
        "user_id": (body.user_id or "").strip() or None,
        "product": product,
        "source": source,
        "platform": (body.platform or "").strip().lower() or None,
        "app_version": (body.app_version or "").strip() or None,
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


@router.post("/cancellation/coaching")
async def submit_coaching_cancellation(
    body: CoachingCancellationRequest, request: Request
) -> dict[str, Any]:
    """Validate the comprehensive coaching exit survey, then cancel if found.

    Public web path for ``/coaching/cancel``. Survey quality is enforced
    server-side (length + AI). When a single active Stripe-backed entitlement
    matches the email, cancellation is applied at period end. Otherwise the
    survey is stored for ops to process.
    """
    from app.services import coaching_cancel_survey, coaching_subscription
    from app.services.coaching_db import get_coaching_supabase
    from app.services.stripe_billing import StripeNotConfiguredError

    email = body.email.strip().lower()
    name = body.name.strip()
    phone = body.phone.strip()
    if not email or "@" not in email:
        raise HTTPException(status_code=422, detail="Enter a valid email.")

    try:
        normalized = await coaching_cancel_survey.validate_cancel_survey(body.survey)
    except coaching_cancel_survey.CancelSurveyError as exc:
        raise HTTPException(status_code=422, detail=exc.http_detail()) from exc

    reason = coaching_cancel_survey.compose_cancellation_reason(normalized)
    answers = coaching_cancel_survey.feedback_answers_payload(normalized)
    reason_code = coaching_cancel_survey.reason_code_from_survey(normalized)

    cancelled = False
    period_end: Optional[str] = None
    profile_id: Optional[str] = None
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_entitlements")
            .select(
                "id, profile_id, email, access_active, stripe_subscription_id, "
                "cancel_at_period_end, current_period_end"
            )
            .ilike("email", email)
            .eq("access_active", True)
            .execute()
            .data
            or []
        )
        cancellable = [
            r
            for r in rows
            if r.get("stripe_subscription_id") and not r.get("cancel_at_period_end")
        ]
        if len(cancellable) == 1:
            ent = cancellable[0]
            profile_id = (ent.get("profile_id") or "").strip() or None
            if profile_id:
                state = coaching_subscription.cancel_subscription(
                    profile_id,
                    entitlement_id=ent["id"],
                    reason=reason,
                    survey=normalized,
                )
                cancelled = True
                period_end = state.get("currentPeriodEnd")
    except coaching_subscription.AmbiguousSubscriptionError:
        cancelled = False
    except LookupError:
        cancelled = False
    except StripeNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception:
        _log.exception("web coaching cancel stripe step failed email=%s", email)
        # Still persist the survey so ops can finish cancel manually.
        cancelled = False

    feedback_payload = {
        "name": name,
        "phone": phone or None,
        "email": email,
        "wants_cancellation": True,
        "cancel_reason": reason[:200] if reason else None,
        "reason_code": reason_code,
        "answers": answers,
        "user_agent": (request.headers.get("user-agent") or "")[:500] or None,
        "user_id": profile_id,
        "product": "coaching",
        "source": "web_coaching_cancel_survey",
        "platform": "web",
    }
    try:
        supa = get_supabase()
        existing = find_recent_duplicate(supa, email=email, phone=phone or None)
        if existing:
            merged = merge_submission_payload(existing, feedback_payload)
            (
                supa.table("cancellation_feedback")
                .update(merged)
                .eq("id", existing["id"])
                .execute()
            )
            feedback_id = existing["id"]
        else:
            inserted = (
                supa.table("cancellation_feedback").insert(feedback_payload).execute()
            )
            feedback_id = ((inserted.data or [{}])[0] or {}).get("id")
    except Exception as exc:  # noqa: BLE001
        _log.exception("coaching cancel feedback insert failed")
        if cancelled:
            # Stripe already cancelled — don't fail the user on logging.
            return {
                "ok": True,
                "cancelled": True,
                "current_period_end": period_end,
                "id": None,
            }
        raise HTTPException(
            status_code=500, detail="Could not submit right now. Please try again."
        ) from exc

    return {
        "ok": True,
        "cancelled": cancelled,
        "current_period_end": period_end,
        "id": feedback_id,
    }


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


@router.post("/exercise-suggestion/autofill")
async def autofill_exercise_suggestion(
    body: ExerciseSuggestionRequest,
) -> dict[str, Any]:
    """AI-fill the public suggestion form from a partial submission (name required)."""
    from app.services import exercise_suggestion_sql_ai

    suggestion = {
        "name": body.name.strip(),
        "coarse_group": (body.coarse_group or "").strip().lower() or None,
        "primary_muscles": [
            m.strip().lower()[:60] for m in body.primary_muscles if m.strip()
        ][:8],
        "secondary_muscles": [
            m.strip().lower()[:60] for m in body.secondary_muscles if m.strip()
        ][:8],
        "equipment": body.equipment[:10],
        "movement": (body.movement or "").strip().lower() or None,
        "unilateral": body.unilateral,
        "default_sets": body.default_sets,
        "default_reps": body.default_reps,
        "default_rest_sec": body.default_rest_sec,
        "default_duration_sec": body.default_duration_sec,
        "step_instructions": (body.step_instructions or "").strip() or None,
        "benefits": (body.benefits or "").strip() or None,
        "common_mistakes": (body.common_mistakes or "").strip() or None,
        "about": (body.about or "").strip() or None,
        "movement_pattern": (body.movement_pattern or "").strip().lower() or None,
        "primary_muscle_group": (body.primary_muscle_group or "").strip().lower() or None,
        "media_url": (body.media_url or "").strip() or None,
    }
    try:
        return await exercise_suggestion_sql_ai.autofill_form_fields(suggestion)
    except Exception as exc:  # noqa: BLE001 - degrade gracefully for the public form
        _log.exception("exercise suggestion autofill failed")
        fallback = exercise_suggestion_sql_ai.sql_fields_to_form_payload(
            exercise_suggestion_sql_ai.derive_fallback_fields(suggestion)
        )
        return {
            "fields": fallback,
            "ai_used": False,
            "error": f"Autofill unavailable: {exc}",
        }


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


class CommunityModeratorApplicationRequest(BaseModel):
    """Public community moderator application — vetting form for FitFo admins."""

    full_name: str = Field(..., min_length=1, max_length=200)
    email: str = Field(..., min_length=3, max_length=320)
    phone: str = Field(..., min_length=5, max_length=60)
    city: Optional[str] = Field(None, max_length=120)
    country: Optional[str] = Field(None, max_length=120)
    timezone: Optional[str] = Field(None, max_length=120)
    fitfo_username: Optional[str] = Field(None, max_length=80)
    instagram: Optional[str] = Field(None, max_length=200)
    tiktok: Optional[str] = Field(None, max_length=200)
    linkedin: Optional[str] = Field(None, max_length=500)
    discord: Optional[str] = Field(None, max_length=120)
    portfolio_url: Optional[str] = Field(None, max_length=1000)
    why_moderate: str = Field(..., min_length=20, max_length=4000)
    fitness_background: str = Field(..., min_length=10, max_length=4000)
    moderation_experience: str = Field(..., min_length=5, max_length=4000)
    communities_involved: Optional[str] = Field(None, max_length=2000)
    hours_per_week: str = Field(..., min_length=1, max_length=120)
    preferred_hours: Optional[str] = Field(None, max_length=500)
    reference_name: Optional[str] = Field(None, max_length=200)
    reference_contact: Optional[str] = Field(None, max_length=320)
    reference_relationship: Optional[str] = Field(None, max_length=200)
    scenario_spam: str = Field(..., min_length=20, max_length=4000)
    scenario_conflict: str = Field(..., min_length=20, max_length=4000)
    scenario_harassment: str = Field(..., min_length=20, max_length=4000)
    anything_else: Optional[str] = Field(None, max_length=4000)
    read_community_rules: bool = Field(...)
    agree_guidelines: bool = Field(...)


def _find_recent_moderator_application(email: str) -> Optional[dict[str, Any]]:
    clean = email.strip().lower()
    if not clean:
        return None
    try:
        rows = (
            get_supabase()
            .table("community_moderator_applications")
            .select("id, status, created_at")
            .ilike("email", clean)
            .in_("status", ["new", "reviewing"])
            .order("created_at", desc=True)
            .limit(1)
            .execute()
            .data
            or []
        )
    except Exception:
        _log.exception("moderator application duplicate check failed")
        return None
    return rows[0] if rows else None


@router.post("/community-moderator-application")
async def submit_community_moderator_application(
    body: CommunityModeratorApplicationRequest, request: Request
) -> dict[str, Any]:
    """Store one community moderator application for FitFo admin review."""
    if not body.read_community_rules or not body.agree_guidelines:
        raise HTTPException(
            status_code=422,
            detail="You must read the community rules and agree to the moderation guidelines.",
        )

    email = body.email.strip().lower()
    duplicate = _find_recent_moderator_application(email)
    if duplicate:
        raise HTTPException(
            status_code=409,
            detail="We already have your application on file. Our team will reach out if it's a fit.",
        )

    payload = {
        "full_name": body.full_name.strip(),
        "email": email,
        "phone": body.phone.strip(),
        "city": (body.city or "").strip() or None,
        "country": (body.country or "").strip() or None,
        "timezone": (body.timezone or "").strip() or None,
        "fitfo_username": (body.fitfo_username or "").strip() or None,
        "instagram": (body.instagram or "").strip() or None,
        "tiktok": (body.tiktok or "").strip() or None,
        "linkedin": (body.linkedin or "").strip() or None,
        "discord": (body.discord or "").strip() or None,
        "portfolio_url": (body.portfolio_url or "").strip() or None,
        "why_moderate": body.why_moderate.strip(),
        "fitness_background": body.fitness_background.strip(),
        "moderation_experience": body.moderation_experience.strip(),
        "communities_involved": (body.communities_involved or "").strip() or None,
        "hours_per_week": body.hours_per_week.strip(),
        "preferred_hours": (body.preferred_hours or "").strip() or None,
        "reference_name": (body.reference_name or "").strip() or None,
        "reference_contact": (body.reference_contact or "").strip() or None,
        "reference_relationship": (body.reference_relationship or "").strip() or None,
        "scenario_spam": body.scenario_spam.strip(),
        "scenario_conflict": body.scenario_conflict.strip(),
        "scenario_harassment": body.scenario_harassment.strip(),
        "anything_else": (body.anything_else or "").strip() or None,
        "read_community_rules": body.read_community_rules,
        "agree_guidelines": body.agree_guidelines,
        "user_agent": (request.headers.get("user-agent") or "")[:500] or None,
    }
    try:
        result = (
            get_supabase()
            .table("community_moderator_applications")
            .insert(payload)
            .execute()
        )
    except Exception as exc:  # noqa: BLE001
        _log.exception("community moderator application insert failed")
        raise HTTPException(
            status_code=500, detail="Could not submit right now. Please try again."
        ) from exc

    row = (result.data or [{}])[0] if result.data else {}
    return {"ok": True, "id": row.get("id")}


class CoachPartnerApplicationRequest(BaseModel):
    """Public coach/creator partner application — bring your community to FitFo."""

    full_name: str = Field(..., min_length=1, max_length=200)
    email: str = Field(..., min_length=3, max_length=320)
    phone: Optional[str] = Field(None, max_length=60)
    instagram: str = Field(..., min_length=2, max_length=200)
    tiktok: Optional[str] = Field(None, max_length=200)
    youtube: Optional[str] = Field(None, max_length=500)
    website_url: Optional[str] = Field(None, max_length=1000)
    niche: str = Field(..., min_length=2, max_length=500)
    community_size: str = Field(..., min_length=1, max_length=120)
    current_monetization: Optional[str] = Field(None, max_length=500)
    why_fitfo: str = Field(..., min_length=20, max_length=4000)
    community_plan: str = Field(..., min_length=20, max_length=4000)
    anything_else: Optional[str] = Field(None, max_length=4000)
    agree_terms: bool = Field(...)


def _find_recent_coach_partner_application(email: str) -> Optional[dict[str, Any]]:
    clean = email.strip().lower()
    if not clean:
        return None
    try:
        rows = (
            get_supabase()
            .table("coach_partner_applications")
            .select("id, status, created_at")
            .ilike("email", clean)
            .in_("status", ["new", "reviewing"])
            .order("created_at", desc=True)
            .limit(1)
            .execute()
            .data
            or []
        )
    except Exception:
        _log.exception("coach partner application duplicate check failed")
        return None
    return rows[0] if rows else None


def _notify_coach_application_email(
    payload: dict[str, Any], row: dict[str, Any]
) -> None:
    application = {**payload, **row}
    try:
        send_coach_application_email(application=application)
    except Exception:  # noqa: BLE001
        _log.exception(
            "Could not email coach application %s",
            application.get("id") or application.get("email"),
        )


@router.post("/coach-partner-application")
async def submit_coach_partner_application(
    body: CoachPartnerApplicationRequest, request: Request
) -> dict[str, Any]:
    """Store one coach/creator partner application for FitFo admin review."""
    if not body.agree_terms:
        raise HTTPException(
            status_code=422,
            detail="You must agree to be contacted about your application.",
        )

    email = body.email.strip().lower()
    duplicate = _find_recent_coach_partner_application(email)
    if duplicate:
        raise HTTPException(
            status_code=409,
            detail="We already have your application on file. Our team will reach out if it's a fit.",
        )

    payload = {
        "full_name": body.full_name.strip(),
        "email": email,
        "phone": (body.phone or "").strip() or None,
        "instagram": body.instagram.strip(),
        "tiktok": (body.tiktok or "").strip() or None,
        "youtube": (body.youtube or "").strip() or None,
        "website_url": (body.website_url or "").strip() or None,
        "niche": body.niche.strip(),
        "community_size": body.community_size.strip(),
        "current_monetization": (body.current_monetization or "").strip() or None,
        "why_fitfo": body.why_fitfo.strip(),
        "community_plan": body.community_plan.strip(),
        "anything_else": (body.anything_else or "").strip() or None,
        "agree_terms": body.agree_terms,
        "user_agent": (request.headers.get("user-agent") or "")[:500] or None,
    }
    try:
        result = (
            get_supabase()
            .table("coach_partner_applications")
            .insert(payload)
            .execute()
        )
    except Exception as exc:  # noqa: BLE001
        _log.exception("coach partner application insert failed")
        raise HTTPException(
            status_code=500, detail="Could not submit right now. Please try again."
        ) from exc

    row = (result.data or [{}])[0] if result.data else {}
    _notify_coach_application_email(payload, row)
    return {"ok": True, "id": row.get("id")}


class CoachApplicationRequest(BaseModel):
    """Public coach application — new shorter form at /coaching/applications.

    Writes to the same `public.coach_partner_applications` table as
    `/coach-partner-application` above, extended with new columns in
    apps/api/sql/225_coach_application_questions.sql.
    """

    full_name: str = Field(..., min_length=1, max_length=200)
    email: str = Field(..., min_length=3, max_length=320)
    phone: Optional[str] = Field(None, max_length=60)
    handle: str = Field(..., min_length=2, max_length=200)
    other_handles: Optional[str] = Field(None, max_length=500)
    combined_following: str = Field(..., min_length=1, max_length=120)
    interest_level: str = Field(..., min_length=1, max_length=120)
    monthly_estimate: str = Field(..., min_length=1, max_length=120)
    plans_offered: str = Field(..., min_length=20, max_length=4000)
    unique_value: str = Field(..., min_length=20, max_length=4000)
    anything_else: Optional[str] = Field(None, max_length=4000)
    agree_terms: bool = Field(...)
    coach_id: Optional[str] = Field(None, max_length=80)
    account_mode: Optional[str] = Field(None, max_length=40)
    sandbox_visited: Optional[bool] = None
    intro_call_email: Optional[str] = Field(None, max_length=320)
    wants_intro_call: Optional[bool] = None


def _compose_application_metadata(body: CoachApplicationRequest) -> Optional[str]:
    lines: list[str] = []
    if body.account_mode:
        lines.append(f"Application account mode: {body.account_mode}")
    if body.coach_id:
        lines.append(f"Coaching account id: {body.coach_id}")
    if body.sandbox_visited is not None:
        lines.append(f"Sandbox toured: {'yes' if body.sandbox_visited else 'no'}")
    if body.wants_intro_call:
        email = (body.intro_call_email or body.email or "").strip()
        lines.append(f"Intro call requested: yes ({email or 'no email'})")
    elif body.wants_intro_call is False:
        lines.append("Intro call requested: no")
    if not lines:
        return None
    return "\n".join(lines)


def _is_unknown_column_error(exc: Exception) -> bool:
    """True when `exc` looks like a "column doesn't exist yet" error.

    Requires a strong marker (PostgREST's PGRST204, Postgres' 42703, or
    PostgREST's "could not find the ... column" message) together with the
    word "column", so unrelated failures (network errors, RLS denials,
    check-constraint violations) are never mistaken for a missing-migration
    error and swallowed.
    """
    text = str(exc).lower()
    if "column" not in text:
        return False
    return any(
        marker in text for marker in ("pgrst204", "42703", "could not find the")
    )


def _compose_legacy_anything_else(
    *,
    handle: str,
    other_handles: Optional[str],
    combined_following: str,
    interest_level: str,
    monthly_estimate: str,
    anything_else: Optional[str],
) -> Optional[str]:
    """Fold the new form's fields into one note for the legacy schema.

    Used only when migration 225 has not been applied yet and the new
    dedicated columns (handle, other_handles, combined_following,
    interest_level, monthly_estimate) don't exist. Nothing the applicant
    typed is lost — it lands in `anything_else` instead.
    """
    lines: list[str] = []
    handle_clean = (handle or "").strip()
    if handle_clean:
        lines.append(f"Handle: @{handle_clean.lstrip('@')}")
    other_clean = (other_handles or "").strip()
    if other_clean:
        lines.append(f"Other handles: {other_clean}")
    following_clean = (combined_following or "").strip()
    if following_clean:
        lines.append(f"Combined following: {following_clean}")
    interest_clean = (interest_level or "").strip()
    if interest_clean:
        lines.append(f"Interest: {interest_clean}")
    estimate_clean = (monthly_estimate or "").strip()
    if estimate_clean:
        lines.append(f"Est. people/month: {estimate_clean}")
    extra_clean = (anything_else or "").strip()
    if extra_clean:
        if lines:
            lines.append("")
        lines.append(f"Anything else: {extra_clean}")
    composed = "\n".join(lines).strip()
    return composed[:4000] or None


@router.post("/coach-application")
async def submit_coach_application(
    body: CoachApplicationRequest, request: Request
) -> dict[str, Any]:
    """Store one coach application from the new /coaching/applications form.

    Mirrors `submit_coach_partner_application` above (same duplicate check,
    same table), but never 500s just because migration 225 (the new columns)
    has not been applied to Supabase yet: on a missing-column error the
    insert is retried once with a legacy-shaped payload that preserves every
    answer, so submissions keep working while the migration lags.
    """
    if not body.agree_terms:
        raise HTTPException(
            status_code=422,
            detail="You must agree to be contacted about your application.",
        )

    email = body.email.strip().lower()
    at_index = email.find("@")
    if at_index <= 0 or "." not in email[at_index + 1 :]:
        raise HTTPException(status_code=422, detail="Enter a valid email address.")

    duplicate = _find_recent_coach_partner_application(email)
    if duplicate:
        raise HTTPException(
            status_code=409,
            detail="We already have your application on file. Our team will reach out if it's a fit.",
        )

    phone = (body.phone or "").strip() or None
    handle = body.handle.strip()
    other_handles = (body.other_handles or "").strip() or None
    combined_following = body.combined_following.strip()
    interest_level = body.interest_level.strip()
    monthly_estimate = body.monthly_estimate.strip()
    plans_offered = body.plans_offered.strip()
    unique_value = body.unique_value.strip()
    anything_else = (body.anything_else or "").strip() or None
    metadata = _compose_application_metadata(body)
    if metadata:
        anything_else = f"{anything_else}\n\n{metadata}".strip() if anything_else else metadata
    user_agent = (request.headers.get("user-agent") or "")[:500] or None

    payload = {
        "full_name": body.full_name.strip(),
        "email": email,
        "phone": phone,
        "handle": handle,
        "other_handles": other_handles,
        "combined_following": combined_following,
        "interest_level": interest_level,
        "monthly_estimate": monthly_estimate,
        "plans_offered": plans_offered,
        "unique_value": unique_value,
        "anything_else": anything_else,
        "source": "applications_v2",
        "agree_terms": True,
        "user_agent": user_agent,
    }

    supa = get_supabase()
    try:
        result = supa.table("coach_partner_applications").insert(payload).execute()
    except Exception as exc:  # noqa: BLE001
        if not _is_unknown_column_error(exc):
            _log.exception("coach application insert failed")
            raise HTTPException(
                status_code=500,
                detail="Could not submit right now. Please try again.",
            ) from exc

        _log.warning(
            "coach_partner_applications is missing the new application "
            "columns; falling back to the legacy insert shape. Run "
            "apps/api/sql/225_coach_application_questions.sql in the "
            "Supabase SQL editor. error=%s",
            exc,
        )
        legacy_payload = {
            "full_name": body.full_name.strip(),
            "email": email,
            "phone": phone,
            "instagram": handle,
            "tiktok": None,
            "youtube": None,
            "website_url": None,
            "niche": "Not specified",
            "community_size": combined_following,
            "current_monetization": None,
            "why_fitfo": unique_value,
            "community_plan": plans_offered,
            "anything_else": _compose_legacy_anything_else(
                handle=handle,
                other_handles=other_handles,
                combined_following=combined_following,
                interest_level=interest_level,
                monthly_estimate=monthly_estimate,
                anything_else=anything_else,
            ),
            "agree_terms": True,
            "user_agent": user_agent,
        }
        try:
            result = (
                supa.table("coach_partner_applications")
                .insert(legacy_payload)
                .execute()
            )
        except Exception as fallback_exc:  # noqa: BLE001
            _log.exception("coach application legacy-shape insert failed")
            raise HTTPException(
                status_code=500,
                detail="Could not submit right now. Please try again.",
            ) from fallback_exc

    row = (result.data or [{}])[0] if result.data else {}
    _notify_coach_application_email(payload, row)
    return {"ok": True, "id": row.get("id")}


_DEVELOPER_APPLICATION_DEFAULT_DEADLINE = "2026-07-24T23:59:00-04:00"
_DEVELOPER_APPLICATION_BUCKET = (
    os.environ.get("SUPABASE_DEVELOPER_APPLICATIONS_BUCKET")
    or "developer-applications"
).strip()
_DEVELOPER_APPLICATION_VIDEO_BUCKET = (
    os.environ.get("SUPABASE_DEVELOPER_APPLICATION_VIDEOS_BUCKET")
    or "developer-application-videos"
).strip()
_DEVELOPER_RESUME_MAX_BYTES = 10 * 1024 * 1024
_DEVELOPER_VIDEO_HARD_MAX_BYTES = 1024 * 1024 * 1024
_DEVELOPER_VIDEO_DEFAULT_MAX_BYTES = 50 * 1024 * 1024
_DEVELOPER_VIDEO_MAX_BYTES = min(
    int(
        os.environ.get("DEVELOPER_APPLICATION_VIDEO_MAX_BYTES")
        or _DEVELOPER_VIDEO_DEFAULT_MAX_BYTES
    ),
    _DEVELOPER_VIDEO_HARD_MAX_BYTES,
)
_DEVELOPER_RESUME_TYPES = {
    ".pdf": "application/pdf",
    ".doc": "application/msword",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
}
_DEVELOPER_VIDEO_TYPES = {
    ".mp4": "video/mp4",
    ".mov": "video/quicktime",
    ".m4v": "video/x-m4v",
    ".webm": "video/webm",
    ".avi": "video/x-msvideo",
    ".mpeg": "video/mpeg",
    ".mpg": "video/mpeg",
    ".3gp": "video/3gpp",
}

_DEVELOPER_APPLICATION_LEGACY_FIELDS = {
    "id",
    "full_name",
    "email",
    "age",
    "school",
    "github_url",
    "portfolio_url",
    "linkedin_url",
    "instagram_url",
    "video_url",
    "resume_path",
    "resume_filename",
    "resume_content_type",
    "agree_review",
    "user_agent",
}


def _legacy_developer_application_payload(payload: dict[str, Any]) -> dict[str, Any]:
    """Fit the current request into the pre-phone/video-upload table shape."""
    metadata = {
        "phone": payload.get("phone"),
        "video_path": payload.get("video_path"),
        "video_filename": payload.get("video_filename"),
        "video_content_type": payload.get("video_content_type"),
        "video_size_bytes": payload.get("video_size_bytes"),
    }
    legacy = {
        key: value
        for key, value in payload.items()
        if key in _DEVELOPER_APPLICATION_LEGACY_FIELDS
    }
    # The original schema required video_url. An empty string represents the
    # now-optional video when no public link was submitted.
    legacy["video_url"] = legacy.get("video_url") or ""
    legacy["admin_notes"] = join_legacy_metadata(metadata)
    return legacy


def _developer_application_deadline() -> datetime:
    raw = (
        os.environ.get("DEVELOPER_APPLICATION_DEADLINE")
        or _DEVELOPER_APPLICATION_DEFAULT_DEADLINE
    ).strip()
    try:
        parsed = datetime.fromisoformat(raw.replace("Z", "+00:00"))
    except ValueError:
        _log.error("invalid DEVELOPER_APPLICATION_DEADLINE=%r; using default", raw)
        parsed = datetime.fromisoformat(_DEVELOPER_APPLICATION_DEFAULT_DEADLINE)
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def _clean_application_url(value: Optional[str], *, label: str) -> Optional[str]:
    clean = (value or "").strip()
    if not clean:
        return None
    parsed = urlparse(clean)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise HTTPException(
            status_code=422,
            detail=f"{label} must be a complete http:// or https:// link.",
        )
    return clean


def _validate_developer_resume(filename: str, content: bytes) -> tuple[str, str]:
    suffix = Path(filename).suffix.lower()
    content_type = _DEVELOPER_RESUME_TYPES.get(suffix)
    if not content_type:
        raise HTTPException(
            status_code=422,
            detail="Resume must be a PDF, DOC, or DOCX file.",
        )
    if not content:
        raise HTTPException(status_code=422, detail="Resume file is empty.")
    if len(content) > _DEVELOPER_RESUME_MAX_BYTES:
        raise HTTPException(status_code=422, detail="Resume must be smaller than 10 MB.")

    valid_magic = (
        (suffix == ".pdf" and content.startswith(b"%PDF-"))
        or (suffix == ".doc" and content.startswith(bytes.fromhex("D0CF11E0")))
        or (suffix == ".docx" and content.startswith(b"PK"))
    )
    if not valid_magic:
        raise HTTPException(
            status_code=422,
            detail="Resume contents do not match the selected file type.",
        )
    return suffix, content_type


def _find_active_developer_application(email: str) -> Optional[dict[str, Any]]:
    supa = get_supabase()
    try:
        rows = (
            supa
            .table("developer_applications")
            .select(
                "id, status, created_at, video_url, video_path, video_filename, "
                "video_content_type, video_size_bytes, video_uploaded_at, admin_notes"
            )
            .ilike("email", email)
            .in_("status", ["new", "reviewing", "interview"])
            .order("created_at", desc=True)
            .limit(1)
            .execute()
            .data
            or []
        )
    except Exception as exc:
        if not is_missing_developer_application_column(exc):
            _log.exception("developer application duplicate check failed")
            return None
        try:
            rows = (
                supa.table("developer_applications")
                .select("id, status, created_at, video_url, admin_notes")
                .ilike("email", email)
                .in_("status", ["new", "reviewing", "interview"])
                .order("created_at", desc=True)
                .limit(1)
                .execute()
                .data
                or []
            )
        except Exception:
            _log.exception("developer application legacy duplicate check failed")
            return None
        if rows:
            metadata, _ = split_legacy_metadata(rows[0].get("admin_notes"))
            rows[0].update(metadata)
    return rows[0] if rows else None


def _validate_developer_video_metadata(
    filename: str,
    content_type: Optional[str],
    size_bytes: Optional[int],
) -> tuple[str, str, int]:
    clean_filename = Path(filename or "").name[:240]
    suffix = Path(clean_filename).suffix.lower()
    inferred_type = _DEVELOPER_VIDEO_TYPES.get(suffix)
    clean_type = (content_type or "").lower().split(";")[0].strip()
    if not inferred_type or (clean_type and clean_type not in _DEVELOPER_VIDEO_TYPES.values()):
        raise HTTPException(
            status_code=422,
            detail="Video must be an MP4, MOV, M4V, WebM, AVI, MPEG, or 3GP file.",
        )
    clean_size = int(size_bytes or 0)
    if clean_size <= 0:
        raise HTTPException(status_code=422, detail="Video file is empty.")
    if clean_size > _DEVELOPER_VIDEO_MAX_BYTES:
        raise HTTPException(
            status_code=422,
            detail=(
                "Video exceeds the current 50 MB upload limit. "
                "Paste a public video link instead."
            ),
        )
    return clean_filename, clean_type or inferred_type, clean_size


def _developer_video_tus_endpoint() -> str:
    # The browser uploads with a signed upload token (create_signed_upload_url)
    # passed in the `x-signature` header. Supabase only honors that header on the
    # `/upload/resumable/sign` route; the plain `/upload/resumable` route instead
    # demands an `Authorization: Bearer` token, which the public form has no way
    # to provide. Hitting the wrong route makes every file upload fail, so the
    # `/sign` suffix is required here.
    base = (os.environ.get("SUPABASE_URL") or "").strip().rstrip("/")
    parsed = urlparse(base)
    hostname = parsed.hostname or ""
    if hostname.endswith(".supabase.co"):
        project_ref = hostname.split(".", 1)[0]
        return (
            f"https://{project_ref}.storage.supabase.co"
            "/storage/v1/upload/resumable/sign"
        )
    if base:
        return f"{base}/storage/v1/upload/resumable/sign"
    raise RuntimeError("SUPABASE_URL is not configured")


def _create_developer_video_upload(path: str) -> dict[str, Any]:
    signed = (
        get_supabase()
        .storage.from_(_DEVELOPER_APPLICATION_VIDEO_BUCKET)
        .create_signed_upload_url(path)
    )
    token = signed.get("token") if isinstance(signed, dict) else None
    if not token:
        raise RuntimeError("Storage did not return a signed upload token")
    return {
        "token": token,
        "endpoint": _developer_video_tus_endpoint(),
        "bucket": _DEVELOPER_APPLICATION_VIDEO_BUCKET,
        "path": path,
        "max_bytes": _DEVELOPER_VIDEO_MAX_BYTES,
    }


def _mark_developer_video_uploaded(
    application: dict[str, Any],
    uploaded_at: str,
) -> None:
    """Mark a video ready on either the current or compatibility schema."""
    supa = get_supabase()
    application_id = str(application.get("id") or "").strip()
    try:
        (
            supa.table("developer_applications")
            .update({"video_uploaded_at": uploaded_at})
            .eq("id", application_id)
            .execute()
        )
        return
    except Exception as exc:
        if not is_missing_developer_application_column(exc):
            raise

    metadata, visible_notes = split_legacy_metadata(application.get("admin_notes"))
    metadata["video_uploaded_at"] = uploaded_at
    (
        supa.table("developer_applications")
        .update({"admin_notes": join_legacy_metadata(metadata, visible_notes)})
        .eq("id", application_id)
        .execute()
    )


@router.post("/developer-application")
async def submit_developer_application(
    request: Request,
    full_name: str = Form(...),
    email: str = Form(...),
    phone: str = Form(...),
    age: int = Form(...),
    school: str = Form(...),
    agree_review: bool = Form(...),
    resume: UploadFile = File(...),
    video_url: Optional[str] = Form(None),
    video_filename: Optional[str] = Form(None),
    video_content_type: Optional[str] = Form(None),
    video_size_bytes: Optional[int] = Form(None),
    github_url: Optional[str] = Form(None),
    portfolio_url: Optional[str] = Form(None),
    linkedin_url: Optional[str] = Form(None),
    instagram_url: Optional[str] = Form(None),
) -> dict[str, Any]:
    """Store a developer application and its private resume for admin review."""
    if datetime.now(timezone.utc) > _developer_application_deadline():
        raise HTTPException(
            status_code=410,
            detail="Developer applications closed Friday at 11:59 PM Eastern.",
        )

    clean_name = full_name.strip()
    clean_email = email.strip().lower()
    clean_phone = phone.strip()
    clean_school = school.strip()
    if not clean_name or len(clean_name) > 200:
        raise HTTPException(status_code=422, detail="Enter your full name.")
    if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", clean_email):
        raise HTTPException(status_code=422, detail="Enter a valid email address.")
    if len(clean_email) > 320:
        raise HTTPException(status_code=422, detail="Email address is too long.")
    phone_digits = re.sub(r"\D", "", clean_phone)
    if len(phone_digits) < 7 or len(clean_phone) > 60:
        raise HTTPException(status_code=422, detail="Enter a valid phone number.")
    if age < 13 or age > 100:
        raise HTTPException(status_code=422, detail="Age must be between 13 and 100.")
    if not clean_school or len(clean_school) > 240:
        raise HTTPException(status_code=422, detail="Enter your school.")
    if not agree_review:
        raise HTTPException(
            status_code=422,
            detail="You must agree to the application review terms.",
        )

    clean_video_url = _clean_application_url(video_url, label="Intro video")
    has_video_file = bool((video_filename or "").strip())
    clean_video_filename: Optional[str] = None
    clean_video_content_type: Optional[str] = None
    clean_video_size: Optional[int] = None
    if has_video_file:
        (
            clean_video_filename,
            clean_video_content_type,
            clean_video_size,
        ) = _validate_developer_video_metadata(
            video_filename or "",
            video_content_type,
            video_size_bytes,
        )
        clean_video_url = None
    links = {
        "github_url": _clean_application_url(github_url, label="GitHub"),
        "portfolio_url": _clean_application_url(portfolio_url, label="Portfolio"),
        "linkedin_url": _clean_application_url(linkedin_url, label="LinkedIn"),
        "instagram_url": _clean_application_url(instagram_url, label="Instagram"),
    }

    duplicate = _find_active_developer_application(clean_email)
    if duplicate:
        if clean_video_url:
            try:
                (
                    get_supabase()
                    .table("developer_applications")
                    .update({"video_url": clean_video_url})
                    .eq("id", duplicate["id"])
                    .execute()
                )
            except Exception:
                _log.exception("failed to attach video link to saved application")
            else:
                return {
                    "ok": True,
                    "id": duplicate["id"],
                    "application_already_saved": True,
                    "video_link_saved": True,
                }

        duplicate_video_path = str(duplicate.get("video_path") or "").strip()
        if duplicate_video_path and not duplicate.get("video_uploaded_at") and has_video_file:
            if (
                int(duplicate.get("video_size_bytes") or 0) != clean_video_size
                or str(duplicate.get("video_content_type") or "")
                != clean_video_content_type
            ):
                return {
                    "ok": True,
                    "id": duplicate["id"],
                    "application_already_saved": True,
                    "video_upload_skipped": True,
                }
            try:
                info = (
                    get_supabase()
                    .storage.from_(_DEVELOPER_APPLICATION_VIDEO_BUCKET)
                    .info(duplicate_video_path)
                )
            except Exception:
                info = None
            if info:
                now = datetime.now(timezone.utc).isoformat()
                _mark_developer_video_uploaded(duplicate, now)
                return {
                    "ok": True,
                    "id": duplicate["id"],
                    "application_already_saved": True,
                    "video_already_uploaded": True,
                }
            try:
                upload = _create_developer_video_upload(duplicate_video_path)
            except Exception as exc:
                _log.exception("developer video retry token creation failed")
                raise HTTPException(
                    status_code=500,
                    detail="Could not restart the video upload. Please try again.",
                ) from exc
            return {
                "ok": True,
                "id": duplicate["id"],
                "application_already_saved": True,
                "video_upload": upload,
                "resumed": True,
            }
        return {
            "ok": True,
            "id": duplicate["id"],
            "application_already_saved": True,
            "video_already_uploaded": bool(duplicate.get("video_uploaded_at")),
            "video_link_saved": bool(duplicate.get("video_url")),
        }

    original_filename = Path(resume.filename or "resume.pdf").name[:240]
    content = await resume.read(_DEVELOPER_RESUME_MAX_BYTES + 1)
    suffix, content_type = _validate_developer_resume(original_filename, content)
    safe_stem = re.sub(r"[^a-zA-Z0-9_-]+", "-", Path(original_filename).stem).strip("-")
    safe_filename = f"{safe_stem or 'resume'}{suffix}"
    application_id = str(uuid.uuid4())
    resume_path = f"{application_id}/{safe_filename}"
    video_path: Optional[str] = None
    if clean_video_filename:
        video_suffix = Path(clean_video_filename).suffix.lower()
        video_stem = re.sub(
            r"[^a-zA-Z0-9_-]+", "-", Path(clean_video_filename).stem
        ).strip("-")
        video_path = f"{application_id}/{video_stem or 'intro-video'}{video_suffix}"

    try:
        upload_bytes_to_storage(
            path=resume_path,
            content=content,
            content_type=content_type,
            upsert=False,
            bucket=_DEVELOPER_APPLICATION_BUCKET,
        )
    except Exception as exc:
        _log.exception("developer resume upload failed")
        raise HTTPException(
            status_code=500,
            detail="Could not upload your resume. Please try again.",
        ) from exc

    video_upload: Optional[dict[str, Any]] = None
    if video_path:
        try:
            video_upload = _create_developer_video_upload(video_path)
        except Exception as exc:
            _log.exception("developer video upload token creation failed")
            try:
                get_supabase().storage.from_(_DEVELOPER_APPLICATION_BUCKET).remove(
                    [resume_path]
                )
            except Exception:
                _log.exception("failed to clean up resume after video token failure")
            raise HTTPException(
                status_code=500,
                detail="Could not prepare the video upload. Please try again.",
            ) from exc

    payload = {
        "id": application_id,
        "full_name": clean_name,
        "email": clean_email,
        "phone": clean_phone,
        "age": age,
        "school": clean_school,
        **links,
        "video_url": clean_video_url,
        "video_path": video_path,
        "video_filename": clean_video_filename,
        "video_content_type": clean_video_content_type,
        "video_size_bytes": clean_video_size,
        "resume_path": resume_path,
        "resume_filename": original_filename,
        "resume_content_type": content_type,
        "agree_review": agree_review,
        "user_agent": (request.headers.get("user-agent") or "")[:500] or None,
    }
    insert_error: Exception | None = None
    try:
        result = get_supabase().table("developer_applications").insert(payload).execute()
    except Exception as initial_exc:
        insert_error = initial_exc
        if is_missing_developer_application_column(initial_exc):
            _log.warning(
                "developer applications schema is behind SQL 190; using compatibility insert"
            )
            try:
                result = (
                    get_supabase()
                    .table("developer_applications")
                    .insert(_legacy_developer_application_payload(payload))
                    .execute()
                )
            except Exception as fallback_exc:
                insert_error = fallback_exc
            else:
                insert_error = None
    if insert_error is not None:
        _log.error("developer application insert failed: %s", insert_error)
        try:
            get_supabase().storage.from_(_DEVELOPER_APPLICATION_BUCKET).remove(
                [resume_path]
            )
        except Exception:
            _log.exception("failed to clean up orphaned developer resume")
        raise HTTPException(
            status_code=500,
            detail="Could not save your application. Please try again.",
        ) from insert_error

    row = (result.data or [{}])[0] if result.data else {}
    return {
        "ok": True,
        "id": row.get("id") or application_id,
        "video_upload": video_upload,
    }


@router.post("/developer-application/{application_id}/video-complete")
def complete_developer_application_video(application_id: str) -> dict[str, Any]:
    """Verify a direct-to-storage video upload and mark it ready for admins."""
    supa = get_supabase()
    legacy_schema = False
    try:
        rows = (
            supa.table("developer_applications")
            .select("id, video_path, video_size_bytes, video_uploaded_at, admin_notes")
            .eq("id", application_id.strip())
            .limit(1)
            .execute()
            .data
            or []
        )
    except Exception as exc:
        if not is_missing_developer_application_column(exc):
            raise
        legacy_schema = True
        rows = (
            supa.table("developer_applications")
            .select("id, admin_notes")
            .eq("id", application_id.strip())
            .limit(1)
            .execute()
            .data
            or []
        )
    if not rows:
        raise HTTPException(status_code=404, detail="Application not found.")
    row = rows[0]
    legacy_metadata, visible_notes = split_legacy_metadata(row.get("admin_notes"))
    video_uploaded_at = row.get("video_uploaded_at") or legacy_metadata.get(
        "video_uploaded_at"
    )
    if video_uploaded_at:
        return {"ok": True}
    video_path = str(
        row.get("video_path") or legacy_metadata.get("video_path") or ""
    ).strip()
    if not video_path:
        raise HTTPException(status_code=422, detail="Application has no video upload.")
    # Confirm the object actually landed in storage before marking it ready.
    # `.info()` is the preferred probe, but its availability and response shape
    # vary across storage client versions, so treat any successful `.info()` as
    # proof of existence and fall back to a signed-URL probe (which only
    # succeeds for existing objects) when `.info()` is missing or raises. A
    # strict byte-for-byte size match is intentionally not required: resumable
    # (tus) uploads only finalize the object once every chunk has landed, so a
    # readable object is a complete one, and an over-strict check was leaving
    # fully uploaded videos stranded as "Upload pending".
    exists = False
    try:
        info = supa.storage.from_(_DEVELOPER_APPLICATION_VIDEO_BUCKET).info(video_path)
        exists = bool(info)
    except Exception:  # noqa: BLE001 - probe fallback below decides the outcome
        exists = False
    if not exists:
        exists = bool(
            create_signed_download_url_for_path(
                bucket=_DEVELOPER_APPLICATION_VIDEO_BUCKET,
                path=video_path,
                expires_in_seconds=60,
            )
        )
    if not exists:
        raise HTTPException(
            status_code=409,
            detail="Video upload is not complete yet.",
        )
    uploaded_at = datetime.now(timezone.utc).isoformat()
    update = {"video_uploaded_at": uploaded_at}
    if legacy_schema:
        legacy_metadata["video_uploaded_at"] = uploaded_at
        update = {
            "admin_notes": join_legacy_metadata(legacy_metadata, visible_notes)
        }
    (
        supa.table("developer_applications")
        .update(update)
        .eq("id", application_id.strip())
        .execute()
    )
    return {"ok": True}
