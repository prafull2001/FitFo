"""Swim-vertical client endpoints (Nirv Swim School).

Mounted alongside the lift client router rather than inside it, so nothing here
can change a lift client's request path. Every route gates on the caller's coach
selling the swim vertical — a lift client gets 403 `not_swim_client`.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from app.routers.deps import require_profile_id
from app.services import coaching_programs, swim_intake, swim_program
from app.services.coaching_db import SupabaseNotConfiguredError

router = APIRouter(prefix="/coaching/client/swim", tags=["coaching-swim"])


class SwimIntakeRequest(BaseModel):
    """Tap-driven swim intake. Unknown keys are preserved by the service."""

    model_config = {"extra": "allow"}

    unit: Optional[str] = None
    pool_length: Optional[int] = None
    ability: Optional[str] = None
    times: Optional[Dict[str, str]] = None
    weakness: Optional[List[str]] = None
    goal: Optional[str] = None
    race_week: Optional[int] = None
    strokes: Optional[List[str]] = None
    sessions_per_week: Optional[int] = Field(default=None, ge=1, le=6)
    session_minutes: Optional[int] = Field(default=None, ge=20, le=120)
    # List preferred (pool + open water). Legacy clients may still send a string.
    environment: Optional[Any] = None
    equipment: Optional[List[str]] = None
    strength_opt_in: Optional[bool] = None
    completed: Optional[bool] = None


class SwimSessionLogRequest(BaseModel):
    week: int = Field(ge=1)
    day: int = Field(ge=1)
    #: completed | modified | partial | skipped. Absent reads as completed so
    #: older app builds keep logging exactly as they did.
    status: Optional[str] = None
    session_name: Optional[str] = None
    recommended_rpe: Optional[float] = Field(default=None, ge=1, le=10)
    actual_rpe: Optional[float] = Field(default=None, ge=1, le=10)
    completed_distance: Optional[int] = Field(default=None, ge=0)
    distance_unit: Optional[str] = None
    notes: Optional[str] = Field(default=None, max_length=2000)


def _client(profile_id: str) -> Dict[str, Any]:
    try:
        return swim_intake.require_swim_client(profile_id)
    except swim_intake.NotSwimClientError:
        raise HTTPException(status_code=403, detail="not_swim_client")
    except PermissionError:
        raise HTTPException(status_code=403, detail="not_linked")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("/intake")
def get_swim_intake(profile_id: str = Depends(require_profile_id)) -> Dict[str, Any]:
    """The client's saved swim brief, for resume/edit."""
    client = _client(profile_id)
    try:
        row = swim_intake.get_swim_intake(str(client["id"]))
        return {
            "intake": row,
            "steps": list(swim_intake.INTAKE_STEPS),
            "completed": bool(row and row.get("completed_at")),
        }
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=400, detail=f"Could not load swim intake: {exc}") from exc


@router.post("/intake")
def submit_swim_intake(
    body: SwimIntakeRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    """Save the swim brief; builds the first 4-week block once it's complete."""
    _client(profile_id)
    try:
        return swim_intake.submit_swim_intake(
            profile_id, body.model_dump(exclude_none=True)
        )
    except swim_intake.NotSwimClientError:
        raise HTTPException(status_code=403, detail="not_swim_client")
    except PermissionError:
        raise HTTPException(status_code=403, detail="not_linked")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=400, detail=f"Could not save swim intake: {exc}") from exc


@router.get("/program")
def get_swim_program(profile_id: str = Depends(require_profile_id)) -> Dict[str, Any]:
    """The client's active swim program, with locked weeks left empty."""
    client = _client(profile_id)
    try:
        program = coaching_programs._active_program(str(client["id"]))
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    if not program or not swim_program.is_swim_program(program):
        return {"program": None}
    return {"program": program}


@router.post("/sessions/log")
def log_swim_session(
    body: SwimSessionLogRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    """Post-session RPE + notes. Feeds the end-of-week rebuild."""
    client = _client(profile_id)
    try:
        program = coaching_programs._active_program(str(client["id"]))
        program_id = (
            str(program["id"])
            if program and swim_program.is_swim_program(program)
            else None
        )
        log = swim_intake.log_swim_session(
            str(client["id"]),
            body.model_dump(exclude_none=True),
            program_id=program_id,
        )
        return {"ok": True, "log": log}
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=400, detail=f"Could not log swim session: {exc}") from exc


@router.get("/sessions")
def list_swim_sessions(
    limit: int = Query(default=30, ge=1, le=100),
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    client = _client(profile_id)
    try:
        return {"logs": swim_intake.list_swim_session_logs(str(client["id"]), limit=limit)}
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=400, detail=f"Could not load swim sessions: {exc}") from exc
