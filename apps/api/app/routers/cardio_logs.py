"""Cardio / conditioning activity logs for FitFo users."""

from __future__ import annotations

from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field

from app.routers.deps import require_profile_id
from app.services import cardio_logs
from app.services.supabase_db import SupabaseNotConfiguredError

router = APIRouter(prefix="/cardio-logs", tags=["cardio-logs"])


class CardioLogCreateRequest(BaseModel):
    modality: str = Field(..., min_length=2, max_length=40)
    duration_min: int = Field(..., ge=1, le=24 * 60)
    logged_on: Optional[str] = Field(default=None, max_length=10)
    distance: Optional[float] = Field(default=None, ge=0, le=500)
    distance_unit: Optional[str] = Field(default=None, max_length=4)
    intensity: Optional[str] = Field(default="moderate", max_length=20)
    calories: Optional[int] = Field(default=None, ge=0, le=5000)
    avg_hr: Optional[int] = Field(default=None, ge=40, le=240)
    notes: Optional[str] = Field(default=None, max_length=1000)
    body_weight_lbs: Optional[float] = Field(default=None, ge=50, le=700)
    # Rich tracker details (splits, pace, stroke rate, …) + GPS trace.
    metrics: Optional[Dict[str, Any]] = None
    route: Optional[List[List[float]]] = Field(default=None, max_length=2500)
    source: Optional[str] = Field(default=None, max_length=10)


@router.get("")
def list_cardio_logs(
    limit: int = Query(default=60, ge=1, le=200),
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        rows = cardio_logs.list_logs(profile_id, limit=limit)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to load cardio logs: {exc}") from exc
    return {"logs": rows}


@router.post("", status_code=status.HTTP_201_CREATED)
def create_cardio_log(
    body: CardioLogCreateRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        row = cardio_logs.create_log(
            profile_id,
            modality=body.modality,
            duration_min=body.duration_min,
            logged_on=body.logged_on,
            distance=body.distance,
            distance_unit=body.distance_unit,
            intensity=body.intensity,
            calories=body.calories,
            avg_hr=body.avg_hr,
            notes=body.notes,
            body_weight_lbs=body.body_weight_lbs,
            metrics=body.metrics,
            route=body.route,
            source=body.source,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc) or "invalid_request") from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to save cardio log: {exc}") from exc
    return {"log": row}


@router.delete("/{log_id}")
def delete_cardio_log(
    log_id: str,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        ok = cardio_logs.delete_log(profile_id, log_id)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to delete cardio log: {exc}") from exc
    if not ok:
        raise HTTPException(status_code=404, detail="not_found")
    return {"ok": True}


@router.get("/modalities")
def list_modalities() -> Dict[str, List[Dict[str, str]]]:
    """Static picker list for the mobile log sheet."""
    return {
        "modalities": [
            {"id": "run", "label": "Run"},
            {"id": "walk", "label": "Walk"},
            {"id": "bike", "label": "Bike"},
            {"id": "row", "label": "Row"},
            {"id": "elliptical", "label": "Elliptical"},
            {"id": "swim", "label": "Swim"},
            {"id": "hike", "label": "Hike"},
            {"id": "jump_rope", "label": "Jump rope"},
            {"id": "hiit", "label": "HIIT"},
            {"id": "stair_climber", "label": "Stairs"},
            {"id": "other", "label": "Other"},
        ]
    }
