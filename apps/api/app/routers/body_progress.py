from fastapi import APIRouter, Depends, HTTPException, status

from app.routers.deps import require_profile_id
from app.schemas.body_progress import (
    BodyProgressGoalResponse,
    BodyProgressGoalUpsertRequest,
    BodyWaistEntryCreateRequest,
    BodyWaistEntryResponse,
)
from app.services import supabase_db

router = APIRouter(prefix="/body-progress", tags=["body-progress"])


@router.get("/waist", response_model=list[BodyWaistEntryResponse])
def list_body_waist_entries(
    profile_id: str = Depends(require_profile_id),
) -> list[BodyWaistEntryResponse]:
    try:
        rows = supabase_db.list_body_waist_entries(profile_id)
        return [BodyWaistEntryResponse(**row) for row in rows]
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to load waist measurements: {exc}",
        ) from exc


@router.post(
    "/waist",
    response_model=BodyWaistEntryResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_body_waist_entry(
    body: BodyWaistEntryCreateRequest,
    profile_id: str = Depends(require_profile_id),
) -> BodyWaistEntryResponse:
    try:
        row = supabase_db.create_body_waist_entry(
            profile_id,
            waist_in=body.waist_in,
            source="manual",
        )
        return BodyWaistEntryResponse(**row)
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to save waist measurement: {exc}",
        ) from exc


@router.get("/goals", response_model=list[BodyProgressGoalResponse])
def list_body_progress_goals(
    profile_id: str = Depends(require_profile_id),
) -> list[BodyProgressGoalResponse]:
    try:
        rows = supabase_db.list_body_progress_goals(profile_id)
        return [BodyProgressGoalResponse(**row) for row in rows]
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to load body progress goals: {exc}",
        ) from exc


@router.put("/goals", response_model=BodyProgressGoalResponse)
def upsert_body_progress_goal(
    body: BodyProgressGoalUpsertRequest,
    profile_id: str = Depends(require_profile_id),
) -> BodyProgressGoalResponse:
    try:
        row = supabase_db.upsert_body_progress_goal(
            profile_id,
            metric=body.metric,
            target_value=body.target_value,
        )
        return BodyProgressGoalResponse(**row)
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to save body progress goal: {exc}",
        ) from exc


@router.delete("/goals/{metric}", status_code=status.HTTP_204_NO_CONTENT)
def delete_body_progress_goal(
    metric: str,
    profile_id: str = Depends(require_profile_id),
) -> None:
    try:
        supabase_db.delete_body_progress_goal(profile_id, metric=metric)
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to delete body progress goal: {exc}",
        ) from exc
