"""Member-facing live coaching endpoints (FitFo profile JWT, entitlement-gated).

A member sees the scheduled/live/replay state of their coach's lives and can ask
questions. Gating happens in app.services.coaching_live via the entitlement helper.
"""

from __future__ import annotations

from typing import Any, Dict, List

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field

from app.routers.deps import require_profile_id
from app.services import coaching_live
from app.services.coaching_db import SupabaseNotConfiguredError
from app.services.coaching_live_mute import MutedError
from app.services.rate_limit import live_chat_limiter

router = APIRouter(prefix="/coaching/client", tags=["coaching-live"])

_LIVE_CHAT_LIMIT = 1
_LIVE_CHAT_WINDOW_SECONDS = 10.0


def _enforce_live_chat_rate_limit(profile_id: str) -> None:
    if not live_chat_limiter.check(
        f"live_chat:{profile_id}",
        limit=_LIVE_CHAT_LIMIT,
        window_seconds=_LIVE_CHAT_WINDOW_SECONDS,
    ):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Wait a few seconds before sending another message.",
        )


class AskQuestionRequest(BaseModel):
    body: str = Field(..., min_length=1, max_length=2000)


class LiveChatMessageRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=1000)
    message_type: str = Field(default="message", max_length=20)


def _provider_error(exc: Exception) -> HTTPException:
    detail = str(exc)
    status = 503 if detail in {"agora_not_configured", "agora_token_builder_missing"} else 400
    return HTTPException(status_code=status, detail=detail)


@router.get("/live-sessions")
def list_live_sessions(
    coach_id: str,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, List[Dict[str, Any]]]:
    try:
        return {"sessions": coaching_live.list_for_member(profile_id, coach_id)}
    except PermissionError:
        raise HTTPException(status_code=403, detail="no_entitlement")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to load lives: {exc}") from exc


@router.get("/coaches/{coach_id}/live/current")
def current_live_session(
    coach_id: str,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        return coaching_live.current_live_for_member(profile_id, coach_id)
    except PermissionError:
        raise HTTPException(status_code=403, detail="no_entitlement")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to load current live: {exc}") from exc


@router.post("/live-sessions/{session_id}/join")
def join_live_session(
    session_id: str,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        return coaching_live.join_session_as_member(profile_id, session_id)
    except PermissionError:
        raise HTTPException(status_code=403, detail="no_entitlement")
    except LookupError:
        raise HTTPException(status_code=404, detail="session_not_found")
    except ValueError:
        raise HTTPException(status_code=409, detail="session_not_live")
    except RuntimeError as exc:
        raise _provider_error(exc)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not join live: {exc}") from exc


@router.post("/live-sessions/{session_id}/leave")
def leave_live_session(
    session_id: str,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    """Stamp left_at when a member leaves the webinar/live."""
    try:
        return coaching_live.leave_session_as_member(profile_id, session_id)
    except PermissionError:
        raise HTTPException(status_code=403, detail="no_entitlement")
    except LookupError:
        raise HTTPException(status_code=404, detail="session_not_found")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not leave live: {exc}") from exc


@router.get("/public/live-sessions")
def list_public_live_sessions() -> Dict[str, List[Dict[str, Any]]]:
    """Public (free) lives currently on air — no entitlement required.

    Note: no auth dependency so the list can render for any logged-in member;
    joining/chatting still requires a FitFo profile JWT below.
    """
    try:
        return {"sessions": coaching_live.list_public_live_sessions()}
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to load public lives: {exc}") from exc


@router.post("/public/live-sessions/{session_id}/join")
def join_public_live_session(
    session_id: str,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        return coaching_live.join_public_session(profile_id, session_id)
    except PermissionError:
        raise HTTPException(status_code=403, detail="not_public")
    except LookupError:
        raise HTTPException(status_code=404, detail="session_not_found")
    except ValueError:
        raise HTTPException(status_code=409, detail="session_not_live")
    except RuntimeError as exc:
        raise _provider_error(exc)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not join live: {exc}") from exc


@router.post("/public/live-sessions/{session_id}/leave")
def leave_public_live_session(
    session_id: str,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        return coaching_live.leave_public_session(profile_id, session_id)
    except PermissionError:
        raise HTTPException(status_code=403, detail="not_public")
    except LookupError:
        raise HTTPException(status_code=404, detail="session_not_found")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not leave live: {exc}") from exc


@router.get("/public/live-sessions/{session_id}/chat")
def list_public_live_chat(
    session_id: str,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, List[Dict[str, Any]]]:
    try:
        return {"messages": coaching_live.list_public_chat_messages(session_id)}
    except PermissionError:
        raise HTTPException(status_code=403, detail="not_public")
    except LookupError:
        raise HTTPException(status_code=404, detail="session_not_found")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to load chat: {exc}") from exc


@router.post("/public/live-sessions/{session_id}/chat", status_code=201)
def send_public_live_chat(
    session_id: str,
    body: LiveChatMessageRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    _enforce_live_chat_rate_limit(profile_id)
    try:
        return coaching_live.send_public_chat_message(
            profile_id,
            session_id,
            body.message,
            message_type=body.message_type,
        )
    except MutedError:
        raise HTTPException(status_code=403, detail="muted")
    except PermissionError:
        raise HTTPException(status_code=403, detail="not_public")
    except LookupError:
        raise HTTPException(status_code=404, detail="session_not_found")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not send chat: {exc}") from exc


@router.post("/live-sessions/{session_id}/questions", status_code=201)
def ask_question(
    session_id: str,
    body: AskQuestionRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        return coaching_live.ask_question(profile_id, session_id, body.body)
    except PermissionError:
        raise HTTPException(status_code=403, detail="no_entitlement")
    except LookupError:
        raise HTTPException(status_code=404, detail="session_not_found")
    except ValueError:
        raise HTTPException(status_code=400, detail="empty_question")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not submit question: {exc}") from exc


@router.get("/live-sessions/{session_id}/questions")
def list_questions(
    session_id: str,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, List[Dict[str, Any]]]:
    try:
        return {"questions": coaching_live.list_questions(profile_id, session_id)}
    except PermissionError:
        raise HTTPException(status_code=403, detail="no_entitlement")
    except LookupError:
        raise HTTPException(status_code=404, detail="session_not_found")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to load questions: {exc}") from exc


@router.get("/live-sessions/{session_id}/chat")
def list_live_chat(
    session_id: str,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, List[Dict[str, Any]]]:
    try:
        return {"messages": coaching_live.list_chat_messages(profile_id, session_id)}
    except PermissionError:
        raise HTTPException(status_code=403, detail="no_entitlement")
    except LookupError:
        raise HTTPException(status_code=404, detail="session_not_found")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to load chat: {exc}") from exc


@router.post("/live-sessions/{session_id}/chat", status_code=201)
def send_live_chat(
    session_id: str,
    body: LiveChatMessageRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    _enforce_live_chat_rate_limit(profile_id)
    try:
        return coaching_live.send_chat_message(
            profile_id,
            session_id,
            body.message,
            message_type=body.message_type,
        )
    except MutedError:
        raise HTTPException(status_code=403, detail="muted")
    except PermissionError:
        raise HTTPException(status_code=403, detail="no_entitlement")
    except LookupError:
        raise HTTPException(status_code=404, detail="session_not_found")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not send chat: {exc}") from exc
