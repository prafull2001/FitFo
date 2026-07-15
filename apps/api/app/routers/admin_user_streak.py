"""Flat admin routes for workout streak restore."""

from __future__ import annotations

from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.routers.admin_auth import require_admin_users_access
from app.services import admin_user_streak
from app.services.supabase_db import ProfileNotFoundError, SupabaseNotConfiguredError

router = APIRouter(prefix="/admin/users/streak", tags=["admin-user-streak"])


class UserIdRequest(BaseModel):
    user_id: str = Field(..., min_length=1)


class RestoreStreakRequest(BaseModel):
    user_id: str = Field(..., min_length=1)
    target_days: int = Field(..., ge=1, le=365)
    note: Optional[str] = Field(default=None, max_length=240)


def _http_error(exc: admin_user_streak.AdminStreakError) -> HTTPException:
    status_by_code = {
        "invalid_target_days": 422,
        "cannot_reach_target": 409,
    }
    status = status_by_code.get(exc.code, 400)
    return HTTPException(status_code=status, detail=exc.code if not str(exc) else str(exc))


@router.post("/overview", dependencies=[Depends(require_admin_users_access)])
def streak_overview(body: UserIdRequest) -> Dict[str, Any]:
    try:
        return admin_user_streak.get_streak_overview(body.user_id)
    except ProfileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="user_not_found") from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.post("/preview", dependencies=[Depends(require_admin_users_access)])
def streak_restore_preview(body: RestoreStreakRequest) -> Dict[str, Any]:
    try:
        return admin_user_streak.preview_streak_restore(
            body.user_id,
            target_days=body.target_days,
        )
    except admin_user_streak.AdminStreakError as exc:
        raise _http_error(exc) from exc
    except ProfileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="user_not_found") from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.post("/restore", dependencies=[Depends(require_admin_users_access)])
def streak_restore(body: RestoreStreakRequest) -> Dict[str, Any]:
    try:
        return admin_user_streak.restore_streak(
            body.user_id,
            target_days=body.target_days,
            note=body.note,
        )
    except admin_user_streak.AdminStreakError as exc:
        raise _http_error(exc) from exc
    except ProfileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="user_not_found") from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"streak_restore_failed: {exc}",
        ) from exc
