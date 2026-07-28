"""Client-facing chat endpoints (FitFo profile JWT, entitlement-gated).

Members read and post their coach's shared rooms (announcements/general/ask)
and their private direct thread. Messages are stored natively in Supabase
(``coaching_chat_messages``) — see app.services.coaching_chat_store.
"""

from __future__ import annotations

from typing import Any, Dict, List

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from pydantic import BaseModel, Field

from app.routers.deps import require_profile_id
from app.services import coaching_chat_media, coaching_client_chat, coaching_entitlements
from app.services.coaching_db import SupabaseNotConfiguredError

router = APIRouter(prefix="/coaching/client/chat", tags=["coaching-client-chat"])


class OpenRoomRequest(BaseModel):
    coach_id: str = Field(..., min_length=1, max_length=64)


class SendChatMessageRequest(BaseModel):
    content: str = Field(..., min_length=1, max_length=5000)


@router.get("/config")
def chat_config(_profile_id: str = Depends(require_profile_id)) -> Dict[str, Any]:
    return {"enabled": True}


@router.get("/snapshot")
def chat_snapshot(profile_id: str = Depends(require_profile_id)) -> Dict[str, Any]:
    """Latest message per chat channel — used for mobile background notifications."""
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


@router.post("/community/open")
def open_community(
    body: OpenRoomRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        ent = coaching_entitlements.require_chat_access(
            profile_id, body.coach_id, kind="general"
        )
        client_id = ent.get("client_id")
        if not client_id:
            from app.services.coaching_client import ensure_client_for_coach

            client = ensure_client_for_coach(profile_id, body.coach_id)
            client_id = (client or {}).get("id")
        if not client_id:
            raise HTTPException(status_code=409, detail="client_not_linked")
        room = coaching_client_chat.get_or_create_community_room(body.coach_id, client_id)
        return {"room_id": room.get("id"), "whop_channel_id": room.get("whop_channel_id")}
    except HTTPException:
        raise
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=500, detail=f"chat_error: {exc}") from exc


@router.post("/direct/open")
def open_direct(
    body: OpenRoomRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        # Same gate as message list — duo partners + community membership.
        ent = coaching_entitlements.require_chat_access(
            profile_id, body.coach_id, kind="direct"
        )
        client_id = ent.get("client_id")
        if not client_id:
            from app.services.coaching_client import ensure_client_for_coach

            client = ensure_client_for_coach(profile_id, body.coach_id)
            client_id = (client or {}).get("id")
        if not client_id:
            raise HTTPException(status_code=409, detail="client_not_linked")
        room = coaching_client_chat.get_or_create_direct_room(body.coach_id, client_id)
        return {"room_id": room.get("id"), "whop_channel_id": room.get("whop_channel_id")}
    except HTTPException:
        raise
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc) or "no_entitlement") from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=500, detail=f"chat_error: {exc}") from exc


def _message_payload(message: Dict[str, Any]) -> Dict[str, Any]:
    author = message.get("author") or message.get("user") or {}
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
        if first_type.startswith("video/"):
            message_type = "video"
        elif first_type.startswith("audio/"):
            message_type = "audio"
        else:
            message_type = "image"

    payload: Dict[str, Any] = {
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
        "like_count": int(message.get("like_count") or 0),
        "liked_by_me": bool(message.get("liked_by_me")),
    }
    if author.get("client_id"):
        payload["author"]["client_id"] = str(author["client_id"])
    # Interactive message state (e.g. webinar follow-up buttons) — clients render
    # from this, never from parsing content.
    metadata = message.get("metadata")
    if metadata:
        payload["metadata"] = metadata
    return payload


@router.get("/{kind}/{coach_id}/messages")
def list_messages(
    kind: str,
    coach_id: str,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    if kind not in coaching_client_chat.CLIENT_CHAT_KINDS:
        raise HTTPException(status_code=404, detail="chat_not_found")
    try:
        coaching_entitlements.require_chat_access(profile_id, coach_id, kind=kind)
        result = coaching_client_chat.get_messages_for_client(
            profile_id, coach_id, kind=kind
        )
        return {
            "current_user_id": result["current_user_id"],
            "can_post": result.get("can_post", True),
            "allow_uploads": result.get("allow_uploads", False),
            "muted": result.get("muted", False),
            "muted_until": result.get("muted_until"),
            "messages": result["messages"],
        }
    except PermissionError as exc:
        detail = str(exc)
        if detail in {"no_entitlement", "not_linked"}:
            raise HTTPException(status_code=403, detail=detail) from exc
        if detail == "announcements_read_only":
            raise HTTPException(status_code=403, detail="announcements_read_only") from exc
        raise HTTPException(status_code=403, detail="no_entitlement") from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=500, detail=f"chat_error: {exc}") from exc


@router.post("/{kind}/{coach_id}/messages")
def send_message(
    kind: str,
    coach_id: str,
    body: SendChatMessageRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    if kind not in coaching_client_chat.CLIENT_CHAT_KINDS:
        raise HTTPException(status_code=404, detail="chat_not_found")
    try:
        coaching_entitlements.require_chat_access(profile_id, coach_id, kind=kind)
        message = coaching_client_chat.send_message_for_client(
            profile_id, coach_id, kind=kind, content=body.content
        )
        return {"message": _message_payload(message)}
    except PermissionError as exc:
        detail = str(exc)
        if detail in {"no_entitlement", "not_linked"}:
            raise HTTPException(status_code=403, detail=detail) from exc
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
        raise HTTPException(status_code=500, detail=f"chat_error: {exc}") from exc


@router.post("/{kind}/{coach_id}/messages/media")
async def send_message_with_media(
    kind: str,
    coach_id: str,
    profile_id: str = Depends(require_profile_id),
    content: str = Form(default=""),
    file: UploadFile = File(...),
) -> Dict[str, Any]:
    if kind not in coaching_client_chat.CLIENT_CHAT_KINDS:
        raise HTTPException(status_code=404, detail="chat_not_found")
    try:
        coaching_entitlements.require_chat_access(profile_id, coach_id, kind=kind)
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
        if detail in {"no_entitlement", "not_linked"}:
            raise HTTPException(status_code=403, detail=detail) from exc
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
        raise HTTPException(status_code=500, detail=f"chat_error: {exc}") from exc


@router.post("/messages/{message_id}/like")
def toggle_message_like(
    message_id: str,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        return coaching_client_chat.toggle_message_like_for_client(profile_id, message_id)
    except PermissionError as exc:
        detail = str(exc)
        if detail in {"no_entitlement", "not_linked", "message_not_found"}:
            status = 404 if detail == "message_not_found" else 403
            raise HTTPException(status_code=status, detail=detail) from exc
        raise HTTPException(status_code=403, detail="no_entitlement") from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=500, detail=f"chat_error: {exc}") from exc
