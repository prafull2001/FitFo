from datetime import date

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Response, status
from pydantic import BaseModel

from app.routers.deps import require_profile_id
from app.schemas.workout_persistence import (
    CompletedWorkoutCreateRequest,
    CompletedWorkoutResponse,
    CompletedWorkoutUpdateRequest,
    FitFoWorkoutScoreRequest,
    FitFoWorkoutScoreResponse,
)
from app.services import (
    challenge_engine,
    community_wins,
    friend_challenge_engine,
    friend_notifications,
    fitfo_workout_score_ai,
    lift_weight_limits,
    posthog_server,
    rest_day_streak,
    streak_freeze,
    supabase_db,
)
from app.services.schema_migrations import (
    is_missing_table_error,
    missing_table_http_detail,
)

router = APIRouter(prefix="/completed-workouts", tags=["completed-workouts"])

_STREAK_FREEZE_MIGRATION_FILE = "211_streak_freeze.sql"


def _streak_freeze_guard(exc: Exception) -> None:
    """Re-raise DB 'table missing' as a clean 503 with the migration hint."""
    if is_missing_table_error(exc, "profile_streak_freezes"):
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=missing_table_http_detail(
                "profile_streak_freezes", _STREAK_FREEZE_MIGRATION_FILE
            ),
        ) from exc


class StreakFreezesResponse(BaseModel):
    balance: int
    max_balance: int
    freezes: list[dict]
    freezable_days: list[str]


class StreakFreezeConsumeRequest(BaseModel):
    local_date: str | None = None


# Maps streak_freeze.StreakFreezeError codes to HTTP status. Mirrors the
# error-mapping style of /rest-day below: 400 for a bad/out-of-range date,
# 409 for a day that is already spoken for, 402 for "you have none to spend".
_STREAK_FREEZE_STATUS_BY_CODE = {
    "not_a_past_day": status.HTTP_400_BAD_REQUEST,
    "too_old": status.HTTP_400_BAD_REQUEST,
    "real_workout_exists": status.HTTP_409_CONFLICT,
    "already_covered": status.HTTP_409_CONFLICT,
    "no_freezes": status.HTTP_402_PAYMENT_REQUIRED,
    "workout_insert_failed": status.HTTP_500_INTERNAL_SERVER_ERROR,
}


@router.get("", response_model=list[CompletedWorkoutResponse])
def list_completed_workouts(
    profile_id: str = Depends(require_profile_id),
) -> list[CompletedWorkoutResponse]:
    try:
        # Workout history queries are always filtered to the authenticated account.
        rows = supabase_db.list_completed_workouts(profile_id)
        return [CompletedWorkoutResponse(**row) for row in rows]
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to load workout history: {exc}") from exc


@router.post("/fitfo-score", response_model=FitFoWorkoutScoreResponse)
async def compute_fitfo_workout_score(
    body: FitFoWorkoutScoreRequest,
    profile_id: str = Depends(require_profile_id),
) -> FitFoWorkoutScoreResponse:
    del profile_id
    try:
        result = await fitfo_workout_score_ai.score_workout_session(
            exercises=body.exercises,
            duration_sec=body.duration_sec,
            title=body.title,
            workout_type=body.workout_type,
            prior_workout_count=body.prior_workout_count,
            prior_tonnage=body.prior_tonnage,
            pr_count=body.pr_count,
            athlete=body.athlete.model_dump(),
        )
        return FitFoWorkoutScoreResponse(**result)
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to compute FitFo Score: {exc}",
        ) from exc


@router.post("/rest-day", response_model=CompletedWorkoutResponse)
def create_rest_day_workout(
    background_tasks: BackgroundTasks,
    profile_id: str = Depends(require_profile_id),
) -> CompletedWorkoutResponse:
    try:
        row = rest_day_streak.log_rest_day(profile_id)
        # Rest days extend the streak, so milestones can land here too.
        background_tasks.add_task(streak_freeze.maybe_earn_freeze, profile_id)
        return CompletedWorkoutResponse(**row)
    except rest_day_streak.RestDayError as exc:
        if exc.code == "real_workout_exists":
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to log rest day: {exc}"
        ) from exc


@router.get("/streak-freezes", response_model=StreakFreezesResponse)
def get_streak_freezes(
    profile_id: str = Depends(require_profile_id),
) -> StreakFreezesResponse:
    try:
        balance = streak_freeze.get_balance(profile_id)
        freezes = streak_freeze.list_freezes(profile_id)
        freezable = streak_freeze.freezable_days(profile_id)
        return StreakFreezesResponse(
            balance=balance,
            max_balance=streak_freeze.MAX_BALANCE,
            freezes=freezes,
            freezable_days=[day.isoformat() for day in freezable],
        )
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        _streak_freeze_guard(exc)
        raise HTTPException(
            status_code=500, detail=f"Failed to load streak freezes: {exc}"
        ) from exc


@router.post("/streak-freezes/consume", response_model=CompletedWorkoutResponse)
def consume_streak_freeze(
    body: StreakFreezeConsumeRequest | None = None,
    profile_id: str = Depends(require_profile_id),
) -> CompletedWorkoutResponse:
    raw_date = (body.local_date if body else None) or None
    target_date: date | None = None
    if raw_date:
        try:
            target_date = date.fromisoformat(raw_date)
        except ValueError as exc:
            raise HTTPException(
                status_code=400, detail="local_date must be an ISO date (YYYY-MM-DD)."
            ) from exc
    try:
        row = streak_freeze.consume_freeze(profile_id, local_date=target_date)
        return CompletedWorkoutResponse(**row)
    except streak_freeze.StreakFreezeError as exc:
        status_code = _STREAK_FREEZE_STATUS_BY_CODE.get(
            exc.code, status.HTTP_400_BAD_REQUEST
        )
        raise HTTPException(status_code=status_code, detail=str(exc)) from exc
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        _streak_freeze_guard(exc)
        raise HTTPException(
            status_code=500, detail=f"Failed to consume streak freeze: {exc}"
        ) from exc


@router.get("/{completed_workout_id}", response_model=CompletedWorkoutResponse)
def get_completed_workout(
    completed_workout_id: str,
    profile_id: str = Depends(require_profile_id),
) -> CompletedWorkoutResponse:
    try:
        row = supabase_db.get_completed_workout(completed_workout_id, user_id=profile_id)
        return CompletedWorkoutResponse(**row)
    except RuntimeError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to load workout summary: {exc}") from exc


@router.post("", response_model=CompletedWorkoutResponse, status_code=status.HTTP_201_CREATED)
def create_completed_workout(
    body: CompletedWorkoutCreateRequest,
    background_tasks: BackgroundTasks,
    profile_id: str = Depends(require_profile_id),
) -> CompletedWorkoutResponse:
    try:
        lift_weight_limits.validate_completed_workout_exercises(body.exercises)
        # Persist the finished workout to the current user so summaries survive logout/login and device changes.
        row = supabase_db.create_completed_workout(
            profile_id,
            workout_id=body.workout_id,
            job_id=body.job_id,
            source_url=body.source_url,
            title=body.title,
            description=body.description,
            summary=body.summary,
            exercises=body.exercises,
            workout_plan=body.workout_plan,
            notes=body.notes,
            calories=body.calories,
            difficulty=body.difficulty,
            tags=body.tags,
            average_rest_seconds=body.average_rest_seconds,
            started_at=body.started_at,
            completed_at=body.completed_at,
        )
        background_tasks.add_task(
            friend_notifications.notify_friends_streak_passed, profile_id
        )
        background_tasks.add_task(
            friend_challenge_engine.refresh_user_challenges, profile_id
        )
        background_tasks.add_task(
            challenge_engine.recompute_user_challenges, profile_id
        )
        # Auto-celebrate PRs / volume bests / streak milestones in Community → Wins
        # for every account that saves a workout (not only current mobile builds).
        background_tasks.add_task(
            community_wins.maybe_post_community_wins, profile_id, row
        )
        # Duolingo-style forgiveness: bank a streak freeze at 7-day milestones
        # (plus a one-time starter) so a missed day doesn't end the habit.
        background_tasks.add_task(streak_freeze.maybe_earn_freeze, profile_id)
        background_tasks.add_task(
            posthog_server.capture,
            "workout_saved_server",
            distinct_id=profile_id,
            properties={
                "workout_id": str(row.get("id") or body.workout_id or ""),
                "exercise_count": len(body.exercises),
                "difficulty": body.difficulty,
                "has_job_source": bool(body.job_id),
                "has_url_source": bool(body.source_url),
            },
            insert_id=f"workout_saved:{row.get('id') or body.workout_id or profile_id}",
        )
        return CompletedWorkoutResponse(**row)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to save completed workout: {exc}") from exc


@router.patch("/{completed_workout_id}", response_model=CompletedWorkoutResponse)
def update_completed_workout(
    completed_workout_id: str,
    body: CompletedWorkoutUpdateRequest,
    profile_id: str = Depends(require_profile_id),
) -> CompletedWorkoutResponse:
    patch = body.model_dump(exclude_unset=True)
    if not patch:
        raise HTTPException(status_code=400, detail="No fields to update")
    try:
        if "exercises" in patch:
            lift_weight_limits.validate_completed_workout_exercises(patch["exercises"])
        row = supabase_db.update_completed_workout(
            completed_workout_id,
            user_id=profile_id,
            fields=patch,
        )
        return CompletedWorkoutResponse(**row)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to update workout: {exc}",
        ) from exc


@router.delete("/{completed_workout_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_completed_workout(
    completed_workout_id: str,
    profile_id: str = Depends(require_profile_id),
) -> Response:
    """Remove one completed-session row (profile-scoped). Lift set logs CASCADE."""
    try:
        supabase_db.delete_completed_workout(completed_workout_id, user_id=profile_id)
        return Response(status_code=status.HTTP_204_NO_CONTENT)
    except RuntimeError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to delete workout: {exc}",
        ) from exc
