"""Client-facing chat endpoints (FitFo profile JWT, entitlement-gated).

Members mint a Whop embedded-chat token and open their coach's community room or
a private direct thread. Whop secret-key calls live in app.services.whop_chat.
"""

from __future__ import annotations

from typing import Any, Dict

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.routers.deps import require_profile_id
from app.services import coaching_client_chat, coaching_entitlements, whop_chat
from app.services.coaching_db import SupabaseNotConfiguredError

router = APIRouter(prefix="/coaching/client/chat", tags=["coaching-client-chat"])


class OpenRoomRequest(BaseModel):
    coach_id: str = Field(..., min_length=1, max_length=64)


def _require_chat() -> None:
    if not whop_chat.is_configured():
        raise HTTPException(status_code=503, detail="chat_unavailable")


def _handle_whop_error(exc: Exception) -> HTTPException:
    if isinstance(exc, whop_chat.WhopNotConfiguredError):
        return HTTPException(status_code=503, detail="chat_unavailable")
    if isinstance(exc, whop_chat.WhopChatError):
        return HTTPException(status_code=getattr(exc, "status_code", 502), detail=str(exc))
    return HTTPException(status_code=500, detail=f"chat_error: {exc}")


@router.get("/config")
def chat_config(_profile_id: str = Depends(require_profile_id)) -> Dict[str, Any]:
    return {"enabled": whop_chat.is_configured()}


@router.post("/token")
def chat_token(profile_id: str = Depends(require_profile_id)) -> Dict[str, str]:
    _require_chat()
    try:
        return {"token": coaching_client_chat.mint_client_chat_token(profile_id)}
    except PermissionError:
        raise HTTPException(status_code=403, detail="not_linked")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001 — normalize Whop failures to HTTP
        raise _handle_whop_error(exc) from exc


@router.post("/community/open")
def open_community(
    body: OpenRoomRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    _require_chat()
    try:
        coaching_entitlements.require_entitlement(profile_id, body.coach_id)
        room = coaching_client_chat.get_or_create_community_room(body.coach_id)
        return {"room_id": room.get("id"), "whop_channel_id": room.get("whop_channel_id")}
    except PermissionError:
        raise HTTPException(status_code=403, detail="no_entitlement")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise _handle_whop_error(exc) from exc


@router.post("/direct/open")
def open_direct(
    body: OpenRoomRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    _require_chat()
    try:
        ent = coaching_entitlements.require_entitlement(profile_id, body.coach_id)
        client_id = ent.get("client_id")
        if not client_id:
            raise HTTPException(status_code=409, detail="client_not_linked")
        room = coaching_client_chat.get_or_create_direct_room(body.coach_id, client_id)
        return {"room_id": room.get("id"), "whop_channel_id": room.get("whop_channel_id")}
    except HTTPException:
        raise
    except PermissionError:
        raise HTTPException(status_code=403, detail="no_entitlement")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise _handle_whop_error(exc) from exc
