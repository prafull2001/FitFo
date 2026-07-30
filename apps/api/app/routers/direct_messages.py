"""Direct message API — private 1:1 threads between friends.

Thin HTTP layer over `services.direct_messages`. Every route is scoped to the
authenticated profile and re-checks the friend link, so an unfriend closes the
channel immediately. See sql/210_viral_social_feed.sql.
"""

from __future__ import annotations

from typing import Any, Dict, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field

from app.routers.deps import require_profile_id
from app.services import direct_messages, friend_notifications
from app.services.schema_migrations import (
    is_missing_table_error,
    missing_table_http_detail,
)

router = APIRouter(prefix="/dm", tags=["direct-messages"])

_MIGRATION_FILE = "210_viral_social_feed.sql"


def _guard(exc: Exception) -> None:
    """Re-raise a missing DM table as a clean 503 with the migration hint."""
    for table in ("dm_threads", "dm_messages", "dm_reports"):
        if is_missing_table_error(exc, table):
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=missing_table_http_detail(table, _MIGRATION_FILE),
            ) from exc


def _handle(exc: Exception) -> None:
    """Map service errors onto HTTP codes. Always raises."""
    if isinstance(exc, direct_messages.DmForbidden):
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    if isinstance(exc, direct_messages.DmNotFound):
        raise HTTPException(status_code=404, detail="Conversation not found.") from exc
    if isinstance(exc, direct_messages.DmValidation):
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    _guard(exc)
    raise exc


# --- request models --------------------------------------------------------

class SendMessageRequest(BaseModel):
    """Either `thread_id` (existing conversation) or `to_user_id` (start one)."""

    body: str = Field(..., min_length=1, max_length=2000)
    thread_id: Optional[str] = None
    to_user_id: Optional[str] = None


class OpenThreadRequest(BaseModel):
    to_user_id: str = Field(..., min_length=1)


class ReportRequest(BaseModel):
    reason: str = "other"
    note: Optional[str] = Field(default=None, max_length=500)


# --- routes ---------------------------------------------------------------

@router.get("/threads")
def list_threads(
    profile_id: str = Depends(require_profile_id),
    limit: int = Query(60, ge=1, le=100),
) -> Dict[str, Any]:
    """The inbox — one row per conversation with an unread count."""
    try:
        return direct_messages.list_threads(profile_id, limit=limit)
    except Exception as exc:  # noqa: BLE001
        _handle(exc)
        raise


@router.get("/unread")
def get_unread_total(profile_id: str = Depends(require_profile_id)) -> Dict[str, Any]:
    """Badge count. Best-effort — returns 0 rather than failing the app shell."""
    return {"unread_total": direct_messages.unread_total(profile_id)}


@router.post("/threads", status_code=status.HTTP_201_CREATED)
def open_thread(
    payload: OpenThreadRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    """Open (or fetch) the thread with a friend, without sending anything."""
    try:
        thread = direct_messages.get_or_create_thread(profile_id, payload.to_user_id)
        return direct_messages.list_messages(
            profile_id, str(thread["id"]), mark_read=True
        )
    except Exception as exc:  # noqa: BLE001
        _handle(exc)
        raise


@router.get("/threads/{thread_id}/messages")
def list_messages(
    thread_id: str,
    profile_id: str = Depends(require_profile_id),
    before: Optional[str] = Query(default=None),
    limit: int = Query(60, ge=1, le=100),
) -> Dict[str, Any]:
    try:
        return direct_messages.list_messages(
            profile_id, thread_id.strip(), before=before, limit=limit
        )
    except Exception as exc:  # noqa: BLE001
        _handle(exc)
        raise


@router.post("/messages", status_code=status.HTTP_201_CREATED)
def send_message(
    payload: SendMessageRequest,
    background_tasks: BackgroundTasks,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        result = direct_messages.send_message(
            profile_id,
            body=payload.body,
            thread_id=payload.thread_id,
            to_user_id=payload.to_user_id,
        )
    except Exception as exc:  # noqa: BLE001
        _handle(exc)
        raise

    # Push after the response is on the wire — a slow Expo call must not delay
    # the sender's own message appearing.
    background_tasks.add_task(
        friend_notifications.notify_direct_message,
        result["recipient_id"],
        from_user_id=profile_id,
        thread_id=result["thread_id"],
        preview=result["message"]["body"],
    )
    return result


@router.post("/threads/{thread_id}/read")
def mark_read(
    thread_id: str,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        return direct_messages.mark_thread_read(profile_id, thread_id.strip())
    except Exception as exc:  # noqa: BLE001
        _handle(exc)
        raise


@router.delete("/threads/{thread_id}")
def hide_thread(
    thread_id: str,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    """Clear the thread from your own inbox. The other side is unaffected."""
    try:
        return direct_messages.hide_thread(profile_id, thread_id.strip())
    except Exception as exc:  # noqa: BLE001
        _handle(exc)
        raise


@router.delete("/messages/{message_id}")
def delete_message(
    message_id: str,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        return direct_messages.delete_message(profile_id, message_id.strip())
    except Exception as exc:  # noqa: BLE001
        _handle(exc)
        raise


@router.post("/messages/{message_id}/report", status_code=status.HTTP_201_CREATED)
def report_message(
    message_id: str,
    payload: ReportRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        return direct_messages.report_message(
            profile_id, message_id.strip(), reason=payload.reason, note=payload.note
        )
    except Exception as exc:  # noqa: BLE001
        _handle(exc)
        raise
