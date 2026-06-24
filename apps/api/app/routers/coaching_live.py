"""Member-facing live coaching endpoints (FitFo profile JWT, entitlement-gated).

A member sees the scheduled/live/replay state of their coach's lives and can ask
questions. Gating happens in app.services.coaching_live via the entitlement helper.
"""

from __future__ import annotations

from typing import Any, Dict, List

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.routers.deps import require_profile_id
from app.services import coaching_live
from app.services.coaching_db import SupabaseNotConfiguredError

router = APIRouter(prefix="/coaching/client", tags=["coaching-live"])


class AskQuestionRequest(BaseModel):
    body: str = Field(..., min_length=1, max_length=2000)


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
