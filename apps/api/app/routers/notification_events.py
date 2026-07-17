from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from app.routers.deps import require_profile_id
from app.services import notification_events

router = APIRouter(prefix="/notifications", tags=["notifications"])


class NotificationOpenRequest(BaseModel):
    kind: str = Field(min_length=1, max_length=120)
    promo_code: Optional[str] = Field(default=None, max_length=64)


class NotificationOpenResponse(BaseModel):
    ok: bool
    recorded: bool


@router.post("/events/open", response_model=NotificationOpenResponse)
def record_notification_open_event(
    body: NotificationOpenRequest,
    profile_id: str = Depends(require_profile_id),
) -> NotificationOpenResponse:
    recorded = notification_events.record_notification_open(
        user_id=profile_id,
        kind=body.kind.strip(),
        promo_code=body.promo_code,
    )
    return NotificationOpenResponse(ok=True, recorded=recorded)
