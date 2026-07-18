"""Program Agent V2 Step 13 — memory service tests."""

from __future__ import annotations

from datetime import datetime, timezone

import pytest

from app.services.program_agent_v2_memory import (
    approve_memory,
    expire_memory,
    reject_memory,
    record_coach_instruction,
)
from app.services.program_agent_v2_memory_contracts import (
    ApproveMemoryCommand,
    ExpireMemoryCommand,
    MemoryConfidence,
    MemoryEvidenceReference,
    MemoryEvidenceType,
    MemoryOperation,
    MemoryPolarity,
    MemoryProposal,
    MemoryProposalBundle,
    MemoryProposalStatus,
    MemoryScope,
    MemorySubjectType,
    MemoryType,
    ProgramAgentV2MemoryConflictError,
    ProgramAgentV2MemoryFeatureDisabledError,
    ProgramAgentV2MemoryValidationError,
    RecordMemoryCoachInstructionCommand,
    RejectMemoryCommand,
)
from app.services.program_agent_v2_memory_repository import InMemoryProgramAgentV2MemoryRepository
from app.services.program_agent_v2_memory_rules import extract_memory_evidence, propose_memory_updates
from app.services.program_agent_v2_adaptation import fingerprint_compiled_weekly_results
from app.services.program_agent_v2_weekly_results import compile_program_week_results


def _insert_proposed(repo: InMemoryProgramAgentV2MemoryRepository) -> str:
    now = datetime(2026, 7, 18, tzinfo=timezone.utc)
    ref = MemoryEvidenceReference(
        evidence_type=MemoryEvidenceType.EXPLICIT_EXERCISE_FEEDBACK,
        program_id="program-12345678",
        week_revision_id="weekrev-12345678",
        compiled_results_fingerprint="a" * 64,
        workout_id=None,
        slot_id=None,
        exercise_id="ex-barbell-bench-press",
        evidence_key="liked:ex-barbell-bench-press:w1",
        evidence_fingerprint="b" * 64,
        occurred_at=now,
    )
    proposal = MemoryProposal(
        proposal_id="proposal-12345678",
        client_id="client-12345678",
        memory_type=MemoryType.EXERCISE_LIKED,
        scope=MemoryScope.CLIENT,
        subject_type=MemorySubjectType.EXERCISE,
        subject_key="ex-barbell-bench-press",
        polarity=MemoryPolarity.POSITIVE,
        confidence=MemoryConfidence.MEDIUM,
        canonical_value={"exercise_id": "ex-barbell-bench-press"},
        summary="liked bench",
        evidence=(ref,),
        proposal_fingerprint="c" * 64,
        proposed_at=now,
    )
    bundle = MemoryProposalBundle(
        client_id="client-12345678",
        through_week_number=1,
        source_week_revision_ids=("weekrev-12345678",),
        proposals=(proposal,),
        conflicts=(),
        proposal_count=1,
        conflict_count=0,
        requires_coach_review=True,
        bundle_fingerprint="d" * 64,
    )
    with repo.transaction():
        repo.insert_proposal_bundle(
            bundle=bundle,
            actor_id="coach-12345678",
            coach_id="coach-12345678",
            coaching_relationship_id="relationship-12345678",
        )
    return next(iter(repo._items))


def test_feature_disabled_raises() -> None:
    repo = InMemoryProgramAgentV2MemoryRepository()
    with pytest.raises(ProgramAgentV2MemoryFeatureDisabledError):
        approve_memory(
            ApproveMemoryCommand(
                memory_id="memory-12345678",
                expected_memory_version=1,
                idempotency_key="k1",
                actor_id="coach-12345678",
            ),
            repository=repo,
            memory_enabled=False,
            coach_id="coach-12345678",
        )


def test_approve_preference_memory() -> None:
    repo = InMemoryProgramAgentV2MemoryRepository(
        membership_checker=lambda coach, client: coach == "coach-12345678"
    )
    mid = _insert_proposed(repo)
    item = approve_memory(
        ApproveMemoryCommand(
            memory_id=mid,
            expected_memory_version=1,
            idempotency_key="approve-1",
            actor_id="coach-12345678",
        ),
        repository=repo,
        memory_enabled=True,
        coach_id="coach-12345678",
    )
    assert item.status == MemoryProposalStatus.APPROVED


def test_safety_approval_without_note_rejected() -> None:
    repo = InMemoryProgramAgentV2MemoryRepository(
        membership_checker=lambda coach, client: coach == "coach-12345678"
    )
    now = datetime(2026, 7, 18, tzinfo=timezone.utc)
    ref = MemoryEvidenceReference(
        evidence_type=MemoryEvidenceType.STRUCTURED_PAIN_REPORT,
        program_id="program-12345678",
        week_revision_id="weekrev-12345678",
        compiled_results_fingerprint="a" * 64,
        workout_id="w1",
        slot_id="s1",
        exercise_id="ex-barbell-bench-press",
        evidence_key="pain:ex:trigger:w1",
        evidence_fingerprint="b" * 64,
        occurred_at=now,
    )
    proposal = MemoryProposal(
        proposal_id="proposal-pain-12345678",
        client_id="client-12345678",
        memory_type=MemoryType.EXERCISE_PAIN_TRIGGER,
        scope=MemoryScope.CLIENT,
        subject_type=MemorySubjectType.EXERCISE,
        subject_key="ex-barbell-bench-12345678:overhead",
        polarity=MemoryPolarity.CAUTION,
        confidence=MemoryConfidence.MEDIUM,
        canonical_value={"exercise_id": "ex-barbell-bench-press", "pain_trigger": "overhead"},
        summary="pain trigger",
        evidence=(ref,),
        proposal_fingerprint="c" * 64,
        proposed_at=now,
    )
    bundle = MemoryProposalBundle(
        client_id="client-12345678",
        through_week_number=1,
        source_week_revision_ids=("weekrev-12345678",),
        proposals=(proposal,),
        conflicts=(),
        proposal_count=1,
        conflict_count=0,
        requires_coach_review=True,
        bundle_fingerprint="d" * 64,
    )
    with repo.transaction():
        repo.insert_proposal_bundle(
            bundle=bundle,
            actor_id="coach-12345678",
            coach_id="coach-12345678",
            coaching_relationship_id="relationship-12345678",
        )
    mid = [k for k, v in repo._items.items() if v.memory_type == MemoryType.EXERCISE_PAIN_TRIGGER.value][0]
    with pytest.raises(ProgramAgentV2MemoryValidationError):
        approve_memory(
            ApproveMemoryCommand(
                memory_id=mid,
                expected_memory_version=1,
                idempotency_key="approve-pain",
                actor_id="coach-12345678",
            ),
            repository=repo,
            memory_enabled=True,
            coach_id="coach-12345678",
        )


def test_reject_proposal() -> None:
    repo = InMemoryProgramAgentV2MemoryRepository(
        membership_checker=lambda coach, client: coach == "coach-12345678"
    )
    mid = _insert_proposed(repo)
    item = reject_memory(
        RejectMemoryCommand(
            memory_id=mid,
            expected_memory_version=1,
            reason="not persistent enough",
            idempotency_key="reject-1",
            actor_id="coach-12345678",
        ),
        repository=repo,
        memory_enabled=True,
        coach_id="coach-12345678",
    )
    assert item.status == MemoryProposalStatus.REJECTED


def test_no_model_calls_in_service() -> None:
    import app.services.program_agent_v2_memory as memory_service

    assert "openai" not in memory_service.__dict__
    assert callable(compile_program_week_results)


def test_expire_memory() -> None:
    repo = InMemoryProgramAgentV2MemoryRepository(
        membership_checker=lambda coach, client: coach == "coach-12345678"
    )
    mid = _insert_proposed(repo)
    approve_memory(
        ApproveMemoryCommand(
            memory_id=mid,
            expected_memory_version=1,
            idempotency_key="approve-expire",
            actor_id="coach-12345678",
        ),
        repository=repo,
        memory_enabled=True,
        coach_id="coach-12345678",
    )
    item = expire_memory(
        ExpireMemoryCommand(
            memory_id=mid,
            expected_memory_version=2,
            idempotency_key="expire-1",
            actor_id="coach-12345678",
        ),
        repository=repo,
        memory_enabled=True,
        coach_id="coach-12345678",
    )
    assert item.status == MemoryProposalStatus.EXPIRED


def test_approve_conflict_proposal_blocked() -> None:
    from app.services.program_agent_v2_memory_contracts import MemoryConflictKind

    repo = InMemoryProgramAgentV2MemoryRepository(
        membership_checker=lambda coach, client: coach == "coach-12345678"
    )
    mid = _insert_proposed(repo)
    base = repo._proposal_by_memory[mid]
    repo._proposal_by_memory[mid] = base.model_copy(
        update={"needs_review": True, "conflict_kinds": (MemoryConflictKind.LIKED_DISLIKED,)}
    )
    with pytest.raises(ProgramAgentV2MemoryConflictError):
        approve_memory(
            ApproveMemoryCommand(
                memory_id=mid,
                expected_memory_version=1,
                idempotency_key="approve-conflict",
                actor_id="coach-12345678",
            ),
            repository=repo,
            memory_enabled=True,
            coach_id="coach-12345678",
        )


def test_record_coach_instruction() -> None:
    repo = InMemoryProgramAgentV2MemoryRepository(
        membership_checker=lambda coach, client: coach == "coach-12345678"
    )
    obs = record_coach_instruction(
        RecordMemoryCoachInstructionCommand(
            client_id="client-12345678",
            coaching_relationship_id="relationship-12345678",
            coaching_style="prefers_minimal_changes",
            instruction_text="Keep week-to-week changes small.",
            idempotency_key="coach-inst-1",
            actor_id="coach-12345678",
        ),
        repository=repo,
        memory_enabled=True,
        coach_id="coach-12345678",
    )
    assert obs.coach_confirmed is True
    assert obs.evidence_type == MemoryEvidenceType.COACH_EXPLICIT_INSTRUCTION
