from fastapi import APIRouter, Depends, HTTPException, status

from app.routers.deps import require_profile_id
from app.schemas.workout_persistence import (
    UserCustomExerciseCreateRequest,
    UserCustomExerciseResponse,
)
from app.services import freemium_limits, supabase_db

router = APIRouter(prefix="/user-custom-exercises", tags=["user-custom-exercises"])


@router.get("", response_model=list[UserCustomExerciseResponse])
def list_user_custom_exercises(
    profile_id: str = Depends(require_profile_id),
) -> list[UserCustomExerciseResponse]:
    try:
        rows = supabase_db.list_user_custom_exercises(profile_id)
        return [UserCustomExerciseResponse(**row) for row in rows]
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to load custom exercises: {exc}",
        ) from exc


@router.post("", response_model=UserCustomExerciseResponse, status_code=status.HTTP_201_CREATED)
def create_user_custom_exercise(
    body: UserCustomExerciseCreateRequest,
    profile_id: str = Depends(require_profile_id),
) -> UserCustomExerciseResponse:
    try:
        cleaned_name = " ".join(body.name.strip().split())
        existing_rows = supabase_db.list_user_custom_exercises(profile_id)
        already_saved = any(
            str(row.get("name", "")).strip().lower() == cleaned_name.lower()
            for row in existing_rows
        )
        if not already_saved:
            freemium_limits.assert_can_create_custom_exercise(profile_id)

        row = supabase_db.create_user_custom_exercise(
            profile_id,
            name=body.name,
            muscle_group=body.muscle_group,
        )
        return UserCustomExerciseResponse(**row)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to save custom exercise: {exc}",
        ) from exc


@router.delete("/{exercise_id}", response_model=UserCustomExerciseResponse)
def delete_user_custom_exercise(
    exercise_id: str,
    profile_id: str = Depends(require_profile_id),
) -> UserCustomExerciseResponse:
    try:
        row = supabase_db.delete_user_custom_exercise(profile_id, exercise_id)
        return UserCustomExerciseResponse(**row)
    except supabase_db.ProfileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to delete custom exercise: {exc}",
        ) from exc
