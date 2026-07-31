"""Scheduled 1:1 coach <-> client call endpoints.

Coach routes (``X-Coach-Token``) book, edit, cancel and start appointments.
Client routes (profile JWT) list their calls and accept/decline the ones the
coach asked them to confirm.
"""

from __future__ import annotations

from typing import Any, Dict, List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from app.routers.deps import require_profile_id
from app.services import coaching_scheduled_calls as svc
from app.services.coaching_auth import require_coach
from app.services.coaching_db import SupabaseNotConfiguredError

router = APIRouter(prefix="/coaching", tags=["coaching-scheduled-calls"])


class ScheduleCallRequest(BaseModel):
    client_id: str = Field(..., min_length=1)
    scheduled_start_at: str = Field(..., min_length=1)
    duration_minutes: int = Field(default=30, ge=5, le=480)
    title: Optional[str] = Field(default=None, max_length=120)
    note: Optional[str] = Field(default=None, max_length=1000)
    requires_approval: bool = False
    media_mode: Literal["video", "audio"] = "video"


class UpdateScheduledCallRequest(BaseModel):
    scheduled_start_at: Optional[str] = None
    duration_minutes: Optional[int] = Field(default=None, ge=5, le=480)
    title: Optional[str] = Field(default=None, max_length=120)
    note: Optional[str] = Field(default=None, max_length=1000)
    requires_approval: Optional[bool] = None
    media_mode: Optional[Literal["video", "audio"]] = None


class CancelScheduledCallRequest(BaseModel):
    reason: Optional[str] = Field(default=None, max_length=500)


class DeclineScheduledCallRequest(BaseModel):
    reason: Optional[str] = Field(default=None, max_length=500)


#: Client-recoverable states get a 409 so the UI can show the real reason.
_CONFLICT_CODES = {
    "slot_conflict",
    "call_not_open",
    "call_not_pending",
    "call_already_started",
    "awaiting_client_approval",
    "outside_call_window",
    "client_not_linked",
    "call_busy",
    "coach_already_live",
}


def _map_value_error(exc: ValueError) -> HTTPException:
    detail = str(exc) or "bad_request"
    if detail in _CONFLICT_CODES:
        return HTTPException(status_code=409, detail=detail)
    return HTTPException(status_code=400, detail=detail)


def _provider_error(exc: Exception) -> HTTPException:
    detail = str(exc)
    status = 503 if detail in {"agora_not_configured", "agora_token_builder_missing"} else 400
    return HTTPException(status_code=status, detail=detail)


# ─── coach ──────────────────────────────────────────────────────────────────


@router.post("/scheduled-calls", status_code=201)
def schedule_call(
    body: ScheduleCallRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    try:
        return svc.create_call(
            str(coach["id"]),
            body.client_id,
            scheduled_start_at=body.scheduled_start_at,
            duration_minutes=body.duration_minutes,
            title=body.title,
            note=body.note,
            requires_approval=body.requires_approval,
            media_mode=body.media_mode,
        )
    except PermissionError:
        raise HTTPException(status_code=403, detail="not_your_client")
    except LookupError:
        raise HTTPException(status_code=404, detail="client_not_found")
    except ValueError as exc:
        raise _map_value_error(exc) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not schedule the call: {exc}") from exc


@router.get("/scheduled-calls")
def list_scheduled_calls(
    start: Optional[str] = Query(None),
    end: Optional[str] = Query(None),
    status: Optional[str] = Query(
        None, description="Comma-separated statuses. Defaults to all."
    ),
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, List[Dict[str, Any]]]:
    statuses = [s.strip() for s in (status or "").split(",") if s.strip()] or None
    try:
        return {
            "calls": svc.list_for_coach(
                str(coach["id"]), start=start, end=end, statuses=statuses
            )
        }
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Could not load the schedule: {exc}") from exc


@router.get("/scheduled-calls/{call_id}")
def get_scheduled_call(
    call_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    try:
        return svc.get_for_coach(str(coach["id"]), call_id)
    except PermissionError:
        raise HTTPException(status_code=403, detail="not_your_call")
    except LookupError:
        raise HTTPException(status_code=404, detail="scheduled_call_not_found")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Could not load the call: {exc}") from exc


@router.patch("/scheduled-calls/{call_id}")
def update_scheduled_call(
    call_id: str,
    body: UpdateScheduledCallRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    try:
        return svc.update_call(
            str(coach["id"]),
            call_id,
            **body.model_dump(exclude_unset=True),
        )
    except PermissionError:
        raise HTTPException(status_code=403, detail="not_your_call")
    except LookupError:
        raise HTTPException(status_code=404, detail="scheduled_call_not_found")
    except ValueError as exc:
        raise _map_value_error(exc) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not update the call: {exc}") from exc


@router.post("/scheduled-calls/{call_id}/cancel")
def cancel_scheduled_call(
    call_id: str,
    body: CancelScheduledCallRequest | None = None,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    try:
        return svc.cancel_call(
            actor="coach",
            actor_id=str(coach["id"]),
            call_id=call_id,
            reason=body.reason if body else None,
        )
    except PermissionError:
        raise HTTPException(status_code=403, detail="not_your_call")
    except LookupError:
        raise HTTPException(status_code=404, detail="scheduled_call_not_found")
    except ValueError as exc:
        raise _map_value_error(exc) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not cancel the call: {exc}") from exc


@router.post("/scheduled-calls/{call_id}/start")
def start_scheduled_call(
    call_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Ring the client for this appointment, reusing the private-call path."""
    try:
        return svc.start_call(str(coach["id"]), call_id)
    except PermissionError:
        raise HTTPException(status_code=403, detail="not_your_call")
    except LookupError:
        raise HTTPException(status_code=404, detail="scheduled_call_not_found")
    except ValueError as exc:
        raise _map_value_error(exc) from exc
    except RuntimeError as exc:
        raise _provider_error(exc) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not start the call: {exc}") from exc


@router.post("/scheduled-calls/{call_id}/complete")
def complete_scheduled_call(
    call_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    try:
        return svc.complete_call(str(coach["id"]), call_id)
    except PermissionError:
        raise HTTPException(status_code=403, detail="not_your_call")
    except LookupError:
        raise HTTPException(status_code=404, detail="scheduled_call_not_found")
    except ValueError as exc:
        raise _map_value_error(exc) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not complete the call: {exc}") from exc


# ─── client ─────────────────────────────────────────────────────────────────


@router.get("/client/scheduled-calls")
def list_client_scheduled_calls(
    coach_id: Optional[str] = Query(None),
    include_past: bool = Query(False),
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, List[Dict[str, Any]]]:
    try:
        return {
            "calls": svc.list_for_client(
                profile_id, coach_id=coach_id, include_past=include_past
            )
        }
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Could not load your calls: {exc}") from exc


@router.get("/client/scheduled-calls/{call_id}")
def get_client_scheduled_call(
    call_id: str,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        return svc.get_for_client(profile_id, call_id)
    except PermissionError:
        raise HTTPException(status_code=403, detail="not_your_call")
    except LookupError:
        raise HTTPException(status_code=404, detail="scheduled_call_not_found")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Could not load the call: {exc}") from exc


@router.post("/client/scheduled-calls/{call_id}/accept")
def accept_scheduled_call(
    call_id: str,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        return svc.respond(profile_id, call_id, accept=True)
    except PermissionError:
        raise HTTPException(status_code=403, detail="not_your_call")
    except LookupError:
        raise HTTPException(status_code=404, detail="scheduled_call_not_found")
    except ValueError as exc:
        raise _map_value_error(exc) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not confirm the call: {exc}") from exc


@router.post("/client/scheduled-calls/{call_id}/decline")
def decline_scheduled_call(
    call_id: str,
    body: DeclineScheduledCallRequest | None = None,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        return svc.respond(
            profile_id, call_id, accept=False, reason=body.reason if body else None
        )
    except PermissionError:
        raise HTTPException(status_code=403, detail="not_your_call")
    except LookupError:
        raise HTTPException(status_code=404, detail="scheduled_call_not_found")
    except ValueError as exc:
        raise _map_value_error(exc) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not decline the call: {exc}") from exc


@router.post("/client/scheduled-calls/{call_id}/cancel")
def client_cancel_scheduled_call(
    call_id: str,
    body: CancelScheduledCallRequest | None = None,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        return svc.cancel_call(
            actor="client",
            actor_id=profile_id,
            call_id=call_id,
            reason=body.reason if body else None,
        )
    except PermissionError:
        raise HTTPException(status_code=403, detail="not_your_call")
    except LookupError:
        raise HTTPException(status_code=404, detail="scheduled_call_not_found")
    except ValueError as exc:
        raise _map_value_error(exc) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not cancel the call: {exc}") from exc
