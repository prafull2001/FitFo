"""Program Agent V2 Step 12 — next-week orchestrator tests."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path
from typing import Any
from unittest import mock

from app.services.program_agent_v2_adaptation_contracts import WeeklyAdaptationBlocked
from app.services.program_agent_v2_lifecycle import (
    activate_program_week,
    approve_program_week,
    complete_program_week,
    create_program_from_reviewed_week,
)
from app.services.program_agent_v2_lifecycle_contracts import (
    ActivateWeekCommand,
    ApproveWeekCommand,
    CompleteWeekCommand,
    CreateInitialProgramCommand,
    ProgramWeekLifecycleStatus,
)
from app.services.program_agent_v2_lifecycle_repository import (
    InMemoryProgramAgentV2LifecycleRepository,
)
from app.services.program_agent_v2_next_week_orchestrator import (
    MissingEvidenceWeeklyExecutionSource,
    generate_and_stage_next_week,
)
from app.services.program_agent_v2_weekly_results import compile_weekly_results

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_program_agent_v2_adaptation import (  # noqa: E402
    FakeModel,
    _build_adaptation_inputs,
    _keep_all_payload,
    _run_adaptation,
)
from test_program_agent_v2_assembler import _decision_from_kind, _stack  # noqa: E402
from test_program_agent_v2_lifecycle import _create_command  # noqa: E402
from test_program_agent_v2_quality import _review_stack  # noqa: E402
from test_program_agent_v2_weekly_results import _complete_execution_for  # noqa: E402


class _ExecutionSource:
    def build_weekly_execution_input(self, *, program_id: str, source_week_revision):
        reviewed = source_week_revision.artifact_json
        from app.services.program_agent_v2_quality_contracts import ReviewedInitialWeek

        return _complete_execution_for(ReviewedInitialWeek.model_validate(reviewed))


class OrchestratorTests(unittest.TestCase):
    def setUp(self) -> None:
        self.repo = InMemoryProgramAgentV2LifecycleRepository()

    def _week1_ready(self):
        record = create_program_from_reviewed_week(
            _create_command(),
            repository=self.repo,
            lifecycle_enabled=True,
        )
        week1 = record.weeks[0]
        lifecycle = self.repo.load_lifecycle(record.program_id, coach_id="coach-12345678")
        approve_program_week(
            ApproveWeekCommand(
                program_id=record.program_id,
                week_revision_id=week1.week_revision_id,
                expected_program_lock_version=lifecycle.lock_version,
                idempotency_key="approve-1",
                actor_id="coach-12345678",
            ),
            repository=self.repo,
            lifecycle_enabled=True,
        )
        lifecycle = self.repo.load_lifecycle(record.program_id, coach_id="coach-12345678")
        activate_program_week(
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
        lifecycle = self.repo.load_lifecycle(record.program_id, coach_id="coach-12345678")
        complete_program_week(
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
        return record, week1

    def test_valid_generation_stages_week2(self) -> None:
        record, week1 = self._week1_ready()
        (
            _context,
            _split_selection,
            split,
            schedule,
            _candidate_bundle,
            reviewed,
            _compiled,
            contexts,
            policies,
        ) = _build_adaptation_inputs()
        payload = _keep_all_payload(
            reviewed=reviewed,
            split=split,
            schedule=schedule,
            contexts=contexts,
            policies=policies,
        )
        model = FakeModel([payload])
        lifecycle = self.repo.load_lifecycle(record.program_id, coach_id="coach-12345678")
        open_during_model: list[bool] = []

        def _spy(*args, **kwargs):
            open_during_model.append(self.repo.in_transaction)
            from app.services.program_agent_v2_adaptation import generate_week_two_adaptation

            return generate_week_two_adaptation(*args, **kwargs)

        with mock.patch(
            "app.services.program_agent_v2_next_week_orchestrator.generate_week_two_adaptation",
            side_effect=_spy,
        ):
            result = generate_and_stage_next_week(
                program_id=record.program_id,
                source_week_revision_id=week1.week_revision_id,
                expected_program_lock_version=lifecycle.lock_version,
                idempotency_key="gen-1",
                actor_id="coach-12345678",
                repository=self.repo,
                execution_source=_ExecutionSource(),
                model_client=model,
                lifecycle_enabled=True,
                generation_enabled=True,
            )
        self.assertFalse(any(open_during_model))
        self.assertEqual(result.lifecycle_status, ProgramWeekLifecycleStatus.PENDING_APPROVAL)
        self.assertEqual(model.calls, 1)

    def test_blocked_compiled_zero_model_calls(self) -> None:
        record, week1 = self._week1_ready()

        class _BlockedSource:
            def build_weekly_execution_input(self, *, program_id: str, source_week_revision):
                from app.services.program_agent_v2_quality_contracts import ReviewedInitialWeek
                from app.services.program_agent_v2_weekly_results_contracts import WeeklyResultsStatus

                reviewed = ReviewedInitialWeek.model_validate(
                    source_week_revision.artifact_json
                )
                execution = _complete_execution_for(reviewed)
                compiled = compile_weekly_results(reviewed_week=reviewed, execution=execution)
                return execution

        model = FakeModel([{}])
        lifecycle = self.repo.load_lifecycle(record.program_id, coach_id="coach-12345678")
        result = generate_and_stage_next_week(
            program_id=record.program_id,
            source_week_revision_id=week1.week_revision_id,
            expected_program_lock_version=lifecycle.lock_version,
            idempotency_key="gen-blocked",
            actor_id="coach-12345678",
            repository=self.repo,
            execution_source=MissingEvidenceWeeklyExecutionSource(),
            model_client=model,
            lifecycle_enabled=True,
            generation_enabled=True,
        )
        self.assertIsInstance(result, WeeklyAdaptationBlocked)
        self.assertEqual(model.calls, 0)

    def test_generation_flag_disabled(self) -> None:
        record, week1 = self._week1_ready()
        lifecycle = self.repo.load_lifecycle(record.program_id, coach_id="coach-12345678")
        with self.assertRaises(Exception):
            generate_and_stage_next_week(
                program_id=record.program_id,
                source_week_revision_id=week1.week_revision_id,
                expected_program_lock_version=lifecycle.lock_version,
                idempotency_key="gen-disabled",
                actor_id="coach-12345678",
                repository=self.repo,
                execution_source=_ExecutionSource(),
                model_client=FakeModel([{}]),
                lifecycle_enabled=True,
                generation_enabled=False,
            )


if __name__ == "__main__":
    unittest.main()
