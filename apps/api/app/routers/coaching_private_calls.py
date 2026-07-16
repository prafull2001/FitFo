"""Private 1:1 coach↔client call endpoints."""

from __future__ import annotations

from typing import Any, Dict, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.routers.deps import require_profile_id
from app.services import coaching_private_calls as svc
from app.services.coaching_auth import require_coach
from app.services.coaching_db import SupabaseNotConfiguredError

router = APIRouter(prefix="/coaching", tags=["coaching-private-calls"])


class StartPrivateCallRequest(BaseModel):
    client_id: str = Field(..., min_length=1)
    media_mode: Literal["video", "audio"] = "video"


def _provider_error(exc: Exception) -> HTTPException:
    detail = str(exc)
    status = 503 if detail in {"agora_not_configured", "agora_token_builder_missing"} else 400
    return HTTPException(status_code=status, detail=detail)


def _map_value_error(exc: ValueError) -> HTTPException:
    detail = str(exc) or "bad_request"
    if detail in {"call_busy", "coach_already_live"}:
        return HTTPException(status_code=409, detail=detail)
    if detail in {"call_not_ringing", "call_not_active", "client_not_linked", "invalid_media_mode"}:
        return HTTPException(status_code=409, detail=detail)
    return HTTPException(status_code=400, detail=detail)


@router.post("/private-calls")
def start_private_call(
    body: StartPrivateCallRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    try:
        return svc.start_call(str(coach["id"]), body.client_id, media_mode=body.media_mode)
    except PermissionError:
        raise HTTPException(status_code=403, detail="not_your_client")
    except LookupError:
        raise HTTPException(status_code=404, detail="client_not_found")
    except ValueError as exc:
        raise _map_value_error(exc) from exc
    except RuntimeError as exc:
        raise _provider_error(exc) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not start call: {exc}") from exc


@router.get("/private-calls/active")
def active_private_call_coach(
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    try:
        return svc.get_active_for_coach(str(coach["id"]))
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Could not load call: {exc}") from exc


@router.get("/client/private-calls/active")
def active_private_call_client(
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        return svc.get_active_for_profile(profile_id)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Could not load call: {exc}") from exc


@router.get("/private-calls/{call_id}")
def get_private_call_coach(
    call_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    try:
        return svc.get_call(call_id, actor="coach", actor_id=str(coach["id"]))
    except PermissionError:
        raise HTTPException(status_code=403, detail="not_your_call")
    except LookupError:
        raise HTTPException(status_code=404, detail="call_not_found")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Could not load call: {exc}") from exc


@router.get("/client/private-calls/{call_id}")
def get_private_call_client(
    call_id: str,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        return svc.get_call(call_id, actor="client", actor_id=profile_id)
    except PermissionError:
        raise HTTPException(status_code=403, detail="not_your_call")
    except LookupError:
        raise HTTPException(status_code=404, detail="call_not_found")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Could not load call: {exc}") from exc


@router.post("/client/private-calls/{call_id}/answer")
def answer_private_call(
    call_id: str,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        return svc.answer_call(profile_id, call_id)
    except PermissionError:
        raise HTTPException(status_code=403, detail="not_your_call")
    except LookupError:
        raise HTTPException(status_code=404, detail="call_not_found")
    except ValueError as exc:
        raise _map_value_error(exc) from exc
    except RuntimeError as exc:
        raise _provider_error(exc) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not answer: {exc}") from exc


@router.post("/client/private-calls/{call_id}/decline")
def decline_private_call(
    call_id: str,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        return svc.decline_call(profile_id, call_id)
    except PermissionError:
        raise HTTPException(status_code=403, detail="not_your_call")
    except LookupError:
        raise HTTPException(status_code=404, detail="call_not_found")
    except ValueError as exc:
        raise _map_value_error(exc) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not decline: {exc}") from exc


@router.post("/private-calls/{call_id}/cancel")
def cancel_private_call(
    call_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    try:
        return svc.cancel_call(str(coach["id"]), call_id)
    except PermissionError:
        raise HTTPException(status_code=403, detail="not_your_call")
    except LookupError:
        raise HTTPException(status_code=404, detail="call_not_found")
    except ValueError as exc:
        raise _map_value_error(exc) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not cancel: {exc}") from exc


@router.post("/private-calls/{call_id}/end")
def end_private_call_coach(
    call_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    try:
        return svc.end_call(actor="coach", actor_id=str(coach["id"]), call_id=call_id)
    except PermissionError:
        raise HTTPException(status_code=403, detail="not_your_call")
    except LookupError:
        raise HTTPException(status_code=404, detail="call_not_found")
    except ValueError as exc:
        raise _map_value_error(exc) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not end call: {exc}") from exc


@router.post("/client/private-calls/{call_id}/end")
def end_private_call_client(
    call_id: str,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        return svc.end_call(actor="client", actor_id=profile_id, call_id=call_id)
    except PermissionError:
        raise HTTPException(status_code=403, detail="not_your_call")
    except LookupError:
        raise HTTPException(status_code=404, detail="call_not_found")
    except ValueError as exc:
        raise _map_value_error(exc) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not end call: {exc}") from exc


@router.post("/private-calls/{call_id}/join")
def join_private_call_coach(
    call_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    try:
        return svc.join_call(actor="coach", actor_id=str(coach["id"]), call_id=call_id)
    except PermissionError:
        raise HTTPException(status_code=403, detail="not_your_call")
    except LookupError:
        raise HTTPException(status_code=404, detail="call_not_found")
    except ValueError as exc:
        raise _map_value_error(exc) from exc
    except RuntimeError as exc:
        raise _provider_error(exc) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not join: {exc}") from exc


@router.post("/client/private-calls/{call_id}/join")
def join_private_call_client(
    call_id: str,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        return svc.join_call(actor="client", actor_id=profile_id, call_id=call_id)
    except PermissionError:
        raise HTTPException(status_code=403, detail="not_your_call")
    except LookupError:
        raise HTTPException(status_code=404, detail="call_not_found")
    except ValueError as exc:
        raise _map_value_error(exc) from exc
    except RuntimeError as exc:
        raise _provider_error(exc) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not join: {exc}") from exc
