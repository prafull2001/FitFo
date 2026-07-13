from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, status

from app.routers.deps import require_profile_id
from app.schemas.workout_groups import (
    WorkoutGroupCreateRequest,
    WorkoutGroupMessageCreateRequest,
    WorkoutGroupMessageResponse,
    WorkoutGroupPresenceRequest,
    WorkoutGroupResponse,
)
from app.services import friend_notifications, supabase_db, workout_group_service

router = APIRouter(prefix="/workout-groups", tags=["workout-groups"])


@router.post("", response_model=WorkoutGroupResponse, status_code=status.HTTP_201_CREATED)
def create_workout_group(
    body: WorkoutGroupCreateRequest,
    background_tasks: BackgroundTasks,
    profile_id: str = Depends(require_profile_id),
) -> WorkoutGroupResponse:
    try:
        payload = workout_group_service.create_workout_group(
            profile_id,
            title=body.title,
            workout_plan=body.workout_plan,
            saved_workout_id=body.saved_workout_id,
            friend_user_ids=body.friend_user_ids,
        )
        if body.friend_user_ids:
            background_tasks.add_task(
                friend_notifications.notify_friends_workout_together_invite,
                profile_id,
                body.friend_user_ids,
                body.title,
                payload["id"],
            )
        return WorkoutGroupResponse(**payload)
    except HTTPException:
        raise
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to create workout group: {exc}",
        ) from exc


@router.get("/active", response_model=Optional[WorkoutGroupResponse])
def get_active_workout_group(
    profile_id: str = Depends(require_profile_id),
) -> Optional[WorkoutGroupResponse]:
    try:
        payload = workout_group_service.get_active_workout_group(profile_id)
        return WorkoutGroupResponse(**payload) if payload else None
    except HTTPException:
        raise
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to load active workout group: {exc}",
        ) from exc


@router.get("/{group_id}", response_model=WorkoutGroupResponse)
def get_workout_group(
    group_id: str,
    profile_id: str = Depends(require_profile_id),
) -> WorkoutGroupResponse:
    try:
        payload = workout_group_service.get_workout_group(
            group_id.strip(),
            viewer_user_id=profile_id,
        )
        return WorkoutGroupResponse(**payload)
    except HTTPException:
        raise
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to load workout group: {exc}",
        ) from exc


@router.post("/{group_id}/join", response_model=WorkoutGroupResponse)
def join_workout_group(
    group_id: str,
    profile_id: str = Depends(require_profile_id),
) -> WorkoutGroupResponse:
    try:
        payload = workout_group_service.join_workout_group(group_id.strip(), profile_id)
        return WorkoutGroupResponse(**payload)
    except HTTPException:
        raise
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to join workout group: {exc}",
        ) from exc


@router.post("/{group_id}/leave", status_code=status.HTTP_204_NO_CONTENT)
def leave_workout_group(
    group_id: str,
    profile_id: str = Depends(require_profile_id),
) -> None:
    try:
        workout_group_service.leave_workout_group(group_id.strip(), profile_id)
    except HTTPException:
        raise
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to leave workout group: {exc}",
        ) from exc


@router.put("/{group_id}/presence", status_code=status.HTTP_204_NO_CONTENT)
def update_workout_group_presence(
    group_id: str,
    body: WorkoutGroupPresenceRequest,
    profile_id: str = Depends(require_profile_id),
) -> None:
    try:
        workout_group_service.update_group_presence(
            group_id.strip(),
            profile_id,
            current_exercise_name=body.current_exercise_name,
            current_set_number=body.current_set_number,
            completed_set_count=body.completed_set_count,
            total_set_count=body.total_set_count,
            is_paused=body.is_paused,
        )
    except HTTPException:
        raise
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to update group presence: {exc}",
        ) from exc


@router.post(
    "/{group_id}/messages",
    response_model=WorkoutGroupMessageResponse,
    status_code=status.HTTP_201_CREATED,
)
def post_workout_group_message(
    group_id: str,
    body: WorkoutGroupMessageCreateRequest,
    profile_id: str = Depends(require_profile_id),
) -> WorkoutGroupMessageResponse:
    try:
        payload = workout_group_service.post_group_message(
            group_id.strip(),
            profile_id,
            body=body.body,
        )
        return WorkoutGroupMessageResponse(**payload)
    except HTTPException:
        raise
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to send message: {exc}",
        ) from exc


@router.post("/{group_id}/end", status_code=status.HTTP_204_NO_CONTENT)
def end_workout_group(
    group_id: str,
    profile_id: str = Depends(require_profile_id),
) -> None:
    try:
        workout_group_service.end_workout_group(group_id.strip(), profile_id)
    except HTTPException:
        raise
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to end workout group: {exc}",
        ) from exc
