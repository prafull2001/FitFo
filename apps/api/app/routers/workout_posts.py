from fastapi import APIRouter, Depends, File, HTTPException, Response, UploadFile, status

from app.routers.deps import require_profile_id
from app.schemas.workout_persistence import (
    WorkoutPostCreateRequest,
    WorkoutPostPhotoResponse,
    WorkoutPostResponse,
)
from app.services import supabase_db

router = APIRouter(prefix="/workout-posts", tags=["workout-posts"])


@router.get("", response_model=list[WorkoutPostResponse])
def list_workout_posts(
    profile_id: str = Depends(require_profile_id),
) -> list[WorkoutPostResponse]:
    try:
        # Posts are personal — always scoped to the authenticated account.
        rows = supabase_db.list_workout_posts(profile_id)
        return [WorkoutPostResponse(**row) for row in rows]
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to load posts: {exc}") from exc


@router.post("", response_model=WorkoutPostResponse, status_code=status.HTTP_201_CREATED)
def create_workout_post(
    body: WorkoutPostCreateRequest,
    profile_id: str = Depends(require_profile_id),
) -> WorkoutPostResponse:
    if not (body.caption and body.caption.strip()) and not body.photo_url:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Add a caption or a photo before posting.",
        )
    try:
        row = supabase_db.create_workout_post(
            profile_id,
            caption=body.caption.strip() if body.caption else None,
            photo_url=body.photo_url,
            completed_workout_id=body.completed_workout_id,
            stats=body.stats,
        )
        return WorkoutPostResponse(**row)
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to save post: {exc}") from exc


@router.post("/photo", response_model=WorkoutPostPhotoResponse)
async def upload_workout_post_photo(
    file: UploadFile = File(...),
    profile_id: str = Depends(require_profile_id),
) -> WorkoutPostPhotoResponse:
    """Accept a JPEG / PNG / WebP upload, store it, and return its public URL.

    Validates magic bytes server-side — do not trust the client MIME type alone.
    """
    try:
        raw = await file.read()
        if len(raw) > supabase_db.WORKOUT_POST_PHOTO_MAX_UPLOAD_BYTES:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Photo must be smaller than 5 MB.",
            )
        public_url = supabase_db.upload_workout_post_photo_bytes(profile_id, raw)
        return WorkoutPostPhotoResponse(photo_url=public_url)
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to upload photo: {exc}"
        ) from exc


@router.delete("/{post_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_workout_post(
    post_id: str,
    profile_id: str = Depends(require_profile_id),
) -> Response:
    try:
        supabase_db.delete_workout_post(post_id, user_id=profile_id)
        return Response(status_code=status.HTTP_204_NO_CONTENT)
    except RuntimeError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to delete post: {exc}") from exc
