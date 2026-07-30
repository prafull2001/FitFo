"""Admin endpoints for Challenge of the week."""

from __future__ import annotations

import logging
from typing import Any, List

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.routers.admin_auth import require_admin_users_access
from app.services import admin_weekly_challenge
from app.services.coaching_db import SupabaseNotConfiguredError

router = APIRouter(prefix="/admin/challenges", tags=["admin-challenges"])
_LOG = logging.getLogger(__name__)


class DropWeeklyChallengeRequest(BaseModel):
    title: str = Field(default="4 Workouts This Week", max_length=120)
    description: str = Field(default="", max_length=2000)
    cover_emoji: str = Field(default="🔥", max_length=8)
    logic_mode: str = Field(default="competitive_race")
    metric_type: str = Field(default="workout_count")
    target_value: float = Field(default=4, ge=1, le=10_000_000)
    target_exercises: List[str] = Field(default_factory=list)


@router.get("/weekly", dependencies=[Depends(require_admin_users_access)])
def get_weekly_challenge() -> dict[str, Any]:
    try:
        return admin_weekly_challenge.get_weekly_challenge_admin()
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        _LOG.exception("admin weekly challenge get failed")
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.post("/weekly/drop", dependencies=[Depends(require_admin_users_access)])
def drop_weekly_challenge(body: DropWeeklyChallengeRequest) -> dict[str, Any]:
    try:
        return admin_weekly_challenge.drop_weekly_challenge(body.model_dump())
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        _LOG.exception("admin weekly challenge drop failed")
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.post("/weekly/end", dependencies=[Depends(require_admin_users_access)])
def end_weekly_challenge() -> dict[str, Any]:
    try:
        return admin_weekly_challenge.end_weekly_challenge()
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        _LOG.exception("admin weekly challenge end failed")
        raise HTTPException(status_code=500, detail=str(exc)) from exc
