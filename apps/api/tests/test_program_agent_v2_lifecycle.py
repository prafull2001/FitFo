"""Program Agent V2 Step 12 — lifecycle service tests."""

from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path
from typing import Any

from app.services.program_agent_v2_lifecycle import (
    activate_program_week,
    approve_program_week,
    complete_program_week,
    create_program_from_reviewed_week,
    reject_program_week,
)
from app.services.program_agent_v2_lifecycle_contracts import (
    ActivateWeekCommand,
    ApproveWeekCommand,
    CompleteWeekCommand,
    CreateInitialProgramCommand,
    ProgramAgentV2LifecycleConcurrencyError,
    ProgramAgentV2LifecycleFeatureDisabledError,
    ProgramAgentV2LifecycleIdempotencyConflictError,
    ProgramAgentV2LifecycleStateTransitionError,
    ProgramAgentV2LifecycleValidationError,
    ProgramWeekLifecycleStatus,
    RejectWeekCommand,
    fingerprint_program_agent_v2_context,
    fingerprint_reviewed_initial_week,
)
from app.services.program_agent_v2_lifecycle_repository import (
    InMemoryProgramAgentV2LifecycleRepository,
)
from app.services.program_agent_v2_quality_contracts import (
    QualityFinding,
    QualityFindingCategory,
    QualityFindingCode,
    QualityFindingSeverity,
    QualityReviewStatus,
)

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_program_agent_v2_assembler import _decision_from_kind, _stack  # noqa: E402
from test_program_agent_v2_quality import _review_stack  # noqa: E402

_CASES = Path(__file__).resolve().parent / "fixtures" / "program_agent_v2_lifecycle_cases.json"
_SUPPORTED_EXPECT = frozenset(
    {
        "status",
        "raises",
        "lock_version",
        "writes",
        "model_calls",
        "idempotent",
        "conflict",
        "event_type",
        "artifact_readable",
        "auth",
        "feature_disabled",
        "generation_disabled",
        "transaction_open",
        "fingerprint_stable",
        "revision_number",
        "superseded",
        "approved_not_active",
        "source_fingerprint",
        "compiled_fingerprint",
        "requires_review",
    }
)


def _assert_expect_keys(expect: dict[str, Any]) -> None:
    unknown = set(expect) - _SUPPORTED_EXPECT
    if unknown:
        raise AssertionError(f"unknown expectation keys: {sorted(unknown)}")


def _ready_reviewed(*, needs_review: bool = False):
    stack = _stack(days=1, session_minutes=75)
    reviewed = _review_stack(stack, _decision_from_kind(None, stack[-1]), clear_upstream=True)
    if needs_review:
        qreview = reviewed.quality_review.model_copy(
            update={
                "status": QualityReviewStatus.NEEDS_REVIEW,
                "findings": reviewed.quality_review.findings
                + (
                    QualityFinding(
                        code=QualityFindingCode.UPSTREAM_REVIEW_REQUIRED,
                        severity=QualityFindingSeverity.REVIEW,
                        category=QualityFindingCategory.PERSONALIZATION,
                        message="soft preference",
                        evidence=("soft preference",),
                        requires_coach_review=True,
                        auto_reject=False,
                    ),
                ),
                "review_finding_count": reviewed.quality_review.review_finding_count + 1,
                "final_requires_coach_review": True,
                "final_review_reasons": ("soft preference",),
            }
        )
        reviewed = reviewed.model_copy(
            update={
                "status": QualityReviewStatus.NEEDS_REVIEW,
                "quality_review": qreview,
                "final_requires_coach_review": True,
                "final_review_reasons": ("soft preference",),
            }
        )
    return stack[0], reviewed


def _create_command(*, idempotency_key: str = "create-1") -> CreateInitialProgramCommand:
    context, reviewed = _ready_reviewed()
    return CreateInitialProgramCommand(
        context=context,
        reviewed_week=reviewed,
        client_id="client-12345678",
        coach_id="coach-12345678",
        coaching_relationship_id="relationship-12345678",
        idempotency_key=idempotency_key,
        actor_id="coach-12345678",
    )


def _bootstrap(repo: InMemoryProgramAgentV2LifecycleRepository):
    record = create_program_from_reviewed_week(
        _create_command(),
        repository=repo,
        lifecycle_enabled=True,
    )
    week1 = record.weeks[0]
    return record, week1


class LifecycleServiceTests(unittest.TestCase):
    def setUp(self) -> None:
        self.repo = InMemoryProgramAgentV2LifecycleRepository()

    def test_create_and_approve_activate_complete(self) -> None:
        record, week1 = _bootstrap(self.repo)
        approved = approve_program_week(
            ApproveWeekCommand(
                program_id=record.program_id,
                week_revision_id=week1.week_revision_id,
                expected_program_lock_version=record.lock_version,
                idempotency_key="approve-1",
                actor_id="coach-12345678",
            ),
            repository=self.repo,
            lifecycle_enabled=True,
        )
        self.assertEqual(approved.lifecycle_status, ProgramWeekLifecycleStatus.APPROVED_LOCKED)
        lifecycle = self.repo.load_lifecycle(record.program_id, coach_id="coach-12345678")
        activated = activate_program_week(
            ActivateWeekCommand(
                program_id=record.program_id,
                week_revision_id=week1.week_revision_id,
                expected_program_lock_version=lifecycle.lock_version,
                idempotency_key="activate-1",
                actor_id="coach-12345678",
            ),
            repository=self.repo,
            lifecycle_enabled=True,
        )
        self.assertEqual(activated.lifecycle_status, ProgramWeekLifecycleStatus.ACTIVE)
        lifecycle = self.repo.load_lifecycle(record.program_id, coach_id="coach-12345678")
        completed = complete_program_week(
            CompleteWeekCommand(
                program_id=record.program_id,
                week_revision_id=week1.week_revision_id,
                expected_program_lock_version=lifecycle.lock_version,
                idempotency_key="complete-1",
                actor_id="coach-12345678",
            ),
            repository=self.repo,
            lifecycle_enabled=True,
        )
        self.assertEqual(completed.lifecycle_status, ProgramWeekLifecycleStatus.COMPLETED)

    def test_approval_does_not_activate(self) -> None:
        record, week1 = _bootstrap(self.repo)
        approve_program_week(
            ApproveWeekCommand(
                program_id=record.program_id,
                week_revision_id=week1.week_revision_id,
                expected_program_lock_version=record.lock_version,
                idempotency_key="approve-1",
                actor_id="coach-12345678",
            ),
            repository=self.repo,
            lifecycle_enabled=True,
        )
        lifecycle = self.repo.load_lifecycle(record.program_id, coach_id="coach-12345678")
        self.assertIsNone(lifecycle.current_active_week_number)

    def test_needs_review_requires_ack(self) -> None:
        repo = InMemoryProgramAgentV2LifecycleRepository()
        command = _create_command()
        context, reviewed = _ready_reviewed(needs_review=True)
        command = CreateInitialProgramCommand(
            context=context,
            reviewed_week=reviewed,
            client_id="client-12345678",
            coach_id="coach-12345678",
            coaching_relationship_id="relationship-needs-review",
            idempotency_key="create-needs-review",
            actor_id="coach-12345678",
        )
        record = create_program_from_reviewed_week(
            command, repository=repo, lifecycle_enabled=True
        )
        week1 = record.weeks[0]
        with self.assertRaises(ProgramAgentV2LifecycleValidationError):
            approve_program_week(
                ApproveWeekCommand(
                    program_id=record.program_id,
                    week_revision_id=week1.week_revision_id,
                    expected_program_lock_version=record.lock_version,
                    idempotency_key="approve-needs-review",
                    actor_id="coach-12345678",
                ),
                repository=repo,
                lifecycle_enabled=True,
            )

    def test_idempotent_create(self) -> None:
        command = _create_command(idempotency_key="same-key")
        first = create_program_from_reviewed_week(
            command, repository=self.repo, lifecycle_enabled=True
        )
        second = create_program_from_reviewed_week(
            command, repository=self.repo, lifecycle_enabled=True
        )
        self.assertEqual(first.program_id, second.program_id)

    def test_feature_disabled_zero_writes(self) -> None:
        repo = InMemoryProgramAgentV2LifecycleRepository()
        with self.assertRaises(ProgramAgentV2LifecycleFeatureDisabledError):
            create_program_from_reviewed_week(
                _create_command(),
                repository=repo,
                lifecycle_enabled=False,
            )
        self.assertEqual(len(repo._programs), 0)

    def test_stale_lock_conflict(self) -> None:
        record, week1 = _bootstrap(self.repo)
        with self.assertRaises(ProgramAgentV2LifecycleConcurrencyError):
            approve_program_week(
                ApproveWeekCommand(
                    program_id=record.program_id,
                    week_revision_id=week1.week_revision_id,
                    expected_program_lock_version=999,
                    idempotency_key="approve-stale",
                    actor_id="coach-12345678",
                ),
                repository=self.repo,
                lifecycle_enabled=True,
            )

    def test_reject_and_regenerate_revision(self) -> None:
        record, week1 = _bootstrap(self.repo)
        lifecycle = self.repo.load_lifecycle(record.program_id, coach_id="coach-12345678")
        reject_program_week(
            RejectWeekCommand(
                program_id=record.program_id,
                week_revision_id=week1.week_revision_id,
                expected_program_lock_version=lifecycle.lock_version,
                reason="coach rewrite",
                idempotency_key="reject-1",
                actor_id="coach-12345678",
            ),
            repository=self.repo,
            lifecycle_enabled=True,
        )
        rejected = self.repo.load_week_revision_by_id(week1.week_revision_id)
        self.assertEqual(rejected.lifecycle_status, ProgramWeekLifecycleStatus.REJECTED)

    def test_fingerprints_deterministic(self) -> None:
        context, reviewed = _ready_reviewed()
        self.assertEqual(
            fingerprint_program_agent_v2_context(context),
            fingerprint_program_agent_v2_context(context),
        )
        self.assertEqual(
            fingerprint_reviewed_initial_week(reviewed),
            fingerprint_reviewed_initial_week(reviewed),
        )


class LifecycleFixtureTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.cases = json.loads(_CASES.read_text())["cases"]
        cls.case_ids = {case["id"] for case in cls.cases}

    def test_fixture_count(self) -> None:
        self.assertGreaterEqual(len(self.cases), 67)
        self.assertEqual(len(self.case_ids), len(self.cases))

    def test_unknown_expectation_key_case(self) -> None:
        case = next(c for c in self.cases if c["id"] == "unknown_expectation_key_rejected")
        with self.assertRaises(AssertionError):
            _assert_expect_keys({**case["expect"], "totally_unknown_key": True})

    def test_all_expect_keys_supported(self) -> None:
        for case in self.cases:
            with self.subTest(case=case["id"]):
                _assert_expect_keys(case["expect"])

    def test_execute_all_fixture_cases(self) -> None:
        from program_agent_v2_lifecycle_fixture_harness import (
            assert_fixture_expect,
            run_lifecycle_fixture_case,
        )

        for case in self.cases:
            with self.subTest(case=case["id"]):
                _assert_expect_keys(case["expect"])
                if case["id"] in {
                    "route_missing_idempotency",
                    "route_rejects_shortcut_flags",
                    "route_stale_lock_version",
                }:
                    continue
                if case["id"] == "unknown_expectation_key_rejected":
                    with self.assertRaises(AssertionError):
                        run_lifecycle_fixture_case(case["id"])
                    continue
                outcome = run_lifecycle_fixture_case(case["id"])
                assert_fixture_expect(case["id"], case["expect"], outcome)


if __name__ == "__main__":
    unittest.main()
