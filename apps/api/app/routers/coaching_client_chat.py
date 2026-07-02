"""Client-facing chat endpoints (FitFo profile JWT, entitlement-gated).

Members mint a Whop embedded-chat token and open their coach's community room or
a private direct thread. Whop secret-key calls live in app.services.whop_chat.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from pydantic import BaseModel, Field

from app.routers.deps import require_profile_id
from app.services import coaching_chat_media, coaching_client_chat, coaching_entitlements, whop_chat
from app.services.coaching_db import SupabaseNotConfiguredError

router = APIRouter(prefix="/coaching/client/chat", tags=["coaching-client-chat"])


class OpenRoomRequest(BaseModel):
    coach_id: str = Field(..., min_length=1, max_length=64)


class SendChatMessageRequest(BaseModel):
    content: str = Field(..., min_length=1, max_length=5000)


def _require_chat() -> None:
    if not whop_chat.is_configured():
        raise HTTPException(status_code=503, detail="chat_unavailable")


def _handle_whop_error(exc: Exception) -> HTTPException:
    if isinstance(exc, whop_chat.WhopPlaceholderNotConfiguredError):
        return HTTPException(status_code=503, detail="whop_placeholder_not_configured")
    if isinstance(exc, whop_chat.WhopNotConfiguredError):
        return HTTPException(status_code=503, detail="chat_unavailable")
    if isinstance(exc, whop_chat.WhopMissingDmPermissionError):
        return HTTPException(status_code=409, detail="whop_missing_dm_permission")
    if isinstance(exc, whop_chat.WhopMissingEmailError):
        return HTTPException(status_code=409, detail="whop_missing_email")
    if isinstance(exc, whop_chat.WhopChatError):
        return HTTPException(status_code=getattr(exc, "status_code", 502), detail=str(exc))
    return HTTPException(status_code=500, detail=f"chat_error: {exc}")


@router.get("/config")
def chat_config(_profile_id: str = Depends(require_profile_id)) -> Dict[str, Any]:
    return {"enabled": whop_chat.is_configured()}


@router.get("/snapshot")
def chat_snapshot(profile_id: str = Depends(require_profile_id)) -> Dict[str, Any]:
    """Latest message per chat channel — used for mobile background notifications."""
    _require_chat()
    try:
        from app.services import coaching_chat_notifications

        channels = coaching_chat_notifications.get_chat_snapshot_for_profile(profile_id)
        return {"channels": channels}
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not load chat snapshot: {exc}") from exc


class ChatMuteRequest(BaseModel):
    coach_id: str = Field(..., min_length=1, max_length=64)
    chat_kind: str = Field(..., min_length=1, max_length=32)
    muted: bool


@router.get("/mutes")
def chat_mutes(profile_id: str = Depends(require_profile_id)) -> Dict[str, Any]:
    try:
        from app.services import coaching_chat_mute

        return {"mutes": coaching_chat_mute.list_mutes(profile_id)}
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not load chat mutes: {exc}") from exc


@router.put("/mutes")
def set_chat_mute(
    body: ChatMuteRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        from app.services import coaching_chat_mute

        return coaching_chat_mute.set_mute(
            profile_id,
            body.coach_id,
            body.chat_kind,
            muted=body.muted,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not update chat mute: {exc}") from exc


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
        ent = coaching_entitlements.require_entitlement(profile_id, body.coach_id)
        client_id = ent.get("client_id")
        if not client_id:
            raise HTTPException(status_code=409, detail="client_not_linked")
        room = coaching_client_chat.get_or_create_community_room(body.coach_id, client_id)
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


def _message_payload(message: Dict[str, Any]) -> Dict[str, Any]:
    author = message.get("user") or {}
    attachments: List[Dict[str, Any]] = []
    for raw in message.get("attachments") or []:
        if not isinstance(raw, dict):
            continue
        url = raw.get("url")
        if not url and isinstance(raw.get("file"), dict):
            url = raw["file"].get("url")
        attachments.append(
            {
                "id": str(raw.get("id") or raw.get("file_id") or ""),
                "url": str(url or ""),
                "content_type": str(
                    raw.get("content_type")
                    or (raw.get("file") or {}).get("content_type")
                    or ""
                ),
                "filename": str(
                    raw.get("filename") or (raw.get("file") or {}).get("filename") or ""
                ),
            }
        )
    attachments = [item for item in attachments if item.get("url")]

    message_type = str(message.get("message_type") or "text")
    if attachments and message_type == "text":
        first_type = attachments[0].get("content_type") or ""
        message_type = "video" if first_type.startswith("video/") else "image"

    return {
        "id": str(message.get("id") or ""),
        "content": str(message.get("content") or ""),
        "created_at": message.get("created_at"),
        "message_type": message_type,
        "attachments": attachments,
        "author": {
            "id": str(author.get("id") or ""),
            "name": author.get("name") or author.get("username") or "Member",
            "is_coach": bool(author.get("is_coach")),
        },
    }


@router.get("/{kind}/{coach_id}/messages")
def list_messages(
    kind: str,
    coach_id: str,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    _require_chat()
    if kind not in coaching_client_chat.CLIENT_CHAT_KINDS:
        raise HTTPException(status_code=404, detail="chat_not_found")
    try:
        coaching_entitlements.require_entitlement(profile_id, coach_id)
        result = coaching_client_chat.get_messages_for_client(
            profile_id, coach_id, kind=kind
        )
        return {
            "current_user_id": result["current_user_id"],
            "can_post": result.get("can_post", True),
            "allow_uploads": result.get("allow_uploads", False),
            "muted": result.get("muted", False),
            "muted_until": result.get("muted_until"),
            "messages": [_message_payload(message) for message in result["messages"]],
        }
    except PermissionError as exc:
        if str(exc) == "announcements_read_only":
            raise HTTPException(status_code=403, detail="announcements_read_only") from exc
        raise HTTPException(status_code=403, detail="no_entitlement") from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise _handle_whop_error(exc) from exc


@router.post("/{kind}/{coach_id}/messages")
def send_message(
    kind: str,
    coach_id: str,
    body: SendChatMessageRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    _require_chat()
    if kind not in coaching_client_chat.CLIENT_CHAT_KINDS:
        raise HTTPException(status_code=404, detail="chat_not_found")
    try:
        coaching_entitlements.require_entitlement(profile_id, coach_id)
        message = coaching_client_chat.send_message_for_client(
            profile_id, coach_id, kind=kind, content=body.content
        )
        return {"message": _message_payload(message)}
    except PermissionError as exc:
        detail = str(exc)
        if detail in {"announcements_read_only", "uploads_not_allowed", "member_muted"}:
            raise HTTPException(status_code=403, detail=detail) from exc
        raise HTTPException(status_code=403, detail="no_entitlement") from exc
    except ValueError as exc:
        if str(exc) in {"empty_message", "unsupported_media_type", "media_too_large", "empty_media"}:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        raise HTTPException(status_code=400, detail="invalid_message") from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise _handle_whop_error(exc) from exc


@router.post("/{kind}/{coach_id}/messages/media")
async def send_message_with_media(
    kind: str,
    coach_id: str,
    profile_id: str = Depends(require_profile_id),
    content: str = Form(default=""),
    file: UploadFile = File(...),
) -> Dict[str, Any]:
    _require_chat()
    if kind not in coaching_client_chat.CLIENT_CHAT_KINDS:
        raise HTTPException(status_code=404, detail="chat_not_found")
    try:
        coaching_entitlements.require_entitlement(profile_id, coach_id)
        raw = await file.read()
        media_type, filename, _is_video = coaching_chat_media.validate_chat_media(
            raw,
            content_type=file.content_type,
            filename=file.filename,
        )
        message = coaching_client_chat.send_message_for_client(
            profile_id,
            coach_id,
            kind=kind,
            content=content,
            media_bytes=raw,
            media_filename=filename,
            media_content_type=media_type,
        )
        return {"message": _message_payload(message)}
    except PermissionError as exc:
        detail = str(exc)
        if detail in {"announcements_read_only", "uploads_not_allowed", "member_muted"}:
            raise HTTPException(status_code=403, detail=detail) from exc
        raise HTTPException(status_code=403, detail="no_entitlement") from exc
    except ValueError as exc:
        if str(exc) in {"empty_message", "unsupported_media_type", "media_too_large", "empty_media"}:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        raise HTTPException(status_code=400, detail="invalid_message") from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise _handle_whop_error(exc) from exc
