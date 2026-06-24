"""Coach-authenticated chat endpoints (Whop embedded chat).

Gated by require_coach (X-Coach-Token). The coach dashboard uses these to mint a
short-lived Whop access token, list their chat rooms, and create new ones. All
Whop secret-key calls happen server-side in app.services.whop_chat.
"""

from __future__ import annotations

import logging
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.services import coaching_chat, whop_chat
from app.services.coaching_auth import require_coach
from app.services.coaching_db import SupabaseNotConfiguredError

_LOG = logging.getLogger(__name__)

router = APIRouter(prefix="/coaching/me/chat", tags=["coaching-chat"])

_ROOM_TYPES = {"group", "community", "announcement", "private"}


class CreateRoomRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    room_type: str = Field(default="group", max_length=20)
    client_id: Optional[str] = Field(default=None, max_length=64)


def _unavailable_if_unconfigured() -> None:
    if not whop_chat.is_configured():
        raise HTTPException(status_code=503, detail="chat_unavailable")


def _handle_whop_error(exc: Exception) -> "HTTPException":
    if isinstance(exc, whop_chat.WhopNotConfiguredError):
        return HTTPException(status_code=503, detail="chat_unavailable")
    if isinstance(exc, whop_chat.WhopChatError):
        return HTTPException(status_code=getattr(exc, "status_code", 502), detail=str(exc))
    return HTTPException(status_code=500, detail=f"chat_error: {exc}")


@router.get("/config")
def chat_config(_coach: Dict[str, Any] = Depends(require_coach)) -> Dict[str, Any]:
    """Whether chat is available, and whether room creation is possible."""
    return {
        "enabled": whop_chat.is_configured(),
        "can_create_rooms": bool(whop_chat.is_configured() and whop_chat.chat_app_id()),
    }


@router.post("/token")
def chat_token(coach: Dict[str, Any] = Depends(require_coach)) -> Dict[str, str]:
    """Mint a short-lived Whop embedded-chat token for the signed-in coach."""
    _unavailable_if_unconfigured()
    try:
        token = coaching_chat.mint_coach_chat_token(str(coach["id"]))
        return {"token": token}
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001 — normalize to HTTP for the client
        raise _handle_whop_error(exc) from exc


@router.get("/rooms")
def list_rooms(coach: Dict[str, Any] = Depends(require_coach)) -> Dict[str, List[Dict[str, Any]]]:
    try:
        return {"rooms": coaching_chat.list_rooms(str(coach["id"]))}
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=500, detail=f"chat_rooms_failed: {exc}") from exc


@router.post("/rooms", status_code=201)
def create_room(
    body: CreateRoomRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    _unavailable_if_unconfigured()
    room_type = body.room_type if body.room_type in _ROOM_TYPES else "group"
    if room_type == "private" and not body.client_id:
        raise HTTPException(status_code=422, detail="client_required")
    try:
        room = coaching_chat.create_room(
            str(coach["id"]),
            name=body.name.strip(),
            room_type=room_type,
            client_id=body.client_id,
        )
        return {"room": room}
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise _handle_whop_error(exc) from exc


@router.delete("/rooms/{room_id}", status_code=204)
def archive_room(
    room_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> None:
    try:
        coaching_chat.archive_room(str(coach["id"]), room_id)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=400, detail=f"chat_archive_failed: {exc}") from exc
