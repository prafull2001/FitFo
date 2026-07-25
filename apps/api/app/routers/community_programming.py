"""Client API for deterministic low-tier community programming."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, status

from app.community_programming.contracts import (
    CheckInTooEarlyError,
    CommunityIntakeInput,
    CommunityProgrammingError,
    DuplicateCheckInError,
    EntitlementMismatchError,
    IncompleteWorkoutLogError,
    ProgramAlreadyAssignedError,
    ScheduleChangeInput,
    TemplateNotFoundError,
    WeeklyCheckInInput,
    WorkoutCompletionInput,
)
from app.community_programming.entitlements import (
    require_community_programming_entitlement,
)
from app.community_programming.repository import (
    SupabaseCommunityProgrammingRepository,
)
from app.community_programming.rules import (
    resolve_split,
    resolve_template_family,
    resolve_template_id,
)
from app.community_programming.service import CommunityProgrammingService
from app.routers.deps import require_profile_id
from app.services import posthog_server
from app.services.coaching_db import SupabaseNotConfiguredError

router = APIRouter(
    prefix="/community-programming", tags=["community-programming"]
)


def require_community_profile(
    profile_id: str = Depends(require_profile_id),
) -> str:
    try:
        require_community_programming_entitlement(profile_id)
    except EntitlementMismatchError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    return profile_id


def _service() -> CommunityProgrammingService:
    return CommunityProgrammingService(SupabaseCommunityProgrammingRepository())


def _raise_domain_error(exc: Exception) -> None:
    if isinstance(exc, EntitlementMismatchError):
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    if isinstance(exc, TemplateNotFoundError):
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    if isinstance(exc, LookupError):
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    if isinstance(exc, ProgramAlreadyAssignedError):
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    if isinstance(exc, DuplicateCheckInError):
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    if isinstance(exc, CheckInTooEarlyError):
        raise HTTPException(status_code=429, detail=str(exc)) from exc
    if isinstance(exc, IncompleteWorkoutLogError):
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if isinstance(exc, (ValueError, CommunityProgrammingError)):
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if isinstance(exc, SupabaseNotConfiguredError):
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    raise HTTPException(
        status_code=500, detail="community_programming_request_failed"
    ) from exc


@router.post("/intake")
def save_intake(
    body: CommunityIntakeInput,
    background_tasks: BackgroundTasks,
    profile_id: str = Depends(require_community_profile),
) -> dict[str, Any]:
    try:
        intake = _service().save_intake(profile_id, body)
        split_code = resolve_split(body.training_days_per_week).value
        template_family = resolve_template_family(body).value
        template_id = resolve_template_id(body)
        background_tasks.add_task(
            posthog_server.capture,
            "community30_intake_completed",
            distinct_id=profile_id,
            properties={
                "training_days": body.training_days_per_week,
                "split_code": split_code,
                "template_family": template_family,
                "template_id": template_id,
                "equipment_level": body.equipment_level.value,
                "experience_level": body.experience_level.value,
                "goal": body.goal.value,
                "has_movement_restrictions": body.has_movement_restrictions,
            },
            insert_id=(
                f"community30_intake_completed:{intake['id']}:"
                f"{intake.get('updated_at') or intake.get('created_at')}"
            ),
        )
        return {
            "intake": intake,
            "match": {
                "split_code": split_code,
                "template_family": template_family,
                "template_id": template_id,
            },
        }
    except Exception as exc:  # noqa: BLE001
        _raise_domain_error(exc)


@router.post("/assign", status_code=status.HTTP_201_CREATED)
def assign_program(
    background_tasks: BackgroundTasks,
    profile_id: str = Depends(require_community_profile),
) -> dict[str, Any]:
    try:
        program = _service().assign_program(profile_id)
        background_tasks.add_task(
            posthog_server.capture,
            "community30_program_assigned",
            distinct_id=profile_id,
            properties={
                "program_id": str(program["id"]),
                "template_id": str(program["template_id"]),
                "split_code": str(program["split_code"]),
                "template_family": str(program["template_family"]),
                "training_days": len(program.get("days") or []),
                "source_type": "community_30_template",
            },
            insert_id=f"community30_program_assigned:{program['id']}",
        )
        return {"program": program}
    except Exception as exc:  # noqa: BLE001
        _raise_domain_error(exc)


@router.get("/current")
def current_program(
    profile_id: str = Depends(require_community_profile),
) -> dict[str, Any]:
    try:
        return _service().current(profile_id)
    except Exception as exc:  # noqa: BLE001
        _raise_domain_error(exc)


@router.get("/workouts/next")
def next_workout(
    profile_id: str = Depends(require_community_profile),
) -> dict[str, Any]:
    try:
        return _service().next_workout(profile_id)
    except Exception as exc:  # noqa: BLE001
        _raise_domain_error(exc)


@router.post("/workouts/{workout_id}/complete")
def complete_workout(
    workout_id: str,
    body: WorkoutCompletionInput,
    background_tasks: BackgroundTasks,
    profile_id: str = Depends(require_community_profile),
) -> dict[str, Any]:
    expected_workout_id = f"{body.program_id}:{body.day_index}"
    if workout_id != expected_workout_id:
        raise HTTPException(status_code=400, detail="workout_id_mismatch")
    try:
        result = _service().complete_workout(profile_id, body)
        program = result["program"]
        logs = result["logs"]
        background_tasks.add_task(
            posthog_server.capture,
            "community30_workout_completed",
            distinct_id=profile_id,
            properties={
                "program_id": body.program_id,
                "split_code": program["split_code"],
                "day_index": body.day_index,
                "exercise_count": len(logs),
                "deload_active": bool(program.get("deload_active")),
            },
            insert_id=(
                f"community30_workout_completed:{body.program_id}:"
                f"{int(program.get('completed_sessions') or 0)}"
            ),
        )
        for progression in result["progression_results"]:
            action = str(progression["action"])
            if action in {"increase_weight", "increase_reps", "progress_variation"}:
                background_tasks.add_task(
                    posthog_server.capture,
                    "community30_exercise_progressed",
                    distinct_id=profile_id,
                    properties={
                        "program_id": body.program_id,
                        "exercise_assignment_id": progression[
                            "exercise_assignment_id"
                        ],
                        "action": action,
                        "next_target_reps": progression["next_target_reps"],
                    },
                )
            elif action == "reduce_weight":
                background_tasks.add_task(
                    posthog_server.capture,
                    "community30_weight_reduced",
                    distinct_id=profile_id,
                    properties={
                        "program_id": body.program_id,
                        "exercise_assignment_id": progression[
                            "exercise_assignment_id"
                        ],
                        "next_weight": progression["next_weight"],
                    },
                )
        for pain_adjustment in result["pain_adjustments"]:
            if pain_adjustment["action"] == "exercise_substitution":
                background_tasks.add_task(
                    posthog_server.capture,
                    "community30_exercise_substituted",
                    distinct_id=profile_id,
                    properties={
                        "program_id": body.program_id,
                        "exercise_assignment_id": pain_adjustment[
                            "exercise_assignment_id"
                        ],
                        "replacement_exercise_id": pain_adjustment[
                            "replacement_exercise_id"
                        ],
                        "source": "workout_log",
                    },
                )
        return result
    except Exception as exc:  # noqa: BLE001
        _raise_domain_error(exc)


@router.post("/check-ins", status_code=status.HTTP_201_CREATED)
def submit_checkin(
    body: WeeklyCheckInInput,
    background_tasks: BackgroundTasks,
    profile_id: str = Depends(require_community_profile),
) -> dict[str, Any]:
    try:
        result = _service().submit_checkin(profile_id, body)
        checkin_id = str(result["check_in"]["id"])
        action_names = [str(action.get("action") or "") for action in result["actions"]]
        background_tasks.add_task(
            posthog_server.capture,
            "community30_checkin_completed",
            distinct_id=profile_id,
            properties={
                "program_id": str(result["check_in"]["user_program_id"]),
                "performance_trend": body.performance_trend.value,
                "recovery_rating": body.recovery_rating.value,
                "workouts_completed": body.workouts_completed,
                "joint_pain_reported": body.joint_pain_reported,
                "resulting_actions": action_names,
            },
            insert_id=f"community30_checkin_completed:{checkin_id}",
        )
        if "schedule_deload" in action_names:
            background_tasks.add_task(
                posthog_server.capture,
                "community30_deload_started",
                distinct_id=profile_id,
                properties={
                    "program_id": str(result["program"]["id"]),
                    "trigger": "two_consecutive_poor_recovery_checkins",
                    "training_days": len(result["program"].get("days") or []),
                },
                insert_id=f"community30_deload_started:{checkin_id}",
            )
        substitutions = [
            action
            for action in result["actions"]
            if action.get("action") == "exercise_substitution"
        ]
        for substitution in substitutions:
            background_tasks.add_task(
                posthog_server.capture,
                "community30_exercise_substituted",
                distinct_id=profile_id,
                properties={
                    "program_id": str(result["check_in"]["user_program_id"]),
                    "exercise_assignment_id": substitution[
                        "exercise_assignment_id"
                    ],
                    "replacement_exercise_id": substitution[
                        "replacement_exercise_id"
                    ],
                    "source": "weekly_checkin",
                },
            )
        if "split_change" in action_names:
            background_tasks.add_task(
                posthog_server.capture,
                "community30_training_days_changed",
                distinct_id=profile_id,
                properties={
                    "program_id": str(result["program"]["id"]),
                    "training_days": len(result["program"].get("days") or []),
                    "split_code": str(result["program"]["split_code"]),
                    "source": "weekly_checkin",
                },
                insert_id=f"community30_training_days_changed:{checkin_id}",
            )
        return result
    except Exception as exc:  # noqa: BLE001
        _raise_domain_error(exc)


@router.post("/change-schedule")
def change_schedule(
    body: ScheduleChangeInput,
    background_tasks: BackgroundTasks,
    profile_id: str = Depends(require_community_profile),
) -> dict[str, Any]:
    try:
        result = _service().change_schedule(profile_id, body)
        if result["action"] == "split_change":
            program = result["program"]
            background_tasks.add_task(
                posthog_server.capture,
                "community30_training_days_changed",
                distinct_id=profile_id,
                properties={
                    "program_id": str(program["id"]),
                    "training_days": body.training_days_per_week,
                    "split_code": str(program["split_code"]),
                    "source": "schedule_editor",
                },
                insert_id=f"community30_training_days_changed:{program['id']}",
            )
        return result
    except Exception as exc:  # noqa: BLE001
        _raise_domain_error(exc)


@router.get("/adjustments")
def list_adjustments(
    limit: int = Query(default=50, ge=1, le=100),
    profile_id: str = Depends(require_community_profile),
) -> dict[str, Any]:
    try:
        return {"adjustments": _service().adjustments(profile_id, limit=limit)}
    except Exception as exc:  # noqa: BLE001
        _raise_domain_error(exc)
