"""Client-facing coaching endpoints for the FitFo mobile app.

Authenticated by the FitFo profile JWT (require_profile_id) — NOT a coach token.
The coach links a client to a FitFo profile from the dashboard; these endpoints
resolve the linked coaching data and accept the client's write-backs.
"""


from typing import Any, Dict, List, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel, Field

from app.routers.deps import require_profile_id
from app.services import (
    coaching_checkins,
    coaching_client,
    coaching_client_testimonials,
    coaching_daily_dashboard,
    coaching_hub,
    coaching_nutrition_service,
    coaching_plan_delivery,
    coaching_programs,
    coaching_subscription,
    nutrition_ai,
    supabase_db,
    whisper,
)
from app.services.coaching_db import SupabaseNotConfiguredError
from app.services.coaching_subscription import AmbiguousSubscriptionError
from app.services.rate_limit import nutrition_media_limiter
from app.services.stripe_billing import StripeNotConfiguredError

import tempfile
import uuid
import json
from pathlib import Path

_CHECKIN_MAX_PHOTOS = 3
_CHECKIN_REQUIRED_ANGLES = ("front", "side", "back")


def _parse_photo_angles(raw: Optional[str], count: int) -> List[Optional[str]]:
    if not raw:
        return [None] * count
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        return [None] * count
    if not isinstance(parsed, list):
        return [None] * count
    angles: List[Optional[str]] = []
    for item in parsed[:count]:
        angle = str(item or "").strip().lower()
        angles.append(angle if angle in _CHECKIN_REQUIRED_ANGLES else None)
    while len(angles) < count:
        angles.append(None)
    return angles


def _parse_retained_photos(raw: Optional[str]) -> List[Dict[str, Any]]:
    if not raw:
        return []
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        return []
    if not isinstance(parsed, list):
        return []
    return coaching_checkins.normalize_photo_urls(parsed)


def _parse_questionnaire_form(raw: Optional[str]) -> Dict[str, Any]:
    if not raw or not raw.strip():
        return {}
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise HTTPException(status_code=400, detail="invalid_questionnaire_json") from exc
    if not isinstance(parsed, dict):
        raise HTTPException(status_code=400, detail="invalid_questionnaire_json")
    return coaching_checkins._clean_questionnaire(parsed)

router = APIRouter(prefix="/coaching/client", tags=["coaching-client"])


class WorkoutLogEntry(BaseModel):
    exercise_name: str = Field(..., min_length=1, max_length=200)
    set_number: int = Field(..., ge=1, le=20)
    reps: Optional[int] = Field(default=None, ge=0, le=100)
    weight_lbs: Optional[float] = Field(default=None, ge=0, le=2000)
    notes: Optional[str] = Field(default=None, max_length=500)


class WorkoutCompleteRequest(BaseModel):
    week: Optional[int] = None
    day: Optional[int] = None
    name: Optional[str] = Field(default=None, max_length=200)
    program_id: Optional[str] = None
    duration_min: Optional[int] = Field(default=None, ge=1, le=600)
    started_at: Optional[str] = None
    logs: Optional[List[WorkoutLogEntry]] = None


class WorkoutLogEditRequest(BaseModel):
    weight_lbs: Optional[float] = Field(default=None, ge=0, le=2000)
    reps: Optional[int] = Field(default=None, ge=0, le=100)


class ScheduleProgramAssignment(BaseModel):
    """Map a program training day to a calendar weekday (0=Mon … 6=Sun)."""

    day: int = Field(..., ge=1, le=14)
    weekday: int = Field(..., ge=0, le=6)


class ScheduleProgramRequest(BaseModel):
    week: Optional[int] = Field(default=1, ge=1, le=52)
    assignments: Optional[List[ScheduleProgramAssignment]] = None


class ScheduleCardioAssignment(BaseModel):
    id: str = Field(..., min_length=1, max_length=80)
    weekday: int = Field(..., ge=0, le=6)


class ScheduleCardioRequest(BaseModel):
    week: int = Field(default=1, ge=1, le=52)
    assignments: List[ScheduleCardioAssignment] = Field(..., min_length=1)


class CoachingCardioLogRequest(BaseModel):
    modality: str = Field(..., min_length=1, max_length=80)
    duration_min: int = Field(..., ge=1, le=360)
    notes: Optional[str] = Field(default=None, max_length=2000)
    source_cardio_id: Optional[str] = Field(default=None, max_length=80)
    program_week: Optional[int] = Field(default=None, ge=1, le=52)
    date: Optional[str] = None
    # Rich session details from the mobile cardio tracker.
    distance: Optional[float] = Field(default=None, ge=0, le=500)
    distance_unit: Optional[str] = Field(default=None, max_length=4)
    intensity: Optional[str] = Field(default=None, max_length=20)
    calories: Optional[int] = Field(default=None, ge=0, le=5000)
    avg_hr: Optional[int] = Field(default=None, ge=40, le=240)
    metrics: Optional[Dict[str, Any]] = None
    route: Optional[List[List[float]]] = Field(default=None, max_length=2500)


class ClaimRequest(BaseModel):
    code: str = Field(..., min_length=4, max_length=24)
    invite_code: Optional[str] = Field(default=None, max_length=24)


class CheckinRequest(BaseModel):
    """Daily check-in — objective vitals + optional pulse. Every field skippable."""

    date: Optional[str] = None
    # Rotating 1–5 tap answers: { question_id: 1..5 }
    pulse_answers: Optional[Dict[str, int]] = None
    answers: Optional[Dict[str, int]] = None
    workout_completed: Optional[str] = None
    nutrition_on_plan: Optional[str] = None
    weight: Optional[float] = None
    daily_steps: Optional[int] = Field(default=None, ge=0)
    cardio_minutes: Optional[int] = Field(default=None, ge=0)
    cardio_modality: Optional[str] = Field(default=None, max_length=40)
    mood: Optional[int] = Field(default=None, ge=1, le=5)
    sleep_hours: Optional[float] = None
    soreness: Optional[int] = Field(default=None, ge=1, le=5)
    hunger: Optional[int] = Field(default=None, ge=1, le=5)
    workout_hardness: Optional[int] = Field(default=None, ge=1, le=5)
    bored: Optional[str] = None
    notes: Optional[str] = Field(default=None, max_length=2000)
    photo_url: Optional[str] = Field(default=None, max_length=2048)
    photo_urls: Optional[List[Dict[str, Any]]] = None


class IntakeSubmissionRequest(BaseModel):
    preferred_name: Optional[str] = Field(default=None, max_length=80)
    primary_goal: str = Field(..., min_length=1, max_length=120)
    goal_detail: str = Field(..., min_length=1, max_length=2000)
    goal_timeframe: str = Field(..., min_length=1, max_length=120)
    experience_level: str = Field(..., min_length=1, max_length=80)
    training_days: List[str] = Field(default_factory=list, max_length=7)
    time_per_session: int = Field(..., ge=15, le=240)
    equipment: List[str] = Field(default_factory=list, max_length=20)
    nutrition_support: Optional[str] = Field(default="no_nutrition_guidance", max_length=120)
    food_restrictions: Optional[str] = Field(default=None, max_length=1000)
    injuries: Optional[str] = Field(default=None, max_length=2000)
    extra_notes: Optional[str] = Field(default=None, max_length=2000)
    # Extra questionnaire fields (weak points, recovery, intensity, pain_flags,
    # etc.) the mobile intake collects; persisted into intake.extra JSONB. Keys
    # are whitelisted server-side against client_training_profile.PROFILE_EXTRA_KEYS.
    extra: Optional[Dict[str, Any]] = Field(default=None)


class PlanChangeRequest(BaseModel):
    request: str = Field(..., min_length=3, max_length=2000)


class DislikedExerciseRequest(BaseModel):
    exercise_name: str = Field(..., min_length=2, max_length=200)


class CancelSubscriptionRequest(BaseModel):
    # Optional selectors — required only when the caller has more than one
    # active coaching subscription. With exactly one, both can be omitted.
    entitlement_id: Optional[str] = None
    coach_id: Optional[str] = None
    # Legacy free-text; ignored unless survey is absent (survey is required).
    reason: Optional[str] = Field(default=None, max_length=1000)
    # Required comprehensive exit survey (choices + long free-text answers).
    survey: Optional[Dict[str, Any]] = None


class ReactivateSubscriptionRequest(BaseModel):
    entitlement_id: Optional[str] = None
    coach_id: Optional[str] = None


class RetentionOfferRequest(BaseModel):
    entitlement_id: Optional[str] = None
    coach_id: Optional[str] = None


class SubmitTestimonialRequest(BaseModel):
    coach_id: str = Field(..., min_length=1)
    quote: str = Field(..., min_length=3, max_length=500)


class NutritionLogRequest(BaseModel):
    date: Optional[str] = None
    meal_name: Optional[str] = Field(default=None, max_length=200)
    meal_type: Optional[str] = Field(default=None, max_length=20)
    food_id: Optional[str] = Field(default=None, max_length=200)
    food_name: Optional[str] = Field(default=None, max_length=200)
    portion_g: Optional[float] = Field(default=None, ge=0, le=100000)
    portion_label: Optional[str] = Field(default=None, max_length=200)
    calories: Optional[int] = Field(default=None, ge=0, le=20000)
    protein_g: Optional[int] = Field(default=None, ge=0, le=2000)
    carbs_g: Optional[int] = Field(default=None, ge=0, le=2000)
    fat_g: Optional[int] = Field(default=None, ge=0, le=2000)
    notes: Optional[str] = Field(default=None, max_length=500)


class NutritionTargetsUpdateRequest(BaseModel):
    calories: Optional[int] = Field(default=None, ge=500, le=20000)
    protein_g: Optional[int] = Field(default=None, ge=0, le=1000)
    carbs_g: Optional[int] = Field(default=None, ge=0, le=2000)
    fat_g: Optional[int] = Field(default=None, ge=0, le=500)
    water_oz: Optional[int] = Field(default=None, ge=16, le=400)
    steps: Optional[int] = Field(default=None, ge=1000, le=100000)
    goal_tier: Optional[str] = Field(default=None, max_length=20)
    maintenance_calories: Optional[int] = Field(default=None, ge=500, le=20000)


class NutritionWaterRequest(BaseModel):
    glasses_delta: int = Field(default=1, ge=-24, le=24)
    date: Optional[str] = None


class NutritionStepsRequest(BaseModel):
    steps: int = Field(..., ge=0, le=200000)
    source: Optional[str] = Field(default="apple_health", max_length=32)
    date: Optional[str] = None


class NutritionAiRequest(BaseModel):
    message: str = Field(..., min_length=2, max_length=800)
    mode: str = Field(default="ask", max_length=20)


class NutritionMealRerollRequest(BaseModel):
    day: str = Field(..., min_length=3, max_length=3)
    meal_id: Optional[str] = Field(default=None, max_length=240)
    slot: Optional[str] = Field(default=None, max_length=40)


class NutritionGenerateRecipeRequest(BaseModel):
    prompt: str = Field(..., min_length=2, max_length=500)


@router.get("/me")
def client_me(profile_id: str = Depends(require_profile_id)) -> Dict[str, Any]:
    try:
        username = None
        prof = supabase_db.get_profile_by_id(profile_id)
        if prof:
            username = prof.get("username")
        return coaching_client.get_me(profile_id, my_username=username)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to load coaching: {exc}") from exc


@router.get("/hub")
def coaching_hub_payload(profile_id: str = Depends(require_profile_id)) -> Dict[str, Any]:
    """One payload for the mobile Coach Hub: active entitlements + per-coach
    check-in / live / chat-room state. Empty list when the user has no access."""
    try:
        return coaching_hub.get_hub(profile_id)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to load hub: {exc}") from exc


@router.get("/daily-dashboard")
def client_daily_dashboard(
    coach_id: Optional[str] = Query(None),
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    """Read-only Hub daily coaching command center (today + weekly progress)."""
    try:
        return coaching_daily_dashboard.get_daily_dashboard(
            profile_id, coach_id=(coach_id or None)
        )
    except PermissionError:
        raise HTTPException(status_code=403, detail="not_entitled")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to load daily dashboard: {exc}"
        ) from exc


@router.post("/claim")
def claim_coaching(
    body: ClaimRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    """Redeem a coaching claim code to link this account to the coach + offer."""
    try:
        return coaching_client.claim_entitlement(
            profile_id, body.code, invite_code=body.invite_code
        )
    except ValueError:
        raise HTTPException(status_code=400, detail="code_required")
    except LookupError:
        raise HTTPException(status_code=404, detail="invalid_code")
    except PermissionError:
        raise HTTPException(status_code=409, detail="code_already_claimed")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not claim code: {exc}") from exc


@router.get("/claim/preview")
def preview_claim_code(
    code: str = Query(..., min_length=1, max_length=64),
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    """Look up a claim code and return the coach/community it links to, WITHOUT
    redeeming it. Lets onboarding confirm who the user is joining before claim."""
    try:
        return coaching_client.preview_claim_code(profile_id, code)
    except ValueError:
        raise HTTPException(status_code=400, detail="code_required")
    except LookupError:
        raise HTTPException(status_code=404, detail="invalid_code")
    except PermissionError:
        raise HTTPException(status_code=409, detail="code_already_claimed")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not preview code: {exc}") from exc


@router.post("/workout-complete")
def workout_complete(
    body: WorkoutCompleteRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        return coaching_client.complete_workout(
            profile_id,
            week=body.week,
            day=body.day,
            name=body.name,
            program_id=body.program_id,
            duration_min=body.duration_min,
            started_at=body.started_at,
            logs=[entry.model_dump() for entry in (body.logs or [])],
        )
    except PermissionError:
        raise HTTPException(status_code=403, detail="not_linked")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not record workout: {exc}") from exc


@router.get("/sessions/{session_id}/workout-logs")
def get_session_workout_logs(
    session_id: str,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        logs = coaching_client.get_workout_logs_for_session(profile_id, session_id)
        return {"logs": logs}
    except PermissionError as exc:
        if str(exc) == "not_owner":
            raise HTTPException(status_code=403, detail="not_owner")
        raise HTTPException(status_code=403, detail="not_linked")
    except LookupError:
        raise HTTPException(status_code=404, detail="session_not_found")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not load workout logs: {exc}") from exc


@router.patch("/workout-logs/{log_id}")
def edit_workout_log(
    log_id: str,
    body: WorkoutLogEditRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        return coaching_client.update_workout_log(
            profile_id,
            log_id,
            weight_lbs=body.weight_lbs,
            reps=body.reps,
        )
    except PermissionError as exc:
        reason = str(exc)
        if reason == "not_owner":
            raise HTTPException(status_code=403, detail="not_owner")
        if reason == "edit_window_expired":
            raise HTTPException(status_code=403, detail="edit_window_expired")
        raise HTTPException(status_code=403, detail="not_linked")
    except LookupError:
        raise HTTPException(status_code=404, detail="log_not_found")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not update workout log: {exc}") from exc


@router.post("/schedule-program")
def schedule_program(
    body: ScheduleProgramRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    """Put the member's current coaching program week on their FitFo calendar."""
    from app.services.coaching_program_schedule import (
        _coach_display_name,
        schedule_program_week,
    )

    try:
        client = coaching_client.get_client_by_profile(profile_id)
        if not client:
            raise PermissionError("not_linked")
        active = coaching_programs._active_program(client["id"])
        if not active:
            raise LookupError("no_program")
        coach_name = _coach_display_name(client.get("coach_id"))
        assignment_payload = None
        if body.assignments is not None:
            assignment_payload = [
                {"day": row.day, "weekday": row.weekday} for row in body.assignments
            ]
        rows = schedule_program_week(
            profile_id=profile_id,
            program=active,
            week_number=body.week or 1,
            coach_name=coach_name,
            assignments=assignment_payload,
        )
        return {"scheduled_count": len(rows), "scheduled": rows}
    except PermissionError:
        raise HTTPException(status_code=403, detail="not_linked")
    except LookupError:
        raise HTTPException(status_code=404, detail="no_program")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not schedule program: {exc}") from exc


@router.post("/schedule-cardio")
def schedule_cardio(
    body: ScheduleCardioRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    """Remap prescribed cardio weekdays for the member's active program week."""
    from app.services import coaching_cardio_plan

    try:
        return coaching_cardio_plan.schedule_cardio_week(
            profile_id=profile_id,
            week_number=body.week,
            assignments=[row.model_dump() for row in body.assignments],
        )
    except PermissionError:
        raise HTTPException(status_code=403, detail="not_linked")
    except LookupError:
        raise HTTPException(status_code=404, detail="no_program")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not schedule cardio: {exc}") from exc


@router.post("/cardio-logs")
def create_cardio_log(
    body: CoachingCardioLogRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    """Log a completed prescribed (or ad-hoc) cardio session for the coach roster."""
    from app.services import coaching_cardio_plan

    try:
        row = coaching_cardio_plan.log_prescribed_cardio(
            profile_id=profile_id,
            modality=body.modality,
            duration_min=body.duration_min,
            notes=body.notes,
            source_cardio_id=body.source_cardio_id,
            program_week=body.program_week,
            log_date=body.date,
            distance=body.distance,
            distance_unit=body.distance_unit,
            intensity=body.intensity,
            calories=body.calories,
            avg_hr=body.avg_hr,
            metrics=body.metrics,
            route=body.route,
        )
        return {"log": row}
    except PermissionError:
        raise HTTPException(status_code=403, detail="not_linked")
    except LookupError:
        raise HTTPException(status_code=404, detail="no_program")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not log cardio: {exc}") from exc


@router.get("/intake")
def get_intake(profile_id: str = Depends(require_profile_id)) -> Dict[str, Any]:
    """Load the member's saved coaching brief for edit/resume."""
    try:
        intake = coaching_client.get_intake(profile_id)
        return {"intake": intake}
    except PermissionError:
        raise HTTPException(status_code=403, detail="not_linked")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not load intake: {exc}") from exc


@router.post("/intake")
async def submit_intake(
    request: Request,
    background_tasks: BackgroundTasks,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    """Save or update the client's training brief before their program is built.

    Accepts JSON (legacy) or multipart with ``payload`` JSON + front/side/back photos.
    """
    try:
        content_type = (request.headers.get("content-type") or "").lower()
        angled_photos: List[Dict[str, str]] = []
        body: Dict[str, Any]

        if "multipart/form-data" in content_type:
            form = await request.form()
            raw_payload = form.get("payload")
            if not isinstance(raw_payload, str) or not raw_payload.strip():
                raise HTTPException(status_code=400, detail="missing_intake_payload")
            try:
                parsed = json.loads(raw_payload)
            except json.JSONDecodeError as exc:
                raise HTTPException(status_code=400, detail="invalid_intake_payload") from exc
            if not isinstance(parsed, dict):
                raise HTTPException(status_code=400, detail="invalid_intake_payload")
            body = parsed

            angles_raw = form.get("photo_angles")
            try:
                angles = json.loads(angles_raw) if isinstance(angles_raw, str) else []
            except json.JSONDecodeError:
                angles = []
            if not isinstance(angles, list):
                angles = []

            uploads = form.getlist("photos") if hasattr(form, "getlist") else []
            for index, upload in enumerate(list(uploads)[:3]):
                if not hasattr(upload, "read"):
                    continue
                raw = await upload.read()
                if not raw:
                    continue
                angle = str(angles[index] if index < len(angles) else "").strip().lower()
                if angle not in ("front", "side", "back"):
                    angle = ("front", "side", "back")[index]
                slug = f"{angle}-{uuid.uuid4().hex[:8]}"
                url = supabase_db.upload_intake_photo_bytes(profile_id, slug, raw)
                angled_photos.append({"angle": angle, "url": url})
        else:
            payload = await request.json()
            if not isinstance(payload, dict):
                raise HTTPException(status_code=400, detail="invalid_intake_payload")
            body = payload

        # Pydantic-validate core fields without rejecting photo helpers.
        core = {
            key: body.get(key)
            for key in IntakeSubmissionRequest.model_fields
            if key in body
        }
        # Community quiz versions released before the short-flow mapper was
        # fixed send an empty goal_detail because that quiz has no free-text
        # goal step. Keep those installed clients working by deriving a useful
        # detail from the selected primary goal before Pydantic validation.
        if not str(core.get("goal_detail") or "").strip():
            primary_goal = str(core.get("primary_goal") or "").strip()
            if primary_goal:
                core["goal_detail"] = " ".join(
                    primary_goal.replace("_", " ").replace("-", " ").split()
                )
        validated = IntakeSubmissionRequest.model_validate(core)
        submit_body = validated.model_dump(exclude_none=True)
        if isinstance(body.get("retained_photos"), list):
            submit_body["retained_photos"] = body["retained_photos"]
        elif isinstance(body.get("photos"), list):
            # JSON clients may send hosted {angle,url} photos under `photos`.
            submit_body["retained_photos"] = body["photos"]

        result = coaching_client.submit_intake(
            profile_id,
            submit_body,
            angled_photos=angled_photos or None,
        )
        client_id = str(result.get("client_id") or "")
        if client_id:
            background_tasks.add_task(
                coaching_plan_delivery.process_queued_jobs_for_client,
                client_id,
            )
        background_tasks.add_task(coaching_plan_delivery.process_due_plan_jobs)
        return result
    except HTTPException:
        raise
    except coaching_client.MissingIntakePhotosError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except PermissionError:
        raise HTTPException(status_code=403, detail="not_linked")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not save intake: {exc}") from exc


@router.post("/exercise-preferences/dislike")
def dislike_exercise(
    body: DislikedExerciseRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    """Record an exercise the client dislikes so future plans avoid it."""
    try:
        return coaching_client.add_disliked_exercise(
            profile_id,
            body.exercise_name.strip(),
        )
    except PermissionError:
        raise HTTPException(status_code=403, detail="not_linked")
    except ValueError:
        raise HTTPException(status_code=400, detail="invalid_exercise_name")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=400,
            detail=f"Could not save exercise preference: {exc}",
        ) from exc


@router.post("/plan/change-request")
def request_plan_change(
    body: PlanChangeRequest,
    background_tasks: BackgroundTasks,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    """Queue an automated revised plan from the client's latest data."""
    try:
        job = coaching_plan_delivery.request_plan_change(
            profile_id, request=body.request.strip()
        )
        background_tasks.add_task(coaching_plan_delivery.process_due_plan_jobs)
        return {"ok": True, "status": job.get("status"), "deliver_at": job.get("deliver_at")}
    except PermissionError:
        raise HTTPException(status_code=403, detail="not_linked")
    except LookupError:
        raise HTTPException(status_code=409, detail="intake_required")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not request plan changes: {exc}") from exc


@router.get("/plan/nutrition-download")
def download_nutrition_plan(
    profile_id: str = Depends(require_profile_id),
) -> PlainTextResponse:
    """Download the current diet plan as a Markdown document."""
    try:
        client = coaching_client.get_client_by_profile(profile_id)
        if not client:
            raise HTTPException(status_code=403, detail="not_linked")
        markdown = coaching_plan_delivery.nutrition_download(str(client["id"]))
        if not markdown:
            raise HTTPException(status_code=404, detail="nutrition_plan_not_ready")
        return PlainTextResponse(
            markdown,
            headers={"Content-Disposition": 'attachment; filename="fitfo-nutrition-plan.md"'},
        )
    except HTTPException:
        raise
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not download nutrition plan: {exc}") from exc


@router.get("/nutrition")
def get_nutrition(
    on_date: Optional[str] = Query(default=None, max_length=10),
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    """Daily targets, today's logged meals + totals, and any weekly meal plan."""
    try:
        client = _require_linked_client(profile_id)
        return coaching_nutrition_service.get_client_nutrition(str(client["id"]), on_date=on_date)
    except HTTPException:
        raise
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not load nutrition: {exc}") from exc


@router.post("/nutrition/log")
def log_nutrition(
    body: NutritionLogRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    """Record a food/meal entry for the day."""
    try:
        client = _require_linked_client(profile_id)
        entry = coaching_nutrition_service.log_meal(
            str(client["id"]), body.model_dump(exclude_none=True)
        )
        return {"ok": True, "log": entry}
    except HTTPException:
        raise
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not log meal: {exc}") from exc


class NutritionLogBatchRequest(BaseModel):
    entries: List[NutritionLogRequest] = Field(..., min_length=1, max_length=40)


@router.post("/nutrition/log/batch")
def log_nutrition_batch(
    body: NutritionLogBatchRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    """Record many food entries in one request (multi-item meals / copy yesterday)."""
    try:
        client = _require_linked_client(profile_id)
        logs = coaching_nutrition_service.log_meals_batch(
            str(client["id"]),
            [entry.model_dump(exclude_none=True) for entry in body.entries],
        )
        return {"ok": True, "logs": logs}
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not log meals: {exc}") from exc


@router.patch("/nutrition/log/{log_id}")
def update_nutrition_log(
    log_id: str,
    body: NutritionLogRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    """Update one of the caller's logged meals in place."""
    try:
        client = _require_linked_client(profile_id)
        entry = coaching_nutrition_service.update_log(
            str(client["id"]), log_id, body.model_dump(exclude_none=True)
        )
        if not entry:
            raise HTTPException(status_code=404, detail="log_not_found")
        return {"ok": True, "log": entry}
    except HTTPException:
        raise
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not update log: {exc}") from exc


@router.delete("/nutrition/log/{log_id}")
def delete_nutrition_log(
    log_id: str,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    """Delete one of the caller's logged meals."""
    try:
        client = _require_linked_client(profile_id)
        deleted = coaching_nutrition_service.delete_log(str(client["id"]), log_id)
        if not deleted:
            raise HTTPException(status_code=404, detail="log_not_found")
        return {"ok": True}
    except HTTPException:
        raise
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not delete log: {exc}") from exc


@router.get("/nutrition/saved-meals")
def list_saved_meals(profile_id: str = Depends(require_profile_id)) -> Dict[str, Any]:
    client = _require_linked_client(profile_id)
    try:
        meals = coaching_nutrition_service.list_saved_meals(str(client["id"]))
        return {"meals": meals}
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not list saved meals: {exc}") from exc


class NutritionSavedMealRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    meal_type: Optional[str] = Field(default=None, max_length=20)
    items: List[Dict[str, Any]] = Field(default_factory=list)
    total_calories: Optional[int] = Field(default=None, ge=0, le=20000)
    total_protein_g: Optional[int] = Field(default=None, ge=0, le=2000)
    total_carbs_g: Optional[int] = Field(default=None, ge=0, le=2000)
    total_fat_g: Optional[int] = Field(default=None, ge=0, le=2000)


@router.post("/nutrition/saved-meals")
def create_saved_meal(
    body: NutritionSavedMealRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    client = _require_linked_client(profile_id)
    try:
        meal = coaching_nutrition_service.save_meal(
            str(client["id"]), body.model_dump(exclude_none=True)
        )
        return {"ok": True, "meal": meal}
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not save meal: {exc}") from exc


@router.put("/nutrition/saved-meals/{meal_id}")
def update_saved_meal(
    meal_id: str,
    body: NutritionSavedMealRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    client = _require_linked_client(profile_id)
    try:
        meal = coaching_nutrition_service.update_saved_meal(
            str(client["id"]), meal_id, body.model_dump(exclude_none=True)
        )
        if not meal:
            raise HTTPException(status_code=404, detail="meal_not_found")
        return {"ok": True, "meal": meal}
    except HTTPException:
        raise
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not update saved meal: {exc}") from exc


@router.delete("/nutrition/saved-meals/{meal_id}")
def delete_saved_meal(
    meal_id: str,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    client = _require_linked_client(profile_id)
    try:
        deleted = coaching_nutrition_service.delete_saved_meal(str(client["id"]), meal_id)
        if not deleted:
            raise HTTPException(status_code=404, detail="meal_not_found")
        return {"ok": True}
    except HTTPException:
        raise
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not delete saved meal: {exc}") from exc


@router.post("/nutrition/saved-meals/{meal_id}/touch")
def touch_saved_meal(
    meal_id: str,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    client = _require_linked_client(profile_id)
    try:
        meal = coaching_nutrition_service.touch_saved_meal(str(client["id"]), meal_id)
        if not meal:
            raise HTTPException(status_code=404, detail="meal_not_found")
        return {"ok": True, "meal": meal}
    except HTTPException:
        raise
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not update saved meal: {exc}") from exc


@router.patch("/nutrition/targets")
def update_nutrition_targets(
    body: NutritionTargetsUpdateRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        client = _require_linked_client(profile_id)
        targets = coaching_nutrition_service.update_targets(
            str(client["id"]), body.model_dump(exclude_none=True)
        )
        return {"ok": True, "targets": targets}
    except HTTPException:
        raise
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not update targets: {exc}") from exc


def _require_linked_client(profile_id: str) -> Dict[str, Any]:
    """Nutrition for coaching members, or FitFo Pro self-serve Fuel access."""
    try:
        client = coaching_client.ensure_nutrition_client_for_profile(profile_id)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    if not client:
        raise HTTPException(status_code=403, detail="not_linked")
    return client


@router.get("/nutrition/foods/search")
def search_nutrition_foods(
    q: str = Query(default="", max_length=120),
    limit: int = Query(default=16, ge=1, le=40),
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    _require_linked_client(profile_id)
    try:
        foods = coaching_nutrition_service.search_foods(q, limit=limit)
        return {"foods": foods}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not search foods: {exc}") from exc


@router.get("/nutrition/foods/{food_id}")
def get_nutrition_food_details(
    food_id: str,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    """Portion + nutrient detail for one food (``fdc:<id>`` or a staple id)."""
    _require_linked_client(profile_id)
    try:
        food = coaching_nutrition_service.get_food_details(food_id)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not load food: {exc}") from exc
    if not food:
        raise HTTPException(status_code=404, detail="food_not_found")
    return {"food": food}


@router.post("/nutrition/water")
def log_nutrition_water(
    body: NutritionWaterRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        client = _require_linked_client(profile_id)
        water = coaching_nutrition_service.add_water(
            str(client["id"]),
            glasses_delta=body.glasses_delta,
            on_date=body.date,
        )
        return {"ok": True, "water": water}
    except HTTPException:
        raise
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not log water: {exc}") from exc


@router.post("/nutrition/steps")
def sync_nutrition_steps(
    body: NutritionStepsRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        client = _require_linked_client(profile_id)
        steps = coaching_nutrition_service.sync_steps(
            str(client["id"]),
            body.steps,
            source=body.source or "manual",
            on_date=body.date,
        )
        return {"ok": True, "steps": steps}
    except HTTPException:
        raise
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not sync steps: {exc}") from exc


@router.post("/nutrition/ai")
async def nutrition_ai_assist(
    body: NutritionAiRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        client = _require_linked_client(profile_id)
        client_id = str(client["id"])
        context = coaching_nutrition_service.build_ai_context(client_id)
        mode = (body.mode or "ask").strip().lower()
        if mode == "parse_meal":
            result = await nutrition_ai.parse_meal_description(
                body.message,
                targets=context.get("targets"),
            )
            return {"ok": True, "mode": "parse_meal", "result": result}
        answer = await nutrition_ai.answer_nutrition_question(body.message, context=context)
        return {"ok": True, "mode": "ask", "result": answer}
    except HTTPException:
        raise
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Nutrition AI unavailable: {exc}") from exc


_NUTRITION_MEDIA_RATE_LIMIT = 10
_NUTRITION_MEDIA_RATE_WINDOW_SECONDS = 60.0
_NUTRITION_MAX_AUDIO_BYTES = 15 * 1024 * 1024
_NUTRITION_MAX_IMAGE_BYTES = 12 * 1024 * 1024
_NUTRITION_AUDIO_SUFFIXES = (".m4a", ".mp4", ".mp3", ".wav", ".webm", ".ogg", ".aac")


def _check_nutrition_media_rate(profile_id: str) -> None:
    if not nutrition_media_limiter.check(
        profile_id,
        limit=_NUTRITION_MEDIA_RATE_LIMIT,
        window_seconds=_NUTRITION_MEDIA_RATE_WINDOW_SECONDS,
    ):
        raise HTTPException(
            status_code=429,
            detail="You're logging too quickly. Please wait a moment.",
        )


def _audio_suffix(upload: UploadFile) -> str:
    name = (upload.filename or "").lower()
    for ext in _NUTRITION_AUDIO_SUFFIXES:
        if name.endswith(ext):
            return ext
    content_type = (upload.content_type or "").lower()
    if "wav" in content_type:
        return ".wav"
    if "mpeg" in content_type or "mp3" in content_type:
        return ".mp3"
    return ".m4a"


@router.post("/nutrition/transcribe")
async def transcribe_nutrition_speech(
    audio: UploadFile = File(...),
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    """Speech-to-text for voice meal logging. Returns the raw transcript;
    the client feeds it into /nutrition/ai (mode=parse_meal) for macros."""
    _require_linked_client(profile_id)
    _check_nutrition_media_rate(profile_id)
    content_type = (audio.content_type or "").lower()
    if content_type and not (
        content_type.startswith("audio/") or content_type == "application/octet-stream"
    ):
        raise HTTPException(status_code=400, detail=f"Unsupported audio type: {content_type}.")
    raw = await audio.read()
    if not raw:
        raise HTTPException(status_code=400, detail="The recording was empty.")
    if len(raw) > _NUTRITION_MAX_AUDIO_BYTES:
        raise HTTPException(
            status_code=400,
            detail="That recording is too long. Keep it under a couple of minutes.",
        )

    tmp_path: Optional[Path] = None
    try:
        with tempfile.NamedTemporaryFile(suffix=_audio_suffix(audio), delete=False) as tmp:
            tmp.write(raw)
            tmp_path = Path(tmp.name)
        transcription = await whisper.transcribe_file(tmp_path)
    except whisper.WhisperError as exc:
        raise HTTPException(status_code=503, detail="Transcription is unavailable right now.") from exc
    finally:
        if tmp_path is not None:
            tmp_path.unlink(missing_ok=True)

    text = str((transcription or {}).get("text") or "").strip()
    if not text:
        raise HTTPException(status_code=400, detail="Could not hear any speech in that recording.")
    return {"text": text}


@router.post("/nutrition/photo")
async def parse_nutrition_photo(
    photo: UploadFile = File(...),
    note: Optional[str] = Form(default=None),
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    """Identify foods + macros from a meal photo. Returns the same
    NutritionAiParseResult shape as /nutrition/ai (mode=parse_meal)."""
    client = _require_linked_client(profile_id)
    _check_nutrition_media_rate(profile_id)
    content_type = (photo.content_type or "image/jpeg").lower()
    if not content_type.startswith("image/"):
        raise HTTPException(status_code=400, detail=f"Unsupported image type: {content_type}.")
    raw = await photo.read()
    if not raw:
        raise HTTPException(status_code=400, detail="The photo was empty.")
    if len(raw) > _NUTRITION_MAX_IMAGE_BYTES:
        raise HTTPException(status_code=400, detail="That photo is too large. Try a smaller one.")

    try:
        context = coaching_nutrition_service.build_ai_context(str(client["id"]))
        result = await nutrition_ai.parse_meal_photo(
            raw,
            content_type=content_type,
            note=note,
            targets=context.get("targets"),
        )
        return {"ok": True, "mode": "parse_photo", "result": result}
    except HTTPException:
        raise
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not analyze that photo: {exc}") from exc


@router.post("/nutrition/generate-plan")
def generate_nutrition_meal_plan(
    background_tasks: BackgroundTasks,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    """Kick off (best-effort) weekly meal-plan generation via fitfo-planner."""
    try:
        client = _require_linked_client(profile_id)
        client_id = str(client["id"])
        result = coaching_nutrition_service.generate_meal_plan(client_id)
        if result.get("status") == "local":
            # No fitfo-planner deployed: generate in-process (Culin port).
            background_tasks.add_task(
                coaching_nutrition_service.generate_meal_plan_local, client_id
            )
            return {"status": "queued", "mode": "local"}
        job_id = result.get("job_id")
        if result.get("status") == "queued" and job_id:
            background_tasks.add_task(
                coaching_nutrition_service.await_and_store_meal_plan, client_id, job_id
            )
        return result
    except HTTPException:
        raise
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not generate meal plan: {exc}") from exc


@router.post("/nutrition/reroll-meal")
def reroll_nutrition_meal(
    body: NutritionMealRerollRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    """Replace one suggested recipe for the signed-in member."""
    try:
        client = _require_linked_client(profile_id)
        result = coaching_nutrition_service.reroll_client_meal(
            str(client["id"]),
            day=body.day,
            meal_id=body.meal_id,
            slot=body.slot,
        )
        return {
            "status": result.get("status"),
            "meal": result.get("meal"),
            "meal_plan": result.get("meal_plan"),
        }
    except HTTPException:
        raise
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not reroll meal: {exc}") from exc


@router.post("/nutrition/generate-recipe")
def generate_nutrition_recipe(
    body: NutritionGenerateRecipeRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    """Generate one cookable recipe from a description or ingredient list."""
    try:
        client = _require_linked_client(profile_id)
        result = coaching_nutrition_service.generate_client_recipe(
            str(client["id"]),
            prompt=body.prompt,
        )
        return {
            "status": result.get("status"),
            "meal": result.get("meal"),
        }
    except HTTPException:
        raise
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not generate recipe: {exc}") from exc


def _await_and_store_meal_plan(client_id: str, job_id: str) -> None:
    coaching_nutrition_service.await_and_store_meal_plan(client_id, job_id)


@router.get("/checkin/today")
def checkin_today(
    date: Optional[str] = Query(default=None),
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        return coaching_client.get_today_checkin(profile_id, on_date=date)
    except PermissionError:
        raise HTTPException(status_code=403, detail="not_linked")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        # Never surface a raw 500 "Internal Server Error" on this screen.
        raise HTTPException(
            status_code=400, detail=f"Could not load check-in: {exc}"
        ) from exc


@router.get("/checkin/history")
def checkin_history(
    limit: int = Query(default=60, ge=1, le=365),
    profile_id: str = Depends(require_profile_id),
) -> List[Dict[str, Any]]:
    """Past daily check-ins for the member (newest first) for their review screen."""
    try:
        return coaching_client.list_daily_checkins(profile_id, limit=limit)
    except PermissionError:
        raise HTTPException(status_code=403, detail="not_linked")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=400, detail=f"Could not load check-in history: {exc}"
        ) from exc


@router.post("/checkin")
def checkin(
    body: CheckinRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        return coaching_client.submit_checkin(profile_id, body.model_dump(exclude_none=True))
    except PermissionError:
        raise HTTPException(status_code=403, detail="not_linked")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not save check-in: {exc}") from exc


@router.post("/checkin/photo")
@router.post("/checkin/media")
async def upload_daily_checkin_media(
    file: UploadFile = File(...),
    angle: Optional[str] = Form(default=None),
    duration_sec: Optional[float] = Form(default=None),
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    """Upload one progress photo or short (≤10s) video for the daily check-in."""
    from app.services import supabase_db

    client = coaching_client.get_client_by_profile(profile_id)
    if not client:
        raise HTTPException(status_code=403, detail="not_linked")
    raw = await file.read()
    if not raw:
        raise HTTPException(status_code=400, detail="empty_media")
    slug = f"daily-{(angle or 'media').strip().lower()}-{uuid.uuid4().hex[:8]}"
    try:
        url, is_video = supabase_db.upload_checkin_media_bytes(
            profile_id,
            slug,
            raw,
            content_type=file.content_type,
            filename=file.filename,
            duration_sec=duration_sec,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    cleaned_angle = (angle or "").strip().lower() or None
    if cleaned_angle not in {"front", "side", "back"}:
        cleaned_angle = None
    kind = "video" if is_video else "photo"
    payload: Dict[str, Any] = {
        "photo_url": url,
        "url": url,
        "angle": cleaned_angle or "",
        "kind": kind,
    }
    if is_video and duration_sec is not None:
        payload["duration_sec"] = duration_sec
    return payload


async def _weekly_checkin_video_entry(
    profile_id: str,
    video: Optional[UploadFile],
    duration_sec: Optional[float],
) -> Optional[Dict[str, Any]]:
    if not video:
        return None
    from app.services import supabase_db

    raw = await video.read()
    if not raw:
        return None
    slug = f"video-{uuid.uuid4().hex[:8]}"
    url, is_video = supabase_db.upload_checkin_media_bytes(
        profile_id,
        slug,
        raw,
        content_type=video.content_type,
        filename=video.filename,
        duration_sec=duration_sec,
    )
    if not is_video:
        raise ValueError("expected_video")
    entry: Dict[str, Any] = {"url": url, "kind": "video", "angle": None}
    if duration_sec is not None:
        entry["duration_sec"] = duration_sec
    return entry


# ── Weekly check-ins (Coach Hub) ─────────────────────────────────────────


@router.get("/checkins/status")
def weekly_checkin_status(
    coach_id: str,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    """Current-week check-in status for the member's coach (entitlement-gated)."""
    try:
        return coaching_checkins.get_status(profile_id, coach_id)
    except PermissionError:
        raise HTTPException(status_code=403, detail="no_entitlement")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to load check-in status: {exc}") from exc


@router.get("/checkins")
def weekly_checkin_history(
    coach_id: str,
    profile_id: str = Depends(require_profile_id),
) -> List[Dict[str, Any]]:
    """Past check-ins (newest first) for the check-in hub's trend + photo grid."""
    try:
        return coaching_checkins.list_for_client(profile_id, coach_id)
    except PermissionError:
        raise HTTPException(status_code=403, detail="no_entitlement")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to load check-ins: {exc}") from exc


@router.post("/checkins", status_code=201)
async def submit_weekly_checkin(
    coach_id: str = Form(...),
    weight: Optional[float] = Form(default=None),
    notes: Optional[str] = Form(default=None),
    questionnaire: Optional[str] = Form(default=None),
    photo_angles: Optional[str] = Form(default=None),
    photos: List[UploadFile] = File(default_factory=list),
    video: Optional[UploadFile] = File(default=None),
    video_duration_sec: Optional[float] = Form(default=None),
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    """Submit this week's check-in: weight, notes, questionnaire, and progress photos."""
    photo_urls: List[Dict[str, Any]] = []
    try:
        uploads = list(photos or [])[:_CHECKIN_MAX_PHOTOS]
        angles = _parse_photo_angles(photo_angles, len(uploads))
        for index, upload in enumerate(uploads):
            raw = await upload.read()
            if not raw:
                continue
            angle = angles[index]
            if not angle and index < len(_CHECKIN_REQUIRED_ANGLES):
                angle = _CHECKIN_REQUIRED_ANGLES[index]
            slug = f"{angle or index}-{uuid.uuid4().hex[:8]}"
            url = supabase_db.upload_checkin_photo_bytes(profile_id, slug, raw)
            photo_urls.append({"url": url, "angle": angle, "kind": "photo"})
        video_entry = await _weekly_checkin_video_entry(
            profile_id, video, video_duration_sec
        )
        if video_entry:
            photo_urls.append(video_entry)

        return coaching_checkins.submit(
            profile_id,
            coach_id,
            weight=weight,
            notes=notes,
            photo_urls=photo_urls,
            questionnaire=_parse_questionnaire_form(questionnaire),
        )
    except HTTPException:
        raise
    except coaching_checkins.MissingProgressPhotosError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except coaching_checkins.AlreadySubmittedTodayError:
        raise HTTPException(status_code=409, detail="already_submitted_today")
    except coaching_checkins.AlreadySubmittedError:
        raise HTTPException(status_code=409, detail="already_submitted_today")
    except coaching_checkins.CheckinNotOpenError:
        raise HTTPException(status_code=403, detail="full_checkin_monday_only")
    except PermissionError:
        raise HTTPException(status_code=403, detail="no_entitlement")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not save check-in: {exc}") from exc


@router.get("/checkins/{checkin_id}")
def weekly_checkin_detail(
    checkin_id: str,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        return coaching_checkins.get_detail(profile_id, checkin_id)
    except LookupError:
        raise HTTPException(status_code=404, detail="checkin_not_found")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to load check-in: {exc}") from exc


@router.post("/checkins/{checkin_id}/viewed")
def weekly_checkin_mark_viewed(
    checkin_id: str,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    """Client acknowledges a completed coach weekly review."""
    try:
        return coaching_checkins.mark_client_viewed(profile_id, checkin_id)
    except LookupError:
        raise HTTPException(status_code=404, detail="checkin_not_found")
    except PermissionError as exc:
        raise HTTPException(status_code=409, detail=str(exc) or "not_reviewed") from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not mark review viewed: {exc}") from exc


@router.patch("/checkins/{checkin_id}")
async def update_weekly_checkin(
    checkin_id: str,
    weight: Optional[float] = Form(default=None),
    notes: Optional[str] = Form(default=None),
    questionnaire: Optional[str] = Form(default=None),
    photos: List[UploadFile] = File(default_factory=list),
    photo_angles: Optional[str] = Form(default=None),
    retained_photo_urls: Optional[str] = Form(default=None),
    video: Optional[UploadFile] = File(default=None),
    video_duration_sec: Optional[float] = Form(default=None),
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    """Update an existing check-in (weight, notes, questionnaire, and/or photos)."""
    photo_urls: Optional[List[Dict[str, Any]]] = None
    replace_photos = False
    try:
        retained = _parse_retained_photos(retained_photo_urls)
        uploaded: List[Dict[str, Any]] = []
        if photos:
            uploads = list(photos or [])[:_CHECKIN_MAX_PHOTOS]
            angles = _parse_photo_angles(photo_angles, len(uploads))
            for index, upload in enumerate(uploads):
                raw = await upload.read()
                if not raw:
                    continue
                angle = angles[index]
                slug = f"{angle or index}-{uuid.uuid4().hex[:8]}"
                url = supabase_db.upload_checkin_photo_bytes(profile_id, slug, raw)
                uploaded.append({"url": url, "angle": angle, "kind": "photo"})

        if retained_photo_urls is not None or uploaded:
            replace_photos = True
            # retained_photo_urls may be a legacy string URL list.
            if retained_photo_urls is not None and not retained:
                try:
                    legacy = json.loads(retained_photo_urls)
                except json.JSONDecodeError:
                    legacy = []
                if isinstance(legacy, list):
                    retained = coaching_checkins.normalize_photo_urls(legacy)
            photo_urls = [
                entry
                for entry in (retained + uploaded)
                if str(entry.get("kind") or "photo").lower() != "video"
            ]
            for entry in retained:
                if str(entry.get("kind") or "").lower() == "video":
                    photo_urls.append(entry)
        video_entry = await _weekly_checkin_video_entry(
            profile_id, video, video_duration_sec
        )
        if video_entry:
            replace_photos = True
            if photo_urls is None:
                photo_urls = []
            photo_urls = [
                entry
                for entry in photo_urls
                if str(entry.get("kind") or "").lower() != "video"
            ] + [video_entry]

        return coaching_checkins.update(
            profile_id,
            checkin_id,
            weight=weight,
            notes=notes,
            photo_urls=photo_urls,
            replace_photos=replace_photos,
            questionnaire=_parse_questionnaire_form(questionnaire) if questionnaire else None,
        )
    except HTTPException:
        raise
    except coaching_checkins.MissingProgressPhotosError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except LookupError:
        raise HTTPException(status_code=404, detail="checkin_not_found")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not update check-in: {exc}") from exc


# ── Subscription management (client-facing cancel / reactivate) ──────────
#
# All three endpoints act ONLY on the authenticated profile's own
# subscriptions (resolved by profile_id in the service), so a client can never
# touch another account's coaching. The Stripe webhook reconciles the final
# access state; these just request the change and stamp the audit trail.


@router.get("/subscriptions")
def list_my_subscriptions(
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    """The caller's cancellable coaching subscriptions with billing state."""
    try:
        return coaching_subscription.list_subscriptions(profile_id)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to load subscriptions: {exc}") from exc


@router.post("/subscription/cancel")
async def cancel_my_subscription(
    body: CancelSubscriptionRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    """Cancel the caller's coaching subscription at the end of the paid period.

    Requires a completed exit survey with long free-text answers. Answers are
    length-checked and AI-reviewed for substance before Stripe is updated.
    Self-service only: the JWT profile can cancel only its own entitlement.
    """
    from app.services import coaching_cancel_survey

    try:
        normalized = await coaching_cancel_survey.validate_cancel_survey(body.survey)
    except coaching_cancel_survey.CancelSurveyError as exc:
        raise HTTPException(status_code=422, detail=exc.http_detail()) from exc

    reason = coaching_cancel_survey.compose_cancellation_reason(normalized)
    try:
        return coaching_subscription.cancel_subscription(
            profile_id,
            entitlement_id=body.entitlement_id,
            coach_id=body.coach_id,
            reason=reason,
            survey=normalized,
        )
    except AmbiguousSubscriptionError:
        raise HTTPException(status_code=409, detail="multiple_subscriptions")
    except LookupError:
        raise HTTPException(status_code=409, detail="no_subscription")
    except StripeNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Could not cancel subscription: {exc}") from exc


@router.post("/subscription/reactivate")
def reactivate_my_subscription(
    body: ReactivateSubscriptionRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    """Undo a pending cancellation so the subscription keeps renewing."""
    try:
        return coaching_subscription.reactivate_subscription(
            profile_id,
            entitlement_id=body.entitlement_id,
            coach_id=body.coach_id,
        )
    except AmbiguousSubscriptionError:
        raise HTTPException(status_code=409, detail="multiple_subscriptions")
    except LookupError:
        raise HTTPException(status_code=409, detail="no_subscription")
    except StripeNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Could not reactivate subscription: {exc}") from exc


@router.post("/subscription/retention-offer")
def accept_retention_offer(
    body: RetentionOfferRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    """Stay subscribed with 50% off the next coaching invoice (cancel retention)."""
    try:
        return coaching_subscription.apply_retention_discount(
            profile_id,
            entitlement_id=body.entitlement_id,
            coach_id=body.coach_id,
        )
    except AmbiguousSubscriptionError:
        raise HTTPException(status_code=409, detail="multiple_subscriptions")
    except LookupError:
        raise HTTPException(status_code=409, detail="no_subscription")
    except StripeNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=502, detail=f"Could not apply retention offer: {exc}"
        ) from exc


@router.get("/community-invite")
def get_community_invite(
    coach_id: str = Query(..., min_length=1),
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    """Shareable community invite — friends join, you get 50% off next month."""
    from app.services import coaching_community_invites

    try:
        # Retry any stuck rewards if this member now has a Stripe subscription.
        coaching_community_invites.retry_pending_rewards_for_profile(profile_id)
        invite = coaching_community_invites.get_or_create_invite(
            profile_id, coach_id=coach_id
        )
        invite["referrals"] = coaching_community_invites.list_my_referrals(
            profile_id, coach_id=coach_id
        )
        return invite
    except coaching_community_invites.CommunityInviteError as exc:
        raise HTTPException(status_code=400, detail=exc.code) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=502, detail=f"Could not load community invite: {exc}"
        ) from exc


@router.post("/testimonials", status_code=201)
def submit_client_testimonial(
    body: SubmitTestimonialRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    """Submit a testimonial for a coach after at least 2 weeks of coaching."""
    try:
        return coaching_client_testimonials.submit(
            profile_id,
            body.coach_id,
            quote=body.quote,
        )
    except PermissionError:
        raise HTTPException(status_code=403, detail="no_entitlement")
    except coaching_client_testimonials.TestimonialLockedError as exc:
        raise HTTPException(
            status_code=403,
            detail={"code": "testimonial_locked", "daysRemaining": exc.days_remaining},
        ) from exc
    except coaching_client_testimonials.TestimonialAlreadySubmittedError:
        raise HTTPException(status_code=409, detail="testimonial_already_submitted")
    except ValueError as exc:
        code = str(exc)
        if code in {"quote_too_short", "quote_too_long"}:
            raise HTTPException(status_code=400, detail=code) from exc
        raise HTTPException(status_code=400, detail="invalid_quote") from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Could not save testimonial: {exc}") from exc
