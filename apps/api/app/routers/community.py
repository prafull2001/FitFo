"""Free community API — the app-wide social layer.

Thin HTTP layer over `services.community`. Every route requires an authenticated
FitFo profile and auto-joins the caller on first touch, so the mobile client can
open the community with zero setup. See sql/152_free_community.sql.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field

from app.routers.deps import require_profile_id
from app.services import community, community_chat
from app.services.schema_migrations import (
    is_missing_table_error,
    missing_table_http_detail,
)

router = APIRouter(prefix="/community", tags=["community"])

_MIGRATION_FILE = "152_free_community.sql"
_CHAT_MIGRATION_FILE = "176_community_chat.sql"


def _guard(exc: Exception) -> None:
    """Re-raise DB 'table missing' as a clean 503 with the migration hint."""
    if is_missing_table_error(exc, "community_"):
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=missing_table_http_detail("community_*", _MIGRATION_FILE),
        ) from exc


# --- request models --------------------------------------------------------

class JoinRequest(BaseModel):
    interests: List[str] = Field(default_factory=list)


class CreatePostRequest(BaseModel):
    channel: str = "general"
    kind: str = "text"
    body: str = ""
    media_urls: List[str] = Field(default_factory=list)
    workout_summary: Optional[Dict[str, Any]] = None
    seed_key: Optional[str] = None


class ReactRequest(BaseModel):
    kind: str = "fire"


class TrackRequest(BaseModel):
    name: str
    meta: Dict[str, Any] = Field(default_factory=dict)


class ChatMessageRequest(BaseModel):
    body: str = Field(..., min_length=1, max_length=1000)


class ChatReportRequest(BaseModel):
    reason: str = "other"
    note: Optional[str] = None


class ChatMuteRequest(BaseModel):
    status: str = Field(default="muted", description="active | muted | banned")


def _chat_guard(exc: Exception) -> None:
    if is_missing_table_error(exc, "community_chat"):
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=missing_table_http_detail(
                "community_chat_messages", _CHAT_MIGRATION_FILE
            ),
        ) from exc
    _guard(exc)


# --- routes ----------------------------------------------------------------

@router.get("/channels")
def get_channels(_: str = Depends(require_profile_id)) -> Dict[str, Any]:
    try:
        return {"channels": community.list_channels()}
    except Exception as exc:  # noqa: BLE001
        _guard(exc)
        raise


@router.get("/me")
def get_me(profile_id: str = Depends(require_profile_id)) -> Dict[str, Any]:
    try:
        return community.get_me(profile_id)
    except Exception as exc:  # noqa: BLE001
        _guard(exc)
        raise


@router.post("/join")
def join(
    payload: JoinRequest, profile_id: str = Depends(require_profile_id)
) -> Dict[str, Any]:
    try:
        community.ensure_member(profile_id, interests=payload.interests)
        return community.get_me(profile_id)
    except Exception as exc:  # noqa: BLE001
        _guard(exc)
        raise


@router.get("/feed")
def get_feed(
    profile_id: str = Depends(require_profile_id),
    channel: str = Query("general"),
    limit: int = Query(40, ge=1, le=100),
) -> Dict[str, Any]:
    try:
        return {"posts": community.get_feed(profile_id, channel, limit=limit)}
    except community.ChannelNotFound as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        _guard(exc)
        raise


@router.post("/posts", status_code=status.HTTP_201_CREATED)
def create_post(
    payload: CreatePostRequest, profile_id: str = Depends(require_profile_id)
) -> Dict[str, Any]:
    body = (payload.body or "").strip()
    if not body and not payload.media_urls:
        raise HTTPException(status_code=422, detail="Post can't be empty.")
    try:
        post = community.create_post(
            profile_id,
            channel_key=payload.channel,
            kind=payload.kind,
            body=body,
            media_urls=payload.media_urls,
            workout_summary=payload.workout_summary,
            seed_key=payload.seed_key,
        )
        return {"post": post}
    except community.ChannelNotFound as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except community.ForbiddenPost as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        _guard(exc)
        raise


@router.post("/posts/{post_id}/react")
def react(
    post_id: str,
    payload: ReactRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        return community.toggle_reaction(profile_id, post_id, payload.kind)
    except community.PostNotFound as exc:
        raise HTTPException(status_code=404, detail="Post not found.") from exc
    except Exception as exc:  # noqa: BLE001
        _guard(exc)
        raise


@router.get("/events")
def get_events(_: str = Depends(require_profile_id)) -> Dict[str, Any]:
    try:
        return {"events": community.list_events()}
    except Exception as exc:  # noqa: BLE001
        _guard(exc)
        raise


@router.post("/track", status_code=status.HTTP_202_ACCEPTED)
def track(
    payload: TrackRequest, profile_id: str = Depends(require_profile_id)
) -> Dict[str, Any]:
    community.track(profile_id, payload.name, payload.meta)
    return {"ok": True}


@router.get("/chat/messages")
def get_chat_messages(
    profile_id: str = Depends(require_profile_id),
    before: Optional[str] = Query(default=None),
    limit: int = Query(80, ge=1, le=100),
) -> Dict[str, Any]:
    try:
        return community_chat.list_messages(profile_id, before=before, limit=limit)
    except Exception as exc:  # noqa: BLE001
        _chat_guard(exc)
        raise


@router.post("/chat/messages", status_code=status.HTTP_201_CREATED)
def post_chat_message(
    payload: ChatMessageRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        return community_chat.send_message(profile_id, payload.body)
    except community_chat.ChatForbidden as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except community_chat.ChatValidation as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        _chat_guard(exc)
        raise


@router.delete("/chat/messages/{message_id}")
def delete_chat_message(
    message_id: str,
    profile_id: str = Depends(require_profile_id),
    reason: Optional[str] = Query(default=None),
) -> Dict[str, Any]:
    try:
        return community_chat.hide_message(profile_id, message_id, reason=reason)
    except community_chat.ChatNotFound as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except community_chat.ChatForbidden as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        _chat_guard(exc)
        raise


@router.post("/chat/messages/{message_id}/report", status_code=status.HTTP_201_CREATED)
def report_chat_message(
    message_id: str,
    payload: ChatReportRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        return community_chat.report_message(
            profile_id,
            message_id,
            reason=payload.reason,
            note=payload.note,
        )
    except community_chat.ChatNotFound as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except community_chat.ChatValidation as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        _chat_guard(exc)
        raise


@router.post("/chat/members/{target_profile_id}/status")
def set_chat_member_status(
    target_profile_id: str,
    payload: ChatMuteRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        return community_chat.set_member_chat_status(
            profile_id,
            target_profile_id,
            status=payload.status,
        )
    except community_chat.ChatForbidden as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except community_chat.ChatValidation as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        _chat_guard(exc)
        raise
