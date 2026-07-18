"""Program Agent V2 Step 12 — lifecycle repository tests."""

from __future__ import annotations

import copy
import os
import unittest

from app.services.program_agent_v2_lifecycle_contracts import (
    LifecycleActorType,
    LifecycleEventType,
    ProgramAgentV2LifecycleStateTransitionError,
    ProgramAgentV2LifecycleValidationError,
    ProgramWeekLifecycleStatus,
    ProgramWeekOrigin,
)
from app.services.program_agent_v2_lifecycle_postgres import PostgresProgramAgentV2LifecycleRepository
from app.services.program_agent_v2_lifecycle_repository import (
    InMemoryProgramAgentV2LifecycleRepository,
)

_DB_URL = os.environ.get("SUPABASE_DB_URL") or os.environ.get("DATABASE_URL") or os.environ.get("POSTGRES_URL")


class PostgresLifecycleRepositoryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        if not _DB_URL:
            raise unittest.SkipTest("SUPABASE_DB_URL not set")

    def setUp(self) -> None:
        self.repo = PostgresProgramAgentV2LifecycleRepository(_DB_URL)
        self.addCleanup(self._cleanup)

    def _cleanup(self) -> None:
        import psycopg

        with psycopg.connect(_DB_URL, autocommit=True) as conn:
            with conn.cursor() as cur:
                cur.execute("DELETE FROM program_agent_v2_idempotency")
                cur.execute("DELETE FROM program_agent_v2_lifecycle_events")
                cur.execute("DELETE FROM program_agent_v2_generation_runs")
                cur.execute("DELETE FROM program_agent_v2_week_revisions")
                cur.execute("DELETE FROM program_agent_v2_programs")

    def test_create_and_cas(self) -> None:
        with self.repo.transaction():
            record = self.repo.create_program(
                client_id="client-12345678",
                coach_id="coach-12345678",
                coaching_relationship_id="relationship-12345678",
                initial_context_json={"client": {"goal": "build_muscle"}},
                initial_context_fingerprint="a" * 64,
                week_revision={
                    "week_number": 1,
                    "revision_number": 1,
                    "lifecycle_status": ProgramWeekLifecycleStatus.PENDING_APPROVAL.value,
                    "origin": ProgramWeekOrigin.INITIAL_GENERATION.value,
                    "artifact_schema_version": "program_agent_v2_reviewed_week_v1",
                    "artifact_json": {"status": "pass"},
                    "artifact_fingerprint": "b" * 64,
                    "source_week_revision_id": None,
                    "source_program_fingerprint": "b" * 64,
                    "requires_coach_review": False,
                    "review_reasons": [],
                },
                actor_id="coach-12345678",
                idempotency_key="pg-create-1",
                request_fingerprint="fp-pg-create-1",
            )
        program = self.repo.load_program_row(record.program_id)
        updated = self.repo.compare_and_set_program(
            program_id=record.program_id,
            expected_lock_version=program.lock_version,
            updates={"latest_staged_week_number": 1},
        )
        self.assertEqual(updated.lock_version, program.lock_version + 1)


class LifecycleRepositoryTests(unittest.TestCase):
    def setUp(self) -> None:
        self.repo = InMemoryProgramAgentV2LifecycleRepository()

    def _create(self) -> str:
        with self.repo.transaction():
            record = self.repo.create_program(
                client_id="client-12345678",
                coach_id="coach-12345678",
                coaching_relationship_id="relationship-12345678",
                initial_context_json={"client": {"goal": "build_muscle"}},
                initial_context_fingerprint="a" * 64,
                week_revision={
                    "week_number": 1,
                    "revision_number": 1,
                    "lifecycle_status": ProgramWeekLifecycleStatus.PENDING_APPROVAL.value,
                    "origin": ProgramWeekOrigin.INITIAL_GENERATION.value,
                    "artifact_schema_version": "program_agent_v2_reviewed_week_v1",
                    "artifact_json": {"status": "pass"},
                    "artifact_fingerprint": "b" * 64,
                    "source_week_revision_id": None,
                    "source_program_fingerprint": "b" * 64,
                    "requires_coach_review": False,
                    "review_reasons": [],
                },
                actor_id="coach-12345678",
                idempotency_key="create-1",
                request_fingerprint="fp-create-1",
            )
        return record.program_id

    def test_create_transaction(self) -> None:
        program_id = self._create()
        lifecycle = self.repo.load_lifecycle(program_id, coach_id="coach-12345678")
        self.assertEqual(lifecycle.latest_staged_week_number, 1)

    def test_unique_current_revision(self) -> None:
        program_id = self._create()
        week = self.repo.load_current_week_revision(program_id, 1)
        with self.repo.transaction():
            self.repo.insert_week_revision(
                program_id=program_id,
                week_number=1,
                revision_number=2,
                lifecycle_status=ProgramWeekLifecycleStatus.PENDING_APPROVAL,
                origin=ProgramWeekOrigin.INITIAL_GENERATION,
                artifact_schema_version="program_agent_v2_reviewed_week_v1",
                artifact_json={"status": "pass", "rev": 2},
                artifact_fingerprint="c" * 64,
                source_week_revision_id=None,
                source_program_fingerprint="c" * 64,
                source_compiled_results_fingerprint=None,
                adaptation_prompt_version=None,
                requires_coach_review=False,
                review_reasons=(),
                created_by="coach-12345678",
            )
        current = [
            row
            for row in self.repo._weeks.values()
            if row.program_id == program_id and row.week_number == 1 and row.is_current_revision
        ]
        self.assertEqual(len(current), 1)

    def test_compare_and_set(self) -> None:
        program_id = self._create()
        program = self.repo.load_program_row(program_id)
        with self.repo.transaction():
            self.repo.compare_and_set_program(
                program_id=program_id,
                expected_lock_version=program.lock_version,
                updates={"latest_staged_week_number": 2},
            )
        updated = self.repo.load_program_row(program_id)
        self.assertEqual(updated.lock_version, 2)

    def test_stale_compare_and_set(self) -> None:
        program_id = self._create()
        with self.assertRaises(Exception):
            with self.repo.transaction():
                self.repo.compare_and_set_program(
                    program_id=program_id,
                    expected_lock_version=99,
                    updates={},
                )

    def test_rollback_removes_event(self) -> None:
        program_id = self._create()
        before = len(self.repo.list_events(program_id))
        try:
            with self.repo.transaction():
                self.repo.insert_event(
                    program_id=program_id,
                    week_revision_id=None,
                    generation_run_id=None,
                    event_type=LifecycleEventType.WEEK_APPROVED,
                    actor_id="coach-12345678",
                    actor_type=LifecycleActorType.COACH,
                    idempotency_key="x",
                    previous_status="pending_approval",
                    new_status="approved_locked",
                )
                self.repo.set_fail_next_event(True)
                self.repo.insert_event(
                    program_id=program_id,
                    week_revision_id=None,
                    generation_run_id=None,
                    event_type=LifecycleEventType.REVIEW_ACKNOWLEDGED,
                    actor_id="coach-12345678",
                    actor_type=LifecycleActorType.COACH,
                    idempotency_key="x",
                    previous_status=None,
                    new_status=None,
                )
        except RuntimeError:
            pass
        self.assertEqual(len(self.repo.list_events(program_id)), before)

    def test_artifact_immutable_via_completed(self) -> None:
        program_id = self._create()
        week = self.repo.load_current_week_revision(program_id, 1)
        self.repo.approve_week_revision(
            week.id,
            approved_by="coach-12345678",
            approved_at=week.updated_at,
        )
        self.repo.activate_week_revision(week.id, activated_at=week.updated_at)
        self.repo.complete_week_revision(week.id, completed_at=week.updated_at)
        with self.assertRaises(ProgramAgentV2LifecycleStateTransitionError):
            self.repo.approve_week_revision(
                week.id,
                approved_by="coach-12345678",
                approved_at=week.updated_at,
            )

    def test_completed_revision_mutation_rejected(self) -> None:
        program_id = self._create()
        week = self.repo.load_current_week_revision(program_id, 1)
        self.repo.approve_week_revision(
            week.id,
            approved_by="coach-12345678",
            approved_at=week.updated_at,
        )
        self.repo.activate_week_revision(week.id, activated_at=week.updated_at)
        self.repo.complete_week_revision(week.id, completed_at=week.updated_at)
        with self.assertRaises(ProgramAgentV2LifecycleStateTransitionError):
            self.repo.activate_week_revision(week.id, activated_at=week.updated_at)

    def test_client_cannot_read_pending(self) -> None:
        program_id = self._create()
        week = self.repo.load_current_week_revision(program_id, 1)
        with self.assertRaises(Exception):
            self.repo.load_artifact(week.id, client_id="client-12345678")

    def test_coach_can_read_pending(self) -> None:
        program_id = self._create()
        week = self.repo.load_current_week_revision(program_id, 1)
        artifact = self.repo.load_artifact(week.id, coach_id="coach-12345678")
        self.assertEqual(artifact.lifecycle_status, ProgramWeekLifecycleStatus.PENDING_APPROVAL)


if __name__ == "__main__":
    unittest.main()
