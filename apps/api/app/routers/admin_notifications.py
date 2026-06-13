"""Admin endpoints for one-shot push notification campaigns."""

from __future__ import annotations

import os
from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.services.winback_campaign import (
    send_v2_launch_broadcast_notifications,
    send_v2_launch_winback_notifications,
    winback_result_to_dict,
)

router = APIRouter(prefix="/admin/notifications", tags=["admin-notifications"])


def _admin_enabled() -> None:
    if (os.environ.get("ADMIN_USERS_ENABLED") or "").strip() != "1":
        raise HTTPException(
            status_code=503,
            detail="Admin notifications disabled. Set ADMIN_USERS_ENABLED=1.",
        )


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


@router.post("/v2-winback", dependencies=[Depends(_admin_enabled)])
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
