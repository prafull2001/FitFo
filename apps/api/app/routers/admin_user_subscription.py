"""Admin subscription repair — restore RevenueCat state, grant Pro, view payments."""

from __future__ import annotations

from typing import Any, Dict, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, model_validator

from app.routers.admin_auth import require_admin_users_access
from app.services import admin_user_subscription
from app.services.supabase_db import SupabaseNotConfiguredError

router = APIRouter(prefix="/admin/users/subscription", tags=["admin-user-subscription"])


class UserIdRequest(BaseModel):
    user_id: str = Field(..., min_length=1)


class GrantProRequest(BaseModel):
    user_id: Optional[str] = Field(default=None, min_length=1)
    username: Optional[str] = Field(default=None, min_length=1, max_length=80)
    days: int = Field(default=30, ge=1, le=3650)
    # pass = permanent Pro (creator pass); bonus = timed Pro days
    kind: Literal["pass", "bonus"] = "pass"

    @model_validator(mode="after")
    def _require_identity(self) -> "GrantProRequest":
        if not (self.user_id or "").strip() and not (self.username or "").strip():
            raise ValueError("user_id or username required")
        return self


def _http_error(exc: admin_user_subscription.AdminSubscriptionError) -> HTTPException:
    status_by_code = {
        "user_not_found": 404,
        "user_required": 422,
        "revenuecat_not_configured": 503,
        "invalid_days": 422,
        "invalid_kind": 422,
    }
    return HTTPException(
        status_code=status_by_code.get(exc.code, 400),
        detail=exc.code if not str(exc) else str(exc),
    )


@router.post("/overview", dependencies=[Depends(require_admin_users_access)])
def subscription_overview(body: UserIdRequest) -> Dict[str, Any]:
    try:
        return admin_user_subscription.get_subscription_overview(body.user_id)
    except admin_user_subscription.AdminSubscriptionError as exc:
        raise _http_error(exc) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.post("/restore", dependencies=[Depends(require_admin_users_access)])
def restore_subscription(body: UserIdRequest) -> Dict[str, Any]:
    try:
        return admin_user_subscription.restore_subscription_from_revenuecat(body.user_id)
    except admin_user_subscription.AdminSubscriptionError as exc:
        raise _http_error(exc) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.post("/grant-pro", dependencies=[Depends(require_admin_users_access)])
def grant_pro(body: GrantProRequest) -> Dict[str, Any]:
    try:
        return admin_user_subscription.grant_pro(
            user_id=body.user_id,
            username=body.username,
            days=body.days,
            kind=body.kind,
        )
    except admin_user_subscription.AdminSubscriptionError as exc:
        raise _http_error(exc) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
