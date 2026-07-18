"""Program Agent V2 Step 13 — memory rules tests."""

from __future__ import annotations

from datetime import datetime, timezone

import pytest

from app.services.program_agent_v2_lifecycle_contracts import (
    ProgramLifecycleRecord,
    ProgramLifecycleStatus,
    ProgramWeekArtifactRecord,
    ProgramWeekLifecycleStatus,
    ProgramWeekOrigin,
)
from app.services.program_agent_v2_memory_contracts import (
    MemoryEvidenceObservation,
    MemoryEvidenceType,
    MemoryType,
    ProgramAgentV2MemoryValidationError,
)
from app.services.program_agent_v2_memory_rules import detect_memory_conflicts, extract_memory_evidence, propose_memory_updates
from app.services.program_agent_v2_adaptation import fingerprint_compiled_weekly_results
from app.services.program_agent_v2_weekly_results_contracts import (
    CompiledWeeklyResults,
    WeeklyAdherenceSummary,
    WeeklyClientFeedbackSummary,
    WeeklyRecoverySummary,
    WeeklyResultsStatus,
)


def _obs(*, week: int, key: str, exercise_id: str, coach_confirmed: bool = False) -> MemoryEvidenceObservation:
    return MemoryEvidenceObservation(
        evidence_type=MemoryEvidenceType.EXPLICIT_EXERCISE_FEEDBACK,
        program_id="program-12345678",
        week_revision_id=f"weekrev-{week}-12345678",
        week_number=week,
        compiled_results_fingerprint="a" * 64,
        exercise_id=exercise_id,
        evidence_key=key,
        evidence_json={"exercise_id": exercise_id},
        occurred_at=datetime(2026, 7, week, tzinfo=timezone.utc),
        coach_confirmed=coach_confirmed,
    )


def test_two_likes_propose_exercise_liked() -> None:
    bundle = propose_memory_updates(
        client_id="client-12345678",
        through_week_number=2,
        source_week_revision_ids=("w1", "w2"),
        existing_memories=(),
        evidence=(
            _obs(week=1, key="liked:ex-barbell-bench-12345678:w1", exercise_id="ex-barbell-bench-12345678"),
            _obs(week=2, key="liked:ex-barbell-bench-12345678:w2", exercise_id="ex-barbell-bench-12345678"),
        ),
    )
    assert bundle.proposal_count >= 1


def test_one_like_no_proposal() -> None:
    bundle = propose_memory_updates(
        client_id="client-12345678",
        through_week_number=1,
        source_week_revision_ids=("w1",),
        existing_memories=(),
        evidence=(_obs(week=1, key="liked:ex-barbell-bench-12345678:w1", exercise_id="ex-barbell-bench-12345678"),),
    )
    assert bundle.proposal_count == 0


def test_one_like_coach_confirm_proposes() -> None:
    bundle = propose_memory_updates(
        client_id="client-12345678",
        through_week_number=1,
        source_week_revision_ids=("w1",),
        existing_memories=(),
        evidence=(_obs(week=1, key="liked:ex-barbell-bench-12345678:w1", exercise_id="ex-barbell-bench-12345678", coach_confirmed=True),),
    )
    assert bundle.proposal_count == 1


def test_completion_does_not_imply_like() -> None:
    bundle = propose_memory_updates(
        client_id="client-12345678",
        through_week_number=1,
        source_week_revision_ids=("w1",),
        existing_memories=(),
        evidence=(),
    )
    assert bundle.proposal_count == 0


def test_liked_disliked_conflict_detected() -> None:
    bundle = propose_memory_updates(
        client_id="client-12345678",
        through_week_number=2,
        source_week_revision_ids=("w1", "w2"),
        existing_memories=(),
        evidence=(
            _obs(week=1, key="liked:ex-barbell-bench-12345678:w1", exercise_id="ex-barbell-bench-12345678"),
            _obs(week=2, key="liked:ex-barbell-bench-12345678:w2", exercise_id="ex-barbell-bench-12345678"),
            _obs(week=1, key="disliked:ex-barbell-bench-12345678:w1", exercise_id="ex-barbell-bench-12345678"),
            _obs(week=2, key="disliked:ex-barbell-bench-12345678:w2", exercise_id="ex-barbell-bench-12345678"),
        ),
    )
    assert bundle.conflict_count >= 1
    conflicts = detect_memory_conflicts(bundle.proposals, ())
    assert conflicts


def test_proposal_fingerprint_deterministic() -> None:
    evidence = (
        _obs(week=1, key="liked:ex-barbell-bench-12345678:w1", exercise_id="ex-barbell-bench-12345678"),
        _obs(week=2, key="liked:ex-barbell-bench-12345678:w2", exercise_id="ex-barbell-bench-12345678"),
    )
    b1 = propose_memory_updates(
        client_id="client-12345678",
        through_week_number=2,
        source_week_revision_ids=("w1", "w2"),
        existing_memories=(),
        evidence=evidence,
    )
    b2 = propose_memory_updates(
        client_id="client-12345678",
        through_week_number=2,
        source_week_revision_ids=("w1", "w2"),
        existing_memories=(),
        evidence=evidence,
    )
    assert b1.bundle_fingerprint == b2.bundle_fingerprint


def _compiled(*, week: int, liked: tuple[str, ...] = ()) -> CompiledWeeklyResults:
    return CompiledWeeklyResults(
        status=WeeklyResultsStatus.READY_FOR_ADAPTATION,
        completed_week_number=week,
        source_review_status=None,
        source_split_id=None,
        source_program_name="Test",
        source_program_fingerprint="a" * 64,
        workout_results=(),
        adherence=WeeklyAdherenceSummary(
            planned_workout_count=3,
            completed_workout_count=3,
            partial_workout_count=0,
            skipped_workout_count=0,
            missing_workout_count=0,
            workout_completion_percent=100,
            planned_exercise_count=9,
            completed_exercise_count=9,
            exercise_completion_percent=100,
            prescribed_working_set_count=18,
            completed_working_set_count=18,
            working_set_completion_percent=100,
        ),
        recovery=WeeklyRecoverySummary(
            check_in_submitted=True,
            schedule_fit=5,
            requires_coach_review=False,
        ),
        client_feedback=WeeklyClientFeedbackSummary(
            liked_exercise_ids=liked,
            free_text_present=False,
            requires_coach_review=False,
        ),
        findings=(),
        blocker_count=0,
        review_finding_count=0,
        usable_completed_exercise_count=9,
        ready_for_adaptation=True,
        requires_coach_review=False,
    )


def _artifact(*, week: int) -> ProgramWeekArtifactRecord:
    return ProgramWeekArtifactRecord(
        week_revision_id=f"weekrev-{week}-12345678",
        program_id="program-12345678",
        week_number=week,
        revision_number=1,
        lifecycle_status=ProgramWeekLifecycleStatus.COMPLETED,
        origin=ProgramWeekOrigin.INITIAL_GENERATION if week == 1 else ProgramWeekOrigin.WEEKLY_ADAPTATION,
        artifact_schema_version="v1",
        artifact_json={},
        artifact_fingerprint="b" * 64,
        source_program_fingerprint="c" * 64,
        requires_coach_review=False,
        completed_at=datetime(2026, 7, week, 12, 0, tzinfo=timezone.utc),
    )


def _lifecycle() -> ProgramLifecycleRecord:
    now = datetime(2026, 7, 18, tzinfo=timezone.utc)
    from app.services.program_agent_v2_lifecycle_contracts import ProgramWeekRevisionSummary

    return ProgramLifecycleRecord(
        program_id="program-12345678",
        client_id="client-12345678",
        coach_id="coach-12345678",
        coaching_relationship_id="relationship-12345678",
        lifecycle_status=ProgramLifecycleStatus.ACTIVE,
        latest_staged_week_number=2,
        lock_version=1,
        weeks=(
            ProgramWeekRevisionSummary.model_validate(
                {
                    "week_revision_id": "weekrev-1-12345678",
                    "program_id": "program-12345678",
                    "week_number": 1,
                    "revision_number": 1,
                    "lifecycle_status": "completed",
                    "origin": "initial_generation",
                    "artifact_schema_version": "v1",
                    "artifact_fingerprint": "b" * 64,
                    "source_program_fingerprint": "c" * 64,
                    "requires_coach_review": False,
                    "created_by": "coach-12345678",
                    "created_at": now.isoformat(),
                    "updated_at": now.isoformat(),
                    "completed_at": datetime(2026, 7, 1, 12, 0, tzinfo=timezone.utc).isoformat(),
                }
            ),
            ProgramWeekRevisionSummary.model_validate(
                {
                    "week_revision_id": "weekrev-2-12345678",
                    "program_id": "program-12345678",
                    "week_number": 2,
                    "revision_number": 1,
                    "lifecycle_status": "completed",
                    "origin": "weekly_adaptation",
                    "artifact_schema_version": "v1",
                    "artifact_fingerprint": "b" * 64,
                    "source_program_fingerprint": "c" * 64,
                    "requires_coach_review": False,
                    "created_by": "coach-12345678",
                    "created_at": now.isoformat(),
                    "updated_at": now.isoformat(),
                    "completed_at": datetime(2026, 7, 8, 12, 0, tzinfo=timezone.utc).isoformat(),
                }
            ),
        ),
        created_at=now,
        updated_at=now,
    )


def test_extract_requires_completed_at() -> None:
    lifecycle = _lifecycle()
    compiled = _compiled(week=1)
    artifact = _artifact(week=1).model_copy(update={"completed_at": None})
    with pytest.raises(ProgramAgentV2MemoryValidationError):
        extract_memory_evidence(
            lifecycle=lifecycle,
            completed_weeks=(artifact,),
            compiled_results=(compiled,),
        )


def test_extract_uses_compiled_fingerprint() -> None:
    lifecycle = _lifecycle()
    compiled = _compiled(week=1, liked=("ex-barbell-bench-12345678",))
    artifact = _artifact(week=1).model_copy(
        update={"source_compiled_results_fingerprint": fingerprint_compiled_weekly_results(compiled)}
    )
    evidence = extract_memory_evidence(
        lifecycle=lifecycle,
        completed_weeks=(artifact,),
        compiled_results=(compiled,),
    )
    assert evidence
    assert all(e.compiled_results_fingerprint == fingerprint_compiled_weekly_results(compiled) for e in evidence)


def test_two_week_liked_proposal() -> None:
    ex = "ex-barbell-bench-12345678"
    evidence = (
        _obs(week=1, key=f"liked:{ex}:w1", exercise_id=ex),
        _obs(week=2, key=f"liked:{ex}:w2", exercise_id=ex),
    )
    bundle = propose_memory_updates(
        client_id="client-12345678",
        through_week_number=2,
        source_week_revision_ids=("weekrev-1-12345678", "weekrev-2-12345678"),
        existing_memories=(),
        evidence=evidence,
    )
    assert any(p.memory_type == MemoryType.EXERCISE_LIKED for p in bundle.proposals)
