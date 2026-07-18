"""Program Agent V2 Step 13 — memory context tests."""

from __future__ import annotations

from datetime import datetime, timezone

from app.services.program_agent_v2_candidates import rank_exercises_for_role
from app.services.program_agent_v2_context import ProgramAgentV2Context
from app.services.program_agent_v2_memory_context import (
    ApprovedMemoryContext,
    EMPTY_APPROVED_MEMORY_CONTEXT,
    fingerprint_approved_memory_context,
    load_approved_memory_context,
    memory_candidate_signals,
)
from app.services.program_agent_v2_memory_contracts import (
    MemoryConfidence,
    MemoryItem,
    MemoryPolarity,
    MemoryProposalStatus,
    MemoryScope,
    MemorySubjectType,
    MemoryType,
)
from app.services.program_agent_v2_memory_repository import InMemoryProgramAgentV2MemoryRepository
from app.services.program_agent_v2_taxonomy import ProgramRoleId


def _approved_like_item() -> MemoryItem:
    now = datetime(2026, 7, 18, tzinfo=timezone.utc)
    return MemoryItem(
        memory_id="memory-12345678",
        client_id="client-12345678",
        memory_type=MemoryType.EXERCISE_LIKED,
        scope=MemoryScope.CLIENT,
        subject_type=MemorySubjectType.EXERCISE,
        subject_key="ex-barbell-bench-press",
        polarity=MemoryPolarity.POSITIVE,
        confidence=MemoryConfidence.MEDIUM,
        status=MemoryProposalStatus.APPROVED,
        canonical_value={"exercise_id": "ex-barbell-bench-press"},
        summary="liked bench",
        memory_version=2,
        is_current=True,
        approved_by="coach-12345678",
        approved_at=now,
        created_at=now,
        updated_at=now,
    )


def test_empty_context_fingerprint_stable() -> None:
    assert EMPTY_APPROVED_MEMORY_CONTEXT.context_fingerprint == fingerprint_approved_memory_context(
        EMPTY_APPROVED_MEMORY_CONTEXT
    )


def test_memory_candidate_signals_when_none() -> None:
    assert memory_candidate_signals("ex-barbell-bench-press", None) == ()


def test_memory_candidate_positive_signal() -> None:
    ctx = ApprovedMemoryContext(
        exercise_likes=("ex-barbell-bench-press",),
        context_fingerprint="0" * 64,
    )
    ctx = ctx.model_copy(update={"context_fingerprint": fingerprint_approved_memory_context(ctx)})
    signals = memory_candidate_signals("ex-barbell-bench-press", ctx)
    assert any("approved_memory_liked" in s for s in signals)


def test_feature_disabled_context_empty() -> None:
    repo = InMemoryProgramAgentV2MemoryRepository()
    ctx = load_approved_memory_context(
        client_id="client-12345678",
        coaching_relationship_id="relationship-12345678",
        as_of=datetime.now(timezone.utc),
        repository=repo,
        coach_id="coach-12345678",
    )
    assert ctx == EMPTY_APPROVED_MEMORY_CONTEXT or ctx.memory_ids == ()


def test_rank_exercises_identical_without_memory() -> None:
    from test_program_agent_v2_assembler import _decision_from_kind, _stack

    stack = _stack(days=3, session_minutes=60)
    context = stack[0]
    without = rank_exercises_for_role(context, ProgramRoleId.PRIMARY_HORIZONTAL_PRESS)
    with_mem = rank_exercises_for_role(
        context,
        ProgramRoleId.PRIMARY_HORIZONTAL_PRESS,
        memory_context=None,
    )
    assert without.candidates == with_mem.candidates
