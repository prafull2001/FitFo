"""Program Agent V2 Steps 2–13 — Postgres-backed system end-to-end tests."""

from __future__ import annotations

import os
import sys
import unittest
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from unittest import mock

from app.services.program_agent_v2_adaptation import (
    _build_slot_contexts,
    _progression_policies_by_slot,
    fingerprint_compiled_weekly_results,
)
from app.services.program_agent_v2_adaptation_contracts import (
    AdaptedWeekTwo,
    WeeklyAdaptationBlocked,
)
from app.services.program_agent_v2_candidates import build_split_candidate_bundle
from app.services.program_agent_v2_context import ProgramAgentV2Context
from app.services.program_agent_v2_execution_source import StoredCoachingWeeklyExecutionSource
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
    ProgramAgentV2LifecycleAuthorizationError,
    ProgramAgentV2LifecycleFeatureDisabledError,
    ProgramAgentV2LifecycleStateTransitionError,
    ProgramWeekLifecycleStatus,
    client_week_proposal_from_artifact,
)
from app.services.program_agent_v2_lifecycle_postgres import PostgresProgramAgentV2LifecycleRepository
from app.services.program_agent_v2_memory import approve_memory, generate_memory_proposals
from app.services.program_agent_v2_memory_context import (
    current_input_overrides_memory,
    load_approved_memory_context,
    memory_candidate_signals,
    memory_ignored_due_to_current_input,
)
from app.services.program_agent_v2_memory_contracts import (
    ApproveMemoryCommand,
    GenerateMemoryProposalsCommand,
    MemoryProposalStatus,
    MemoryType,
    ProgramAgentV2MemoryFeatureDisabledError,
)
from app.services.program_agent_v2_memory_postgres import PostgresProgramAgentV2MemoryRepository
from app.services.program_agent_v2_next_week_orchestrator import (
    MissingEvidenceWeeklyExecutionSource,
    generate_and_stage_next_week,
)
from app.services.program_agent_v2_quality_contracts import ReviewedInitialWeek
from app.services.program_agent_v2_schedule import schedule_initial_week
from app.services.program_agent_v2_split_selection import select_initial_split
from app.services.program_agent_v2_splits import get_split_skeleton
from app.services.program_agent_v2_weekly_results import (
    compile_program_week_results,
    compile_weekly_results,
)

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_program_agent_v2_adaptation import (  # noqa: E402
    FakeModel,
    _keep_all_payload,
)
from test_program_agent_v2_lifecycle import _ready_reviewed  # noqa: E402
from test_program_agent_v2_weekly_results import _good_checkin  # noqa: E402

_DB_URL = (
    os.environ.get("SUPABASE_DB_URL")
    or os.environ.get("DATABASE_URL")
    or os.environ.get("POSTGRES_URL")
)

_COACH = "coach-12345678"
_CLIENT = "client-12345678"


def _membership(coach: str, client: str) -> bool:
    return coach == _COACH


def _unique_relationship() -> str:
    return f"relationship-e2e-{uuid.uuid4().hex[:12]}"


def _create_command(
    *,
    idempotency_key: str = "create-1",
    coaching_relationship_id: str | None = None,
) -> CreateInitialProgramCommand:
    context, reviewed = _ready_reviewed()
    return CreateInitialProgramCommand(
        context=context,
        reviewed_week=reviewed,
        client_id=_CLIENT,
        coach_id=_COACH,
        coaching_relationship_id=coaching_relationship_id or _unique_relationship(),
        idempotency_key=idempotency_key,
        actor_id=_COACH,
    )


class _InjectableExecutionProvider:
    """CoachingExecutionRecordProvider keyed by week_number for StoredCoachingWeeklyExecutionSource."""

    def __init__(self) -> None:
        self._by_week: dict[int, dict[str, Any]] = {}

    def set_week(
        self,
        week_number: int,
        *,
        sessions: list[dict[str, Any]],
        logs: list[dict[str, Any]],
        checkins: list[dict[str, Any]],
    ) -> None:
        self._by_week[week_number] = {
            "sessions": sessions,
            "logs": logs,
            "checkins": checkins,
        }

    def fetch_execution_records(
        self,
        *,
        client_id: str,
        program_id: str,
        week_number: int,
    ) -> dict[str, Any]:
        _ = client_id, program_id
        return dict(self._by_week.get(week_number) or {"sessions": [], "logs": [], "checkins": []})


def _seed_completed_week_records(
    provider: _InjectableExecutionProvider,
    *,
    artifact_json: dict[str, Any],
    week_number: int,
    liked_exercise_id: str | None = None,
) -> str:
    """Build sessions/logs/checkins for exact planned workout_ids; return liked exercise id."""
    if week_number == 1:
        source: ReviewedInitialWeek | AdaptedWeekTwo = ReviewedInitialWeek.model_validate(
            artifact_json
        )
        workouts = source.assembled.proposal.week.workouts
    else:
        source = AdaptedWeekTwo.model_validate(artifact_json)
        workouts = source.proposal.workouts

    liked = liked_exercise_id or workouts[0].exercises[0].exercise_id
    sessions: list[dict[str, Any]] = []
    logs: list[dict[str, Any]] = []
    for index, workout in enumerate(workouts):
        session_id = f"session-w{week_number}-{index}"
        sessions.append(
            {
                "id": session_id,
                "completed_at": "2026-07-18T12:00:00+00:00",
                "started_at": "2026-07-18T11:00:00+00:00",
                "duration_minutes": 60,
                "notes": {"workout_id": workout.workout_id},
            }
        )
        for exercise in workout.exercises:
            for set_number in (1, 2):
                logs.append(
                    {
                        "session_id": session_id,
                        "slot_id": exercise.slot_id,
                        "exercise_name": exercise.exercise_id,
                        "completed": True,
                        "reps": 10,
                        "weight_lbs": 100,
                        "set_number": set_number,
                    }
                )
    checkins = [
        _good_checkin(
            exercise_feedback=[
                {
                    "exercise_id": liked,
                    "sentiment": "liked",
                    "requested_action": "keep",
                }
            ]
        )
    ]
    provider.set_week(week_number, sessions=sessions, logs=logs, checkins=checkins)
    return liked


def _approve(
    repo: PostgresProgramAgentV2LifecycleRepository,
    *,
    program_id: str,
    week_revision_id: str,
    key: str,
) -> Any:
    lifecycle = repo.load_lifecycle(program_id, coach_id=_COACH)
    week = repo.summarize_week_revision(week_revision_id)
    ack = tuple(week.review_reasons) if week.requires_coach_review else ()
    return approve_program_week(
        ApproveWeekCommand(
            program_id=program_id,
            week_revision_id=week_revision_id,
            expected_program_lock_version=lifecycle.lock_version,
            acknowledged_review_codes=ack,
            idempotency_key=key,
            actor_id=_COACH,
        ),
        repository=repo,
        lifecycle_enabled=True,
    )


def _activate(
    repo: PostgresProgramAgentV2LifecycleRepository,
    *,
    program_id: str,
    week_revision_id: str,
    key: str,
) -> Any:
    lifecycle = repo.load_lifecycle(program_id, coach_id=_COACH)
    return activate_program_week(
        ActivateWeekCommand(
            program_id=program_id,
            week_revision_id=week_revision_id,
            expected_program_lock_version=lifecycle.lock_version,
            idempotency_key=key,
            actor_id=_COACH,
        ),
        repository=repo,
        lifecycle_enabled=True,
    )


def _complete(
    repo: PostgresProgramAgentV2LifecycleRepository,
    *,
    program_id: str,
    week_revision_id: str,
    key: str,
) -> Any:
    lifecycle = repo.load_lifecycle(program_id, coach_id=_COACH)
    return complete_program_week(
        CompleteWeekCommand(
            program_id=program_id,
            week_revision_id=week_revision_id,
            expected_program_lock_version=lifecycle.lock_version,
            idempotency_key=key,
            actor_id=_COACH,
        ),
        repository=repo,
        lifecycle_enabled=True,
    )


def _keep_all_model_for_artifact(
    *,
    repo: PostgresProgramAgentV2LifecycleRepository,
    program_id: str,
    reviewed: ReviewedInitialWeek,
    compiled: Any,
) -> FakeModel:
    context = ProgramAgentV2Context.model_validate(
        repo.load_program_row(program_id).initial_context_json
    )
    split_selection = select_initial_split(context)
    split = get_split_skeleton(split_selection.split_id)
    schedule = schedule_initial_week(context, split)
    candidate_bundle = build_split_candidate_bundle(context=context, split=split)
    contexts = _build_slot_contexts(
        context=context,
        previous_week=reviewed,
        weekly_results=compiled,
        split=split,
        schedule=schedule,
        candidate_bundle=candidate_bundle,
    )
    policies = _progression_policies_by_slot(contexts)
    payload = _keep_all_payload(
        reviewed=reviewed,
        split=split,
        schedule=schedule,
        contexts=contexts,
        policies=policies,
    )
    return FakeModel([payload])


class ProgramAgentV2SystemE2ETests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        if not _DB_URL:
            raise unittest.SkipTest("SUPABASE_DB_URL / DATABASE_URL / POSTGRES_URL not set")

    def setUp(self) -> None:
        self.lifecycle_repo = PostgresProgramAgentV2LifecycleRepository(
            _DB_URL,
            membership_checker=_membership,
        )
        self.memory_repo = PostgresProgramAgentV2MemoryRepository(
            _DB_URL,
            membership_checker=_membership,
        )
        self.provider = _InjectableExecutionProvider()
        self.execution_source = StoredCoachingWeeklyExecutionSource(
            client_id_resolver=lambda program_id: self.lifecycle_repo.load_program_row(
                program_id
            ).client_id,
            record_provider=self.provider,
        )
        self.addCleanup(self._cleanup)

    def _cleanup(self) -> None:
        import psycopg

        with psycopg.connect(_DB_URL, autocommit=True) as conn:
            with conn.cursor() as cur:
                # Evidence rows are append-only via trigger; disable for test cleanup.
                cur.execute(
                    "ALTER TABLE program_agent_v2_memory_evidence "
                    "DISABLE TRIGGER program_agent_v2_memory_evidence_immutable_trg"
                )
                try:
                    cur.execute("DELETE FROM program_agent_v2_memory_idempotency")
                    cur.execute("DELETE FROM program_agent_v2_memory_events")
                    cur.execute("DELETE FROM program_agent_v2_memory_evidence")
                    cur.execute("DELETE FROM program_agent_v2_memory_items")
                finally:
                    cur.execute(
                        "ALTER TABLE program_agent_v2_memory_evidence "
                        "ENABLE TRIGGER program_agent_v2_memory_evidence_immutable_trg"
                    )
                cur.execute("DELETE FROM program_agent_v2_idempotency")
                cur.execute("DELETE FROM program_agent_v2_lifecycle_events")
                cur.execute("DELETE FROM program_agent_v2_generation_runs")
                cur.execute("DELETE FROM program_agent_v2_week_revisions")
                cur.execute("DELETE FROM program_agent_v2_programs")

    def _program_count(self) -> int:
        import psycopg

        with psycopg.connect(_DB_URL, autocommit=True) as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT COUNT(*) FROM program_agent_v2_programs")
                row = cur.fetchone()
        return int(row[0])

    def test_full_week1_week2_memory_lifecycle(self) -> None:
        relationship = _unique_relationship()
        command = _create_command(
            idempotency_key="e2e-create-1",
            coaching_relationship_id=relationship,
        )
        record = create_program_from_reviewed_week(
            command,
            repository=self.lifecycle_repo,
            lifecycle_enabled=True,
        )
        week1 = record.weeks[0]
        self.assertEqual(week1.lifecycle_status, ProgramWeekLifecycleStatus.PENDING_APPROVAL)

        approved = _approve(
            self.lifecycle_repo,
            program_id=record.program_id,
            week_revision_id=week1.week_revision_id,
            key="e2e-approve-w1",
        )
        self.assertEqual(approved.lifecycle_status, ProgramWeekLifecycleStatus.APPROVED_LOCKED)
        lifecycle = self.lifecycle_repo.load_lifecycle(record.program_id, coach_id=_COACH)
        self.assertIsNone(lifecycle.current_active_week_number)

        activated = _activate(
            self.lifecycle_repo,
            program_id=record.program_id,
            week_revision_id=week1.week_revision_id,
            key="e2e-activate-w1",
        )
        self.assertEqual(activated.lifecycle_status, ProgramWeekLifecycleStatus.ACTIVE)

        client_artifact = self.lifecycle_repo.load_artifact(
            week1.week_revision_id,
            client_id=_CLIENT,
        )
        client_safe = client_week_proposal_from_artifact(client_artifact)
        client_payload = client_safe.model_dump(mode="json")
        self.assertNotIn("quality_review", client_payload)
        self.assertNotIn("model_decision", client_payload)
        self.assertNotIn("candidate_bundle", client_payload)
        self.assertNotIn("context", client_payload)

        coach_artifact = self.lifecycle_repo.load_artifact(
            week1.week_revision_id,
            coach_id=_COACH,
        )
        reviewed = ReviewedInitialWeek.model_validate(coach_artifact.artifact_json)
        liked = _seed_completed_week_records(
            self.provider,
            artifact_json=coach_artifact.artifact_json,
            week_number=1,
        )
        execution = self.execution_source.build_weekly_execution_input(
            program_id=record.program_id,
            source_week_revision=coach_artifact,
        )
        compiled = compile_weekly_results(reviewed_week=reviewed, execution=execution)
        self.assertTrue(compiled.ready_for_adaptation)
        fp1 = fingerprint_compiled_weekly_results(compiled)
        fp2 = fingerprint_compiled_weekly_results(compiled)
        self.assertEqual(len(fp1), 64)
        self.assertRegex(fp1, r"^[0-9a-f]{64}$")
        self.assertEqual(fp1, fp2)

        model = _keep_all_model_for_artifact(
            repo=self.lifecycle_repo,
            program_id=record.program_id,
            reviewed=reviewed,
            compiled=compiled,
        )
        lifecycle = self.lifecycle_repo.load_lifecycle(record.program_id, coach_id=_COACH)
        open_during_model: list[bool] = []

        def _spy(*args: Any, **kwargs: Any) -> Any:
            open_during_model.append(self.lifecycle_repo.in_transaction)
            from app.services.program_agent_v2_adaptation import generate_week_two_adaptation

            return generate_week_two_adaptation(*args, **kwargs)

        with mock.patch(
            "app.services.program_agent_v2_next_week_orchestrator.generate_week_two_adaptation",
            side_effect=_spy,
        ):
            week2 = generate_and_stage_next_week(
                program_id=record.program_id,
                source_week_revision_id=week1.week_revision_id,
                expected_program_lock_version=lifecycle.lock_version,
                idempotency_key="e2e-gen-w2",
                actor_id=_COACH,
                repository=self.lifecycle_repo,
                execution_source=self.execution_source,
                model_client=model,
                lifecycle_enabled=True,
                generation_enabled=True,
            )
        self.assertFalse(any(open_during_model))
        self.assertEqual(model.calls, 1)
        self.assertEqual(week2.lifecycle_status, ProgramWeekLifecycleStatus.PENDING_APPROVAL)
        self.assertEqual(week2.week_number, 2)

        with self.assertRaises(ProgramAgentV2LifecycleAuthorizationError):
            self.lifecycle_repo.load_artifact(week2.week_revision_id, client_id=_CLIENT)

        week2 = _approve(
            self.lifecycle_repo,
            program_id=record.program_id,
            week_revision_id=week2.week_revision_id,
            key="e2e-approve-w2",
        )
        self.assertEqual(week2.lifecycle_status, ProgramWeekLifecycleStatus.APPROVED_LOCKED)
        with self.assertRaises(ProgramAgentV2LifecycleAuthorizationError):
            self.lifecycle_repo.load_artifact(week2.week_revision_id, client_id=_CLIENT)

        with self.assertRaises(ProgramAgentV2LifecycleStateTransitionError):
            _activate(
                self.lifecycle_repo,
                program_id=record.program_id,
                week_revision_id=week2.week_revision_id,
                key="e2e-activate-w2-early",
            )

        _complete(
            self.lifecycle_repo,
            program_id=record.program_id,
            week_revision_id=week1.week_revision_id,
            key="e2e-complete-w1",
        )
        week2 = _activate(
            self.lifecycle_repo,
            program_id=record.program_id,
            week_revision_id=week2.week_revision_id,
            key="e2e-activate-w2",
        )
        self.assertEqual(week2.lifecycle_status, ProgramWeekLifecycleStatus.ACTIVE)

        week2_artifact = self.lifecycle_repo.load_artifact(
            week2.week_revision_id,
            coach_id=_COACH,
        )
        _seed_completed_week_records(
            self.provider,
            artifact_json=week2_artifact.artifact_json,
            week_number=2,
            liked_exercise_id=liked,
        )
        week2_exec = self.execution_source.build_weekly_execution_input(
            program_id=record.program_id,
            source_week_revision=week2_artifact,
        )
        week2_compiled = compile_program_week_results(
            source_artifact=AdaptedWeekTwo.model_validate(week2_artifact.artifact_json),
            execution=week2_exec,
        )
        self.assertIn(liked, week2_compiled.client_feedback.liked_exercise_ids)

        _complete(
            self.lifecycle_repo,
            program_id=record.program_id,
            week_revision_id=week2.week_revision_id,
            key="e2e-complete-w2",
        )

        bundle = generate_memory_proposals(
            GenerateMemoryProposalsCommand(
                client_id=_CLIENT,
                coaching_relationship_id=relationship,
                through_week_revision_id=week2.week_revision_id,
                expected_latest_completed_week_number=2,
                idempotency_key="e2e-mem-gen",
                actor_id=_COACH,
            ),
            repository=self.memory_repo,
            lifecycle_repository=self.lifecycle_repo,
            execution_source=self.execution_source,
            memory_enabled=True,
            coach_id=_COACH,
        )
        self.assertGreaterEqual(bundle.proposal_count, 1)
        proposals = self.memory_repo.list_proposals(client_id=_CLIENT, coach_id=_COACH)
        self.assertGreaterEqual(len(proposals), 1)
        proposal = next(
            (
                p
                for p in proposals
                if p.memory_type == MemoryType.EXERCISE_LIKED
                and (
                    p.subject_key == liked
                    or p.canonical_value.get("exercise_id") == liked
                )
            ),
            None,
        )
        self.assertIsNotNone(proposal, "expected exercise_liked proposal for seed exercise")
        assert proposal is not None
        self.assertEqual(proposal.status, MemoryProposalStatus.PROPOSED)

        approved_memory = approve_memory(
            ApproveMemoryCommand(
                memory_id=proposal.memory_id,
                expected_memory_version=proposal.memory_version,
                idempotency_key="e2e-mem-approve",
                actor_id=_COACH,
            ),
            repository=self.memory_repo,
            memory_enabled=True,
            coach_id=_COACH,
        )
        self.assertEqual(approved_memory.status, MemoryProposalStatus.APPROVED)

        # Idempotent approve retry must not create a duplicate current memory.
        retry = approve_memory(
            ApproveMemoryCommand(
                memory_id=proposal.memory_id,
                expected_memory_version=proposal.memory_version,
                idempotency_key="e2e-mem-approve",
                actor_id=_COACH,
            ),
            repository=self.memory_repo,
            memory_enabled=True,
            coach_id=_COACH,
        )
        self.assertEqual(retry.memory_id, approved_memory.memory_id)
        current = self.memory_repo.list_current_memories(client_id=_CLIENT, coach_id=_COACH)
        self.assertEqual(sum(1 for m in current if m.memory_id == approved_memory.memory_id), 1)

        memory_context = load_approved_memory_context(
            client_id=_CLIENT,
            coaching_relationship_id=relationship,
            as_of=datetime.now(timezone.utc),
            repository=self.memory_repo,
            coach_id=_COACH,
        )
        self.assertIn(liked, memory_context.exercise_likes)
        self.assertTrue(memory_context.provenance)
        self.assertTrue(memory_context.memory_ids)

        context = ProgramAgentV2Context.model_validate(
            self.lifecycle_repo.load_program_row(record.program_id).initial_context_json
        )
        split = get_split_skeleton(select_initial_split(context).split_id)
        candidate_bundle = build_split_candidate_bundle(
            context=context,
            split=split,
            memory_context=memory_context,
        )
        signals_found = False
        for workout in candidate_bundle.workouts:
            for slot in workout.slots:
                for role_set in slot.role_candidate_sets:
                    for candidate in role_set.candidates:
                        signals = memory_candidate_signals(candidate.exercise_id, memory_context)
                        if any("approved_memory_" in signal for signal in signals):
                            signals_found = True
                            break
        self.assertTrue(
            signals_found or any("approved_memory_liked" in s for s in memory_candidate_signals(liked, memory_context))
        )

        self.assertTrue(
            current_input_overrides_memory(
                liked,
                current_avoid_exercise_ids=frozenset({liked}),
                current_pain_exercise_ids=frozenset(),
                memory_context=memory_context,
            )
        )
        ignored = memory_ignored_due_to_current_input(
            memory_context=memory_context,
            current_avoid_exercise_ids=frozenset({liked}),
        )
        self.assertTrue(any("memory_ignored_due_to_current_input" in item for item in ignored))

        lifecycle = self.lifecycle_repo.load_lifecycle(record.program_id, coach_id=_COACH)
        self.assertFalse(any(w.week_number == 3 for w in lifecycle.weeks))

        # Persistence across fresh repository instances.
        lifecycle_repo_2 = PostgresProgramAgentV2LifecycleRepository(
            _DB_URL,
            membership_checker=_membership,
        )
        memory_repo_2 = PostgresProgramAgentV2MemoryRepository(
            _DB_URL,
            membership_checker=_membership,
        )
        reloaded = lifecycle_repo_2.load_lifecycle(record.program_id, coach_id=_COACH)
        self.assertEqual(reloaded.program_id, record.program_id)
        self.assertEqual(
            { (w.week_number, w.lifecycle_status) for w in reloaded.weeks },
            { (w.week_number, w.lifecycle_status) for w in lifecycle.weeks },
        )
        reloaded_memory = memory_repo_2.list_current_memories(client_id=_CLIENT, coach_id=_COACH)
        self.assertTrue(any(m.memory_id == approved_memory.memory_id for m in reloaded_memory))

        # Lifecycle approve idempotency (retry week 2 approve key).
        again = _approve(
            self.lifecycle_repo,
            program_id=record.program_id,
            week_revision_id=week2.week_revision_id,
            key="e2e-approve-w2",
        )
        self.assertEqual(again.week_revision_id, week2.week_revision_id)

    def test_lifecycle_disabled_zero_writes(self) -> None:
        before = self._program_count()
        with self.assertRaises(ProgramAgentV2LifecycleFeatureDisabledError):
            create_program_from_reviewed_week(
                _create_command(idempotency_key="disabled-create"),
                repository=self.lifecycle_repo,
                lifecycle_enabled=False,
            )
        self.assertEqual(self._program_count(), before)

    def test_generation_disabled_no_model_calls(self) -> None:
        record = create_program_from_reviewed_week(
            _create_command(idempotency_key="gen-disabled-create"),
            repository=self.lifecycle_repo,
            lifecycle_enabled=True,
        )
        week1 = record.weeks[0]
        _approve(
            self.lifecycle_repo,
            program_id=record.program_id,
            week_revision_id=week1.week_revision_id,
            key="gen-disabled-approve",
        )
        _activate(
            self.lifecycle_repo,
            program_id=record.program_id,
            week_revision_id=week1.week_revision_id,
            key="gen-disabled-activate",
        )
        lifecycle = self.lifecycle_repo.load_lifecycle(record.program_id, coach_id=_COACH)
        model = FakeModel([{}])
        with self.assertRaises(ProgramAgentV2LifecycleFeatureDisabledError):
            generate_and_stage_next_week(
                program_id=record.program_id,
                source_week_revision_id=week1.week_revision_id,
                expected_program_lock_version=lifecycle.lock_version,
                idempotency_key="gen-disabled",
                actor_id=_COACH,
                repository=self.lifecycle_repo,
                execution_source=self.execution_source,
                model_client=model,
                lifecycle_enabled=True,
                generation_enabled=False,
            )
        self.assertEqual(model.calls, 0)

    def test_memory_disabled_feature_error(self) -> None:
        with self.assertRaises(ProgramAgentV2MemoryFeatureDisabledError):
            generate_memory_proposals(
                GenerateMemoryProposalsCommand(
                    client_id=_CLIENT,
                    coaching_relationship_id=_unique_relationship(),
                    through_week_revision_id="weekrev-12345678",
                    expected_latest_completed_week_number=1,
                    idempotency_key="mem-disabled",
                    actor_id=_COACH,
                ),
                repository=self.memory_repo,
                lifecycle_repository=self.lifecycle_repo,
                execution_source=self.execution_source,
                memory_enabled=False,
                coach_id=_COACH,
            )

    def test_missing_evidence_blocks_with_zero_model_calls(self) -> None:
        record = create_program_from_reviewed_week(
            _create_command(idempotency_key="missing-ev-create"),
            repository=self.lifecycle_repo,
            lifecycle_enabled=True,
        )
        week1 = record.weeks[0]
        _approve(
            self.lifecycle_repo,
            program_id=record.program_id,
            week_revision_id=week1.week_revision_id,
            key="missing-ev-approve",
        )
        _activate(
            self.lifecycle_repo,
            program_id=record.program_id,
            week_revision_id=week1.week_revision_id,
            key="missing-ev-activate",
        )
        lifecycle = self.lifecycle_repo.load_lifecycle(record.program_id, coach_id=_COACH)
        model = FakeModel([{}])
        result = generate_and_stage_next_week(
            program_id=record.program_id,
            source_week_revision_id=week1.week_revision_id,
            expected_program_lock_version=lifecycle.lock_version,
            idempotency_key="missing-ev-gen",
            actor_id=_COACH,
            repository=self.lifecycle_repo,
            execution_source=MissingEvidenceWeeklyExecutionSource(),
            model_client=model,
            lifecycle_enabled=True,
            generation_enabled=True,
        )
        self.assertIsInstance(result, WeeklyAdaptationBlocked)
        self.assertEqual(model.calls, 0)

    def test_wrong_coach_denied_on_load(self) -> None:
        record = create_program_from_reviewed_week(
            _create_command(idempotency_key="wrong-coach-create"),
            repository=self.lifecycle_repo,
            lifecycle_enabled=True,
        )
        with self.assertRaises(ProgramAgentV2LifecycleAuthorizationError):
            self.lifecycle_repo.load_lifecycle(record.program_id, coach_id="coach-wrong1234")
        week1 = record.weeks[0]
        with self.assertRaises(ProgramAgentV2LifecycleAuthorizationError):
            self.lifecycle_repo.load_artifact(week1.week_revision_id, coach_id="coach-wrong1234")


if __name__ == "__main__":
    unittest.main()
