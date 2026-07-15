"""Admin streak repair — inspect and manually adjust workout streaks."""

from __future__ import annotations

from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.routers.admin_auth import require_admin_users_access
from app.services import admin_user_streak
from app.services.supabase_db import SupabaseNotConfiguredError

router = APIRouter(prefix="/admin/users/streak", tags=["admin-user-streak"])


class UserIdRequest(BaseModel):
    user_id: str = Field(..., min_length=1)


class AdjustStreakRequest(BaseModel):
    user_id: str = Field(..., min_length=1)
    target_current_days: int = Field(..., ge=0, le=admin_user_streak.MAX_TARGET_STREAK_DAYS)
    reason: Optional[str] = Field(default=None, max_length=500)


def _http_error(exc: admin_user_streak.AdminStreakError) -> HTTPException:
    status_by_code = {
        "user_not_found": 404,
        "invalid_target": 422,
        "cannot_reduce": 409,
    }
    return HTTPException(
        status_code=status_by_code.get(exc.code, 400),
        detail=exc.code if not str(exc) else str(exc),
    )


@router.post("/overview", dependencies=[Depends(require_admin_users_access)])
def streak_overview(body: UserIdRequest) -> Dict[str, Any]:
    try:
        return admin_user_streak.get_streak_overview(body.user_id)
    except admin_user_streak.AdminStreakError as exc:
        raise _http_error(exc) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.post("/adjust", dependencies=[Depends(require_admin_users_access)])
def streak_adjust(body: AdjustStreakRequest) -> Dict[str, Any]:
    try:
        return admin_user_streak.adjust_streak(
            body.user_id,
            target_current_days=body.target_current_days,
            reason=body.reason,
        )
    except admin_user_streak.AdminStreakError as exc:
        raise _http_error(exc) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
