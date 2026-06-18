"""Admin endpoints for one-shot push notification campaigns."""

from __future__ import annotations

from typing import Any, Optional

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from app.routers.admin_auth import require_admin_users_access
from app.services.app_update_campaign import (
    app_update_result_to_dict,
    send_app_update_notifications,
)
from app.services.v2_active_campaign import (
    send_v2_active_notifications,
    v2_active_result_to_dict,
)
from app.services.winback_campaign import (
    send_v2_launch_broadcast_notifications,
    send_v2_launch_winback_notifications,
    winback_result_to_dict,
)

router = APIRouter(prefix="/admin/notifications", tags=["admin-notifications"])


class V2WinbackRequest(BaseModel):
    dry_run: bool = Field(
        default=True,
        description="When true, counts eligible users without sending pushes.",
    )
    limit: Optional[int] = Field(
        default=None,
        ge=1,
        le=50_000,
        description="Optional cap for staged rollout.",
    )
    all_users: bool = Field(
        default=False,
        description="When true, targets every push-token holder instead of churned only.",
    )


@router.post("/v2-winback", dependencies=[Depends(require_admin_users_access)])
def send_v2_winback(body: V2WinbackRequest) -> dict[str, Any]:
    """Send (or preview) the V2 launch push to churned users with push tokens."""
    if body.all_users:
        result = send_v2_launch_broadcast_notifications(
            dry_run=body.dry_run,
            limit=body.limit,
        )
    else:
        result = send_v2_launch_winback_notifications(
            dry_run=body.dry_run,
            limit=body.limit,
        )
    return winback_result_to_dict(result)


class AppUpdateRequest(BaseModel):
    dry_run: bool = Field(
        default=True,
        description="When true, counts eligible users without sending pushes.",
    )
    limit: Optional[int] = Field(
        default=None,
        ge=1,
        le=50_000,
        description="Optional cap for staged rollout.",
    )


@router.post("/app-update", dependencies=[Depends(require_admin_users_access)])
def send_app_update(body: AppUpdateRequest) -> dict[str, Any]:
    """Send (or preview) the app update announcement to all push-token holders.

    Always runs with dry_run=True by default — set dry_run=false to actually send.
    Idempotent: re-running with the same APP_UPDATE_KIND never double-sends.
    """
    result = send_app_update_notifications(dry_run=body.dry_run, limit=body.limit)
    return app_update_result_to_dict(result)


class V2ActiveRequest(BaseModel):
    dry_run: bool = Field(
        default=True,
        description="When true, counts eligible users without sending pushes.",
    )
    limit: Optional[int] = Field(
        default=None,
        ge=1,
        le=50_000,
        description="Optional cap for staged rollout.",
    )


@router.post("/v2-active", dependencies=[Depends(require_admin_users_access)])
def send_v2_active(body: V2ActiveRequest) -> dict[str, Any]:
    """Send (or preview) the V2 launch push to active/paying users.

    Targets active subscribers, trialing subscribers, creator pass holders,
    and users who completed or saved a workout in the last 7 days.
    Idempotent — re-running never double-sends (V2_ACTIVE_KIND dedup).
    """
    result = send_v2_active_notifications(dry_run=body.dry_run, limit=body.limit)
    return v2_active_result_to_dict(result)
