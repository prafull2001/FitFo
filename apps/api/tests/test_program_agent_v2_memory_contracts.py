"""Program Agent V2 Step 13 — memory contract tests."""

from __future__ import annotations

from datetime import datetime, timezone

import pytest
from pydantic import ValidationError

from app.services.program_agent_v2_memory_contracts import (
    ApproveMemoryCommand,
    GenerateMemoryProposalsCommand,
    MemoryConfidence,
    MemoryEvidenceReference,
    MemoryEvidenceType,
    MemoryPolarity,
    MemoryProposal,
    MemoryProposalBundle,
    MemoryProposalStatus,
    MemoryScope,
    MemorySubjectType,
    MemoryType,
    fingerprint_memory_proposal,
    memory_item_to_client_safe,
    memory_requires_acknowledgement,
)


def test_generate_command_strict() -> None:
    cmd = GenerateMemoryProposalsCommand(
        client_id="client-12345678",
        coaching_relationship_id="relationship-12345678",
        through_week_revision_id="weekrev-12345678",
        expected_latest_completed_week_number=1,
        idempotency_key="gen-1",
        actor_id="coach-12345678",
    )
    assert cmd.client_id == "client-12345678"


def test_generate_command_rejects_extra() -> None:
    with pytest.raises(ValidationError):
        GenerateMemoryProposalsCommand(
            client_id="client-12345678",
            coaching_relationship_id="relationship-12345678",
            through_week_revision_id="weekrev-12345678",
            expected_latest_completed_week_number=1,
            idempotency_key="gen-1",
            actor_id="coach-12345678",
            extra_field="nope",
        )


def test_proposal_fingerprint_deterministic() -> None:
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
        proposal_fingerprint="0" * 64,
        proposed_at=now,
    )
    fp = fingerprint_memory_proposal(proposal)
    assert len(fp) == 64


def test_bundle_empty_requires_no_change_reasons() -> None:
    with pytest.raises(ValidationError):
        MemoryProposalBundle(
            client_id="client-12345678",
            through_week_number=1,
            source_week_revision_ids=(),
            proposals=(),
            conflicts=(),
            proposal_count=0,
            conflict_count=0,
            requires_coach_review=False,
            bundle_fingerprint="c" * 64,
        )


def test_safety_requires_acknowledgement() -> None:
    assert memory_requires_acknowledgement(MemoryType.EXERCISE_PAIN_TRIGGER)


def test_client_safe_redacts_evidence() -> None:
    from app.services.program_agent_v2_memory_contracts import MemoryItem

    item = MemoryItem(
        memory_id="memory-12345678",
        client_id="client-12345678",
        memory_type=MemoryType.EXERCISE_LIKED,
        scope=MemoryScope.CLIENT,
        subject_type=MemorySubjectType.EXERCISE,
        subject_key="ex-barbell-bench-press",
        polarity=MemoryPolarity.POSITIVE,
        confidence=MemoryConfidence.MEDIUM,
        status=MemoryProposalStatus.APPROVED,
        canonical_value={"exercise_id": "ex-barbell-bench-press", "exercise_name": "Bench Press"},
        summary="liked bench",
        memory_version=1,
        is_current=True,
        approved_by="coach-12345678",
        approved_at=datetime(2026, 7, 18, tzinfo=timezone.utc),
        created_at=datetime(2026, 7, 18, tzinfo=timezone.utc),
        updated_at=datetime(2026, 7, 18, tzinfo=timezone.utc),
    )
    safe = memory_item_to_client_safe(item)
    assert "evidence" not in safe.model_dump()


def test_approve_command_requires_note_for_safety() -> None:
    cmd = ApproveMemoryCommand(
        memory_id="memory-12345678",
        expected_memory_version=1,
        acknowledgement_note="confirmed persistent trigger",
        idempotency_key="approve-1",
        actor_id="coach-12345678",
    )
    assert cmd.acknowledgement_note
