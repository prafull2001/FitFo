"""Coach-authenticated chat endpoints (native Supabase-backed chat).

Gated by require_coach (X-Coach-Token). The coach dashboard uses these to list
rooms, read/send/moderate messages, and manage member mutes. Messages live in
coaching_chat_messages; only the legacy /token endpoint still touches Whop.
"""

from __future__ import annotations

import logging
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from pydantic import BaseModel, Field

from app.services import coaching_chat, coaching_chat_media, whop_chat
from app.services.coaching_auth import require_coach
from app.services.coaching_db import SupabaseNotConfiguredError

_LOG = logging.getLogger(__name__)

router = APIRouter(prefix="/coaching/me/chat", tags=["coaching-chat"])

_ROOM_TYPES = {"group", "community", "announcement", "private"}


class CreateRoomRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    room_type: str = Field(default="group", max_length=20)
    client_id: Optional[str] = Field(default=None, max_length=64)


class SendRoomMessageRequest(BaseModel):
    content: str = Field(..., min_length=1, max_length=5000)


class EditRoomMessageRequest(BaseModel):
    content: str = Field(..., min_length=1, max_length=5000)


class MemberMuteRequest(BaseModel):
    client_id: str = Field(..., min_length=1, max_length=64)
    muted: bool = True
    duration: str = Field(default="forever", max_length=16)


def _handle_chat_error(exc: Exception) -> "HTTPException":
    return HTTPException(status_code=500, detail=f"chat_error: {exc}")


@router.get("/config")
def chat_config(_coach: Dict[str, Any] = Depends(require_coach)) -> Dict[str, Any]:
    """Native chat is always available once Supabase is configured."""
    return {"enabled": True, "can_create_rooms": True}


@router.post("/token")
def chat_token(coach: Dict[str, Any] = Depends(require_coach)) -> Dict[str, str]:
    """Legacy: mint a short-lived Whop embedded-chat token (web dashboard)."""
    if not whop_chat.is_configured():
        raise HTTPException(status_code=503, detail="chat_unavailable")
    try:
        token = coaching_chat.mint_coach_chat_token(str(coach["id"]))
        return {"token": token}
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except whop_chat.WhopNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail="chat_unavailable") from exc
    except whop_chat.WhopChatError as exc:
        raise HTTPException(
            status_code=getattr(exc, "status_code", 502), detail=str(exc)
        ) from exc
    except Exception as exc:  # noqa: BLE001 — normalize to HTTP for the client
        raise _handle_chat_error(exc) from exc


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
        raise _handle_chat_error(exc) from exc


@router.get("/rooms/{room_id}/messages")
def room_messages(
    room_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """The coach's native view of a shared room, with moderation metadata."""
    try:
        return coaching_chat.get_room_messages_for_coach(str(coach["id"]), room_id)
    except PermissionError as exc:
        raise HTTPException(status_code=404, detail="room_not_found") from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise _handle_chat_error(exc) from exc


@router.post("/rooms/{room_id}/messages", status_code=201)
def send_room_message(
    room_id: str,
    body: SendRoomMessageRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    try:
        message = coaching_chat.send_room_message_for_coach(
            str(coach["id"]), room_id, content=body.content
        )
        return {"message": message}
    except PermissionError as exc:
        detail = str(exc)
        if detail == "uploads_not_allowed":
            raise HTTPException(status_code=403, detail=detail) from exc
        raise HTTPException(status_code=404, detail="room_not_found") from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise _handle_chat_error(exc) from exc


@router.post("/rooms/{room_id}/messages/media", status_code=201)
async def send_room_message_with_media(
    room_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
    content: str = Form(default=""),
    file: UploadFile = File(...),
) -> Dict[str, Any]:
    try:
        raw = await file.read()
        media_type, filename, _is_video = coaching_chat_media.validate_chat_media(
            raw,
            content_type=file.content_type,
            filename=file.filename,
        )
        message = coaching_chat.send_room_message_with_media_for_coach(
            str(coach["id"]),
            room_id,
            content=content,
            media_bytes=raw,
            media_filename=filename,
            media_content_type=media_type,
        )
        return {"message": message}
    except PermissionError as exc:
        detail = str(exc)
        if detail == "uploads_not_allowed":
            raise HTTPException(status_code=403, detail=detail) from exc
        raise HTTPException(status_code=404, detail="room_not_found") from exc
    except ValueError as exc:
        if str(exc) in {"empty_message", "unsupported_media_type", "media_too_large", "empty_media"}:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        raise HTTPException(status_code=400, detail="invalid_message") from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise _handle_chat_error(exc) from exc


@router.delete("/rooms/{room_id}/messages/{message_id}", status_code=204)
def delete_room_message(
    room_id: str,
    message_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> None:
    """Moderation: the coach removes a message from one of their rooms."""
    try:
        coaching_chat.delete_room_message_for_coach(
            str(coach["id"]), room_id, message_id
        )
    except PermissionError as exc:
        raise HTTPException(status_code=404, detail="room_not_found") from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise _handle_chat_error(exc) from exc


@router.patch("/rooms/{room_id}/messages/{message_id}")
def edit_room_message(
    room_id: str,
    message_id: str,
    body: EditRoomMessageRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Edit one of the coach's own text messages in a room."""
    try:
        message = coaching_chat.edit_room_message_for_coach(
            str(coach["id"]), room_id, message_id, content=body.content
        )
        return {"message": message}
    except PermissionError as exc:
        detail = str(exc)
        if detail in {"message_not_editable", "message_not_found"}:
            raise HTTPException(status_code=404, detail=detail) from exc
        raise HTTPException(status_code=404, detail="room_not_found") from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise _handle_chat_error(exc) from exc


@router.get("/member-mutes")
def member_mutes(coach: Dict[str, Any] = Depends(require_coach)) -> Dict[str, Any]:
    """Active posting mutes the coach has issued for their group channels."""
    try:
        from app.services import coaching_chat_member_mute

        return {"mutes": coaching_chat_member_mute.list_mutes(str(coach["id"]))}
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=400, detail=f"chat_mutes_failed: {exc}") from exc


@router.put("/member-mutes")
def set_member_mute(
    body: MemberMuteRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Mute (timed) or unmute a client in the coach's group channels."""
    try:
        from app.services import coaching_chat_member_mute

        coach_id = str(coach["id"])
        if not body.muted:
            coaching_chat_member_mute.clear_mute(coach_id, body.client_id)
            return {"client_id": body.client_id, "muted": False, "muted_until": None}
        result = coaching_chat_member_mute.set_mute(
            coach_id, body.client_id, duration=body.duration
        )
        return {
            "client_id": body.client_id,
            "muted": True,
            "muted_until": result.get("muted_until"),
        }
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=400, detail=f"chat_mute_failed: {exc}") from exc


@router.post("/messages/{message_id}/like")
def toggle_message_like(
    message_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    try:
        return coaching_chat.toggle_message_like_for_coach(str(coach["id"]), message_id)
    except PermissionError as exc:
        raise HTTPException(status_code=404, detail="message_not_found") from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise _handle_chat_error(exc) from exc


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
