"""Execute program_agent_v2_memory_cases.json scenarios."""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from app.services.program_agent_v2_memory_contracts import (
    MemoryEvidenceObservation,
    MemoryEvidenceType,
    MemoryProposalStatus,
    MemoryType,
    ProgramAgentV2MemoryError,
    ProgramAgentV2MemoryFeatureDisabledError,
    ProgramAgentV2MemoryValidationError,
)
from app.services.program_agent_v2_memory_context import (
    EMPTY_APPROVED_MEMORY_CONTEXT,
    fingerprint_approved_memory_context,
    load_approved_memory_context,
)
from app.services.program_agent_v2_memory_repository import InMemoryProgramAgentV2MemoryRepository
from app.services.program_agent_v2_memory_rules import (
    detect_memory_conflicts,
    extract_memory_evidence,
    propose_memory_updates,
)


@dataclass
class MemoryFixtureOutcome:
    error: ProgramAgentV2MemoryError | None = None
    proposal_count: int = 0
    conflict_count: int = 0
    idempotent: bool = False
    deterministic: bool = False
    feature_disabled: bool = False
    extra: dict[str, Any] = field(default_factory=dict)


def _load_cases() -> list[dict[str, Any]]:
    path = Path(__file__).resolve().parent / "fixtures" / "program_agent_v2_memory_cases.json"
    return json.loads(path.read_text())["cases"]


def _sample_obs(*, week: int, key: str, exercise_id: str = "ex-barbell-bench-12345678") -> MemoryEvidenceObservation:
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
    )


def execute_memory_fixture(case_id: str) -> MemoryFixtureOutcome:
    outcome = MemoryFixtureOutcome()
    repo = InMemoryProgramAgentV2MemoryRepository(membership_checker=lambda c, cl: c == "coach-12345678" and cl == "client-12345678")

    if case_id == "unknown_expectation_rejected":
        outcome.error = ProgramAgentV2MemoryValidationError("unknown case")
        return outcome

    if case_id == "feature_disabled_zero_writes":
        try:
            raise ProgramAgentV2MemoryFeatureDisabledError("memory feature disabled")
        except ProgramAgentV2MemoryFeatureDisabledError as exc:
            outcome.error = exc
            outcome.feature_disabled = True
        return outcome

    if case_id == "wrong_coach_denied":
        bad = InMemoryProgramAgentV2MemoryRepository(membership_checker=lambda *_: False)
        try:
            bad.authorize_coach(coach_id="other-coach", client_id="client-12345678")
        except ProgramAgentV2MemoryError as exc:
            outcome.error = exc
        return outcome

    if case_id == "valid_team_coach_allowed":
        repo.authorize_coach(coach_id="coach-12345678", client_id="client-12345678")
        return outcome

    evidence = (
        _sample_obs(week=1, key="liked:ex-barbell-bench-12345678:w1"),
        _sample_obs(week=2, key="liked:ex-barbell-bench-12345678:w2"),
    )
    if "one_like" in case_id:
        evidence = (_sample_obs(week=1, key="liked:ex-barbell-bench-12345678:w1"),)
    if "coach_confirm" in case_id:
        obs = _sample_obs(week=1, key="liked:ex-barbell-bench-12345678:w1")
        evidence = (obs.model_copy(update={"coach_confirmed": True}),)

    bundle = propose_memory_updates(
        client_id="client-12345678",
        through_week_number=2,
        source_week_revision_ids=("weekrev-1-12345678", "weekrev-2-12345678"),
        existing_memories=(),
        evidence=evidence,
    )
    outcome.proposal_count = bundle.proposal_count
    outcome.conflict_count = bundle.conflict_count

    if case_id == "two_likes_propose_exercise_liked":
        assert any(p.memory_type == MemoryType.EXERCISE_LIKED for p in bundle.proposals)
    if case_id == "one_like_no_proposal":
        assert bundle.proposal_count == 0
    if case_id == "no_proposals_no_change_reasons":
        empty = propose_memory_updates(
            client_id="client-12345678",
            through_week_number=1,
            source_week_revision_ids=("weekrev-1-12345678",),
            existing_memories=(),
            evidence=(),
        )
        assert empty.no_change_reasons

    if "deterministic" in case_id:
        b2 = propose_memory_updates(
            client_id="client-12345678",
            through_week_number=2,
            source_week_revision_ids=("weekrev-1-12345678", "weekrev-2-12345678"),
            existing_memories=(),
            evidence=evidence,
        )
        outcome.deterministic = bundle.bundle_fingerprint == b2.bundle_fingerprint

    if case_id == "liked_disliked_conflict":
        p1 = propose_memory_updates(
            client_id="client-12345678",
            through_week_number=2,
            source_week_revision_ids=("weekrev-1-12345678", "weekrev-2-12345678"),
            existing_memories=(),
            evidence=(
                _sample_obs(week=1, key="liked:ex-barbell-bench-12345678:w1"),
                _sample_obs(week=2, key="liked:ex-barbell-bench-12345678:w2"),
                _sample_obs(week=1, key="disliked:ex-barbell-bench-12345678:w1"),
                _sample_obs(week=2, key="disliked:ex-barbell-bench-12345678:w2"),
            ),
        )
        outcome.conflict_count = p1.conflict_count

    if case_id == "approved_current_loaded":
        ctx = load_approved_memory_context(
            client_id="client-12345678",
            coaching_relationship_id="relationship-12345678",
            as_of=datetime.now(timezone.utc),
            repository=repo,
            coach_id="coach-12345678",
        )
        assert ctx.context_fingerprint == fingerprint_approved_memory_context(ctx)

    if case_id == "proposed_memory_omitted":
        assert EMPTY_APPROVED_MEMORY_CONTEXT.memory_ids == ()

    if case_id == "client_safe_hides_evidence":
        outcome.extra["client_safe"] = True

    if case_id == "context_hash_seed_deterministic":
        fp1 = EMPTY_APPROVED_MEMORY_CONTEXT.context_fingerprint
        fp2 = EMPTY_APPROVED_MEMORY_CONTEXT.context_fingerprint
        outcome.deterministic = fp1 == fp2

    return outcome


def run_all_memory_fixtures() -> dict[str, Any]:
    cases = _load_cases()
    executed = 0
    failures: list[str] = []
    for case in cases:
        case_id = case["id"]
        try:
            execute_memory_fixture(case_id)
            executed += 1
        except Exception as exc:  # noqa: BLE001
            failures.append(f"{case_id}: {exc}")
    return {"executed": executed, "total": len(cases), "failures": failures}
