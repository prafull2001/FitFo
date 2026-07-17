from __future__ import annotations

"""
Chat endpoint over the creator corpus.

Retrieval-augmented generation:
  user msg → embed → pgvector search → top-K approved chunks → LLM → answer

Answers are grounded on chunks. The assistant may cite context with inline **[N]**
markers; the HTTP `citations` array mirrors retrieved chunks (`index` ↔ `[N]`).
Clients link `source_url` / `snippet` from that array.

Same env-var gate as /admin/corpus/* (CORPUS_ADMIN_ENABLED=1) so chat is
opt-in for now. Flip to a profile-allowlist `Depends` when you want to ship
chat to real users.
"""

import asyncio
import logging
import os
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.routers.deps import require_profile_id
from app.services import ai_coach_selection, corpus_chat, fitfo_pro_access, recovery_map, supabase_db


_log = logging.getLogger(__name__)

# Recovery map only needs recent history; unbounded select("*") can stall /chat.
_CHAT_RECOVERY_WORKOUT_LIMIT = 60
# Embed + retrieve + LLM should finish well under this; fail instead of hanging the app.
_CHAT_ANSWER_TIMEOUT_SEC = 55.0

router = APIRouter(prefix="/chat", tags=["chat"])


def _chat_enabled() -> None:
    if (os.environ.get("CORPUS_ADMIN_ENABLED") or "").strip() != "1":
        raise HTTPException(
            status_code=503,
            detail="Chat is disabled. Set CORPUS_ADMIN_ENABLED=1 to enable.",
        )


class ChatTurnSchema(BaseModel):
    role: str = Field(..., pattern="^(user|assistant)$")
    content: str = Field(..., min_length=1, max_length=8000)


class WorkoutLoggedSetContextSchema(BaseModel):
    set_number: int = Field(..., ge=1, le=99)
    weight: Optional[str] = Field(default=None, max_length=32)
    weight_unit: Optional[str] = Field(default=None, pattern="^(lb|kg)$")
    reps: Optional[str] = Field(default=None, max_length=16)
    duration_sec: Optional[int] = Field(default=None, ge=0, le=10_000)
    rir: Optional[str] = Field(default=None, max_length=16)
    notes: Optional[str] = Field(default=None, max_length=200)
    completed: bool = False
    skipped: bool = False


class WorkoutRecentCompletedSetContextSchema(BaseModel):
    exercise_name: str = Field(..., min_length=1, max_length=200)
    set_number: int = Field(..., ge=1, le=99)
    summary: str = Field(..., min_length=1, max_length=240)


class WorkoutExerciseContextSchema(BaseModel):
    name: str = Field(..., min_length=1, max_length=200)
    sets: Optional[int] = Field(default=None, ge=0, le=99)
    reps: Optional[int] = Field(default=None, ge=0, le=999)
    duration_sec: Optional[int] = Field(default=None, ge=0, le=10_000)
    rest_sec: Optional[int] = Field(default=None, ge=0, le=3_600)
    notes: Optional[str] = Field(default=None, max_length=600)
    sets_completed: Optional[int] = Field(default=None, ge=0, le=99)
    logged_sets: Optional[list[WorkoutLoggedSetContextSchema]] = Field(
        default=None,
        max_length=30,
    )


class WorkoutContextSchema(BaseModel):
    title: Optional[str] = Field(default=None, max_length=200)
    description: Optional[str] = Field(default=None, max_length=600)
    workout_type: Optional[str] = Field(default=None, max_length=40)
    muscle_groups: Optional[list[str]] = None
    equipment: Optional[list[str]] = None
    exercises: Optional[list[WorkoutExerciseContextSchema]] = Field(
        default=None,
        max_length=40,
    )
    elapsed_sec: Optional[int] = Field(default=None, ge=0, le=864_000)
    timer_paused: Optional[bool] = None
    session_started_at_ms: Optional[int] = Field(default=None, ge=0)
    completed_set_count: Optional[int] = Field(default=None, ge=0, le=9999)
    total_set_count: Optional[int] = Field(default=None, ge=0, le=9999)
    current_exercise_index: Optional[int] = Field(default=None, ge=1, le=999)
    current_exercise_name: Optional[str] = Field(default=None, max_length=200)
    current_set_number: Optional[int] = Field(default=None, ge=1, le=999)
    current_set_target_summary: Optional[str] = Field(default=None, max_length=200)
    current_set_logged_summary: Optional[str] = Field(default=None, max_length=240)
    last_completed_set_summary: Optional[str] = Field(default=None, max_length=320)
    recent_completed_sets: Optional[list[WorkoutRecentCompletedSetContextSchema]] = Field(
        default=None,
        max_length=2,
    )
    last_2_completed_sets_summary: Optional[str] = Field(default=None, max_length=640)
    has_pending_set_on_focus_exercise: Optional[bool] = None
    workout_complete: Optional[bool] = None
    suggested_next_set_summary: Optional[str] = Field(default=None, max_length=120)
    source_workout_id: Optional[str] = Field(default=None, max_length=80)
    source_job_id: Optional[str] = Field(default=None, max_length=80)


class ChatRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=4000)
    history: list[ChatTurnSchema] = Field(default_factory=list)
    creator_id: Optional[str] = None
    muscle_groups: Optional[list[str]] = None
    goals: Optional[list[str]] = None
    workout: Optional[WorkoutContextSchema] = None
    top_k: int = Field(5, ge=1, le=20)


class ChatCitationSchema(BaseModel):
    index: int
    chunk_id: str
    source_url: str
    snippet: str


class RetrievedChunkSchema(BaseModel):
    chunk_id: str
    source_id: str
    source_url: str
    chunk_text: str
    chunk_type: Optional[str]
    exercise: list[str]
    muscle_group: list[str]
    equipment: list[str]
    goal: list[str]
    similarity: float


class ChatResponse(BaseModel):
    answer: str
    citations: list[ChatCitationSchema]
    retrieval: list[RetrievedChunkSchema]
    model: str


class AiCoachOptionSchema(BaseModel):
    coach_id: str
    creator_id: str
    coach_name: str
    handle: str
    display_name: Optional[str] = None
    avatar_url: Optional[str] = None
    tagline: Optional[str] = None
    approved_chunks: int = 0


class AiCoachOptionsResponse(BaseModel):
    items: list[AiCoachOptionSchema]
    lock_days: int = ai_coach_selection.LOCK_DAYS


class AiCoachSelectionSchema(BaseModel):
    profile_id: str
    coach_id: str
    creator_id: str
    coach_name: Optional[str] = None
    handle: Optional[str] = None
    avatar_url: Optional[str] = None
    tagline: Optional[str] = None
    selected_at: Optional[str] = None
    locked_until: Optional[str] = None
    can_switch: bool = False


class SetAiCoachSelectionRequest(BaseModel):
    creator_id: str = Field(..., min_length=1, max_length=80)


def _require_fitfo_pro(profile: dict) -> None:
    if not fitfo_pro_access.profile_has_fitfo_pro_access(profile):
        raise HTTPException(
            status_code=403,
            detail="FitFo Pro is required for AI coach access.",
        )


def _selection_http_error(exc: ai_coach_selection.AiCoachSelectionError) -> HTTPException:
    message = str(exc)
    status = 409 if "locked" in message.lower() or "switch" in message.lower() else 400
    return HTTPException(status_code=status, detail=message)


@router.get(
    "/ai-coach/options",
    response_model=AiCoachOptionsResponse,
    dependencies=[Depends(_chat_enabled)],
)
async def list_ai_coach_options(
    profile_id: str = Depends(require_profile_id),
) -> AiCoachOptionsResponse:
    profile = supabase_db.get_profile_by_id(profile_id)
    if profile is None:
        raise HTTPException(status_code=401, detail="Account not found.")
    _require_fitfo_pro(profile)
    items = [
        AiCoachOptionSchema(
            coach_id=row["coach_id"],
            creator_id=row["creator_id"],
            coach_name=row["coach_name"],
            handle=row["handle"],
            display_name=row.get("display_name"),
            avatar_url=row.get("avatar_url"),
            tagline=row.get("tagline"),
            approved_chunks=int(row.get("approved_chunks") or 0),
        )
        for row in ai_coach_selection.list_eligible_coaches()
    ]
    return AiCoachOptionsResponse(items=items)


@router.get(
    "/ai-coach/selection",
    response_model=Optional[AiCoachSelectionSchema],
    dependencies=[Depends(_chat_enabled)],
)
async def get_ai_coach_selection(
    profile_id: str = Depends(require_profile_id),
) -> Optional[AiCoachSelectionSchema]:
    profile = supabase_db.get_profile_by_id(profile_id)
    if profile is None:
        raise HTTPException(status_code=401, detail="Account not found.")
    _require_fitfo_pro(profile)
    row = ai_coach_selection.get_selection(profile_id)
    if row is None:
        return None
    return AiCoachSelectionSchema(
        profile_id=str(row.get("profile_id") or profile_id),
        coach_id=str(row.get("coach_id") or ""),
        creator_id=str(row.get("creator_id") or ""),
        coach_name=row.get("coach_name"),
        handle=row.get("handle"),
        avatar_url=row.get("avatar_url"),
        tagline=row.get("tagline"),
        selected_at=row.get("selected_at"),
        locked_until=row.get("locked_until"),
        can_switch=bool(row.get("can_switch")),
    )


@router.post(
    "/ai-coach/selection",
    response_model=AiCoachSelectionSchema,
    dependencies=[Depends(_chat_enabled)],
)
async def set_ai_coach_selection(
    body: SetAiCoachSelectionRequest,
    profile_id: str = Depends(require_profile_id),
) -> AiCoachSelectionSchema:
    profile = supabase_db.get_profile_by_id(profile_id)
    if profile is None:
        raise HTTPException(status_code=401, detail="Account not found.")
    _require_fitfo_pro(profile)
    try:
        row = ai_coach_selection.set_selection(profile_id, creator_id=body.creator_id)
    except ai_coach_selection.AiCoachSelectionError as exc:
        raise _selection_http_error(exc) from exc
    return AiCoachSelectionSchema(
        profile_id=str(row.get("profile_id") or profile_id),
        coach_id=str(row.get("coach_id") or ""),
        creator_id=str(row.get("creator_id") or ""),
        coach_name=row.get("coach_name"),
        handle=row.get("handle"),
        avatar_url=row.get("avatar_url"),
        tagline=row.get("tagline"),
        selected_at=row.get("selected_at"),
        locked_until=row.get("locked_until"),
        can_switch=bool(row.get("can_switch")),
    )


def _coerce_workout(schema: Optional[WorkoutContextSchema]) -> Optional[corpus_chat.WorkoutContext]:
    if schema is None:
        return None
    exercises: Optional[list[corpus_chat.WorkoutExerciseContext]] = None
    if schema.exercises is not None:
        exercises = [
            corpus_chat.WorkoutExerciseContext(
                name=ex.name,
                sets=ex.sets,
                reps=ex.reps,
                duration_sec=ex.duration_sec,
                rest_sec=ex.rest_sec,
                notes=ex.notes,
                sets_completed=ex.sets_completed,
                logged_sets=[
                    corpus_chat.WorkoutLoggedSetContext(
                        set_number=logged.set_number,
                        weight=logged.weight,
                        weight_unit=logged.weight_unit,
                        reps=logged.reps,
                        duration_sec=logged.duration_sec,
                        rir=logged.rir,
                        notes=logged.notes,
                        completed=logged.completed,
                        skipped=logged.skipped,
                    )
                    for logged in (ex.logged_sets or [])
                ]
                or None,
            )
            for ex in schema.exercises
        ]
    return corpus_chat.WorkoutContext(
        title=schema.title,
        description=schema.description,
        workout_type=schema.workout_type,
        muscle_groups=schema.muscle_groups,
        equipment=schema.equipment,
        exercises=exercises,
        elapsed_sec=schema.elapsed_sec,
        timer_paused=schema.timer_paused,
        session_started_at_ms=schema.session_started_at_ms,
        completed_set_count=schema.completed_set_count,
        total_set_count=schema.total_set_count,
        current_exercise_index=schema.current_exercise_index,
        current_exercise_name=schema.current_exercise_name,
        current_set_number=schema.current_set_number,
        current_set_target_summary=schema.current_set_target_summary,
        current_set_logged_summary=schema.current_set_logged_summary,
        last_completed_set_summary=schema.last_completed_set_summary,
        recent_completed_sets=[
            corpus_chat.WorkoutRecentCompletedSetContext(
                exercise_name=entry.exercise_name,
                set_number=entry.set_number,
                summary=entry.summary,
            )
            for entry in (schema.recent_completed_sets or [])
        ]
        or None,
        last_2_completed_sets_summary=schema.last_2_completed_sets_summary,
        has_pending_set_on_focus_exercise=schema.has_pending_set_on_focus_exercise,
        workout_complete=schema.workout_complete,
        suggested_next_set_summary=schema.suggested_next_set_summary,
        source_workout_id=schema.source_workout_id,
        source_job_id=schema.source_job_id,
    )


@router.post("", response_model=ChatResponse, dependencies=[Depends(_chat_enabled)])
async def chat(
    body: ChatRequest,
    profile_id: str = Depends(require_profile_id),
) -> ChatResponse:
    profile = supabase_db.get_profile_by_id(profile_id)
    if profile is None:
        raise HTTPException(status_code=401, detail="Account not found.")
    _require_fitfo_pro(profile)

    try:
        creator_id, selection = ai_coach_selection.resolve_creator_for_chat(
            profile_id,
            requested_creator_id=body.creator_id,
        )
    except ai_coach_selection.AiCoachSelectionError as exc:
        raise _selection_http_error(exc) from exc

    # No selection → regular FitFo AI coach (unscoped corpus).
    coach_name = str(selection.get("coach_name") or "").strip() or "Coach"
    if not creator_id:
        coach_name = "Coach"

    history = [
        corpus_chat.ChatTurn(role=turn.role, content=turn.content)
        for turn in body.history
        if (turn.content or "").strip()
    ]
    try:
        completed_workouts = await asyncio.to_thread(
            supabase_db.list_completed_workouts,
            profile_id,
            limit=_CHAT_RECOVERY_WORKOUT_LIMIT,
        )
        recovery_context = recovery_map.build_prompt_context(completed_workouts)
    except Exception as exc:  # noqa: BLE001
        _log.warning(
            "[chat] recovery context unavailable for profile_id=%s: %s",
            profile_id,
            exc,
        )
        recovery_context = recovery_map.unavailable_context(
            "Recovery Map data could not be loaded right now.",
        )

    try:
        result = await asyncio.wait_for(
            corpus_chat.answer(
                body.message,
                history=history,
                creator_id=creator_id,
                coach_name=coach_name,
                muscle_groups=body.muscle_groups,
                goals=body.goals,
                workout=_coerce_workout(body.workout),
                recovery_context=recovery_context,
                top_k=body.top_k,
            ),
            timeout=_CHAT_ANSWER_TIMEOUT_SEC,
        )
    except asyncio.TimeoutError as exc:
        _log.warning("[chat] timed out after %.0fs profile_id=%s", _CHAT_ANSWER_TIMEOUT_SEC, profile_id)
        raise HTTPException(
            status_code=504,
            detail="Coach is taking too long. Try again in a moment.",
        ) from exc
    except corpus_chat.ChatError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        _log.exception("[chat] failure")
        raise HTTPException(status_code=500, detail=f"chat failed: {exc}") from exc

    return ChatResponse(
        answer=result.answer,
        citations=[
            ChatCitationSchema(
                index=cite.index,
                chunk_id=cite.chunk_id,
                source_url=cite.source_url,
                snippet=cite.snippet,
            )
            for cite in result.citations
        ],
        retrieval=[
            RetrievedChunkSchema(
                chunk_id=chunk.chunk_id,
                source_id=chunk.source_id,
                source_url=chunk.source_url,
                chunk_text=chunk.chunk_text,
                chunk_type=chunk.chunk_type,
                exercise=chunk.exercise,
                muscle_group=chunk.muscle_group,
                equipment=chunk.equipment,
                goal=chunk.goal,
                similarity=chunk.similarity,
            )
            for chunk in result.retrieval
        ],
        model=result.model,
    )
