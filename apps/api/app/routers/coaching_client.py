"""Client-facing coaching endpoints for the FitFo mobile app.

Authenticated by the FitFo profile JWT (require_profile_id) — NOT a coach token.
The coach links a client to a FitFo profile from the dashboard; these endpoints
resolve the linked coaching data and accept the client's write-backs.
"""

from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.routers.deps import require_profile_id
from app.services import coaching_client, supabase_db
from app.services.coaching_db import SupabaseNotConfiguredError

router = APIRouter(prefix="/coaching/client", tags=["coaching-client"])


class WorkoutCompleteRequest(BaseModel):
    week: Optional[int] = None
    day: Optional[int] = None
    name: Optional[str] = Field(default=None, max_length=200)


class ClaimRequest(BaseModel):
    code: str = Field(..., min_length=4, max_length=24)


class CheckinRequest(BaseModel):
    date: Optional[str] = None
    workout_completed: Optional[str] = None
    nutrition_on_plan: Optional[str] = None
    weight: Optional[float] = None
    mood: Optional[int] = Field(default=None, ge=1, le=5)
    sleep_hours: Optional[float] = None
    notes: Optional[str] = Field(default=None, max_length=2000)


@router.get("/me")
def client_me(profile_id: str = Depends(require_profile_id)) -> Dict[str, Any]:
    try:
        username = None
        prof = supabase_db.get_profile_by_id(profile_id)
        if prof:
            username = prof.get("username")
        return coaching_client.get_me(profile_id, my_username=username)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to load coaching: {exc}") from exc


@router.post("/claim")
def claim_coaching(
    body: ClaimRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    """Redeem a coaching claim code to link this account to the coach + offer."""
    try:
        return coaching_client.claim_entitlement(profile_id, body.code)
    except ValueError:
        raise HTTPException(status_code=400, detail="code_required")
    except LookupError:
        raise HTTPException(status_code=404, detail="invalid_code")
    except PermissionError:
        raise HTTPException(status_code=409, detail="code_already_claimed")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not claim code: {exc}") from exc


@router.post("/workout-complete")
def workout_complete(
    body: WorkoutCompleteRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        return coaching_client.complete_workout(
            profile_id, week=body.week, day=body.day, name=body.name
        )
    except PermissionError:
        raise HTTPException(status_code=403, detail="not_linked")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not record workout: {exc}") from exc


@router.post("/checkin")
def checkin(
    body: CheckinRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        return coaching_client.submit_checkin(profile_id, body.model_dump(exclude_none=True))
    except PermissionError:
        raise HTTPException(status_code=403, detail="not_linked")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not save check-in: {exc}") from exc
