"""Program Agent V2 Step 13 — memory repository tests."""

from __future__ import annotations

import os
import unittest
from datetime import datetime, timezone

from app.services.program_agent_v2_memory_contracts import (
    MemoryConfidence,
    MemoryEventType,
    MemoryEvidenceType,
    MemoryOperation,
    MemoryPolarity,
    MemoryProposalStatus,
    MemoryScope,
    MemorySubjectType,
    MemoryType,
    MemoryProposal,
    MemoryProposalBundle,
    MemoryEvidenceReference,
)
from app.services.program_agent_v2_memory_postgres import PostgresProgramAgentV2MemoryRepository
from app.services.program_agent_v2_memory_repository import InMemoryProgramAgentV2MemoryRepository

_DB_URL = os.environ.get("SUPABASE_DB_URL") or os.environ.get("DATABASE_URL") or os.environ.get("POSTGRES_URL")


class InMemoryMemoryRepositoryTests(unittest.TestCase):
    def setUp(self) -> None:
        self.repo = InMemoryProgramAgentV2MemoryRepository(
            membership_checker=lambda coach, client: coach == "coach-12345678"
        )

    def _proposal(self) -> MemoryProposal:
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
        return MemoryProposal(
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

    def test_insert_and_list_proposals(self) -> None:
        proposal = self._proposal()
        bundle = MemoryProposalBundle(
            client_id="client-12345678",
            through_week_number=1,
            source_week_revision_ids=("weekrev-12345678",),
            proposals=(proposal,),
            conflicts=(),
            no_change_reasons=(),
            proposal_count=1,
            conflict_count=0,
            requires_coach_review=True,
            bundle_fingerprint="d" * 64,
        )
        with self.repo.transaction():
            self.repo.insert_proposal_bundle(
                bundle=bundle,
                actor_id="coach-12345678",
                coach_id="coach-12345678",
                coaching_relationship_id="relationship-12345678",
            )
        proposals = self.repo.list_proposals(client_id="client-12345678", coach_id="coach-12345678")
        self.assertEqual(len(proposals), 1)

    def test_idempotency(self) -> None:
        self.repo.store_idempotency(
            actor_id="coach-12345678",
            client_id="client-12345678",
            operation=MemoryOperation.GENERATE_PROPOSALS,
            idempotency_key="k1",
            request_fingerprint="fp1",
            result_ref="e" * 64,
        )
        ref = self.repo.resolve_idempotency(
            actor_id="coach-12345678",
            client_id="client-12345678",
            operation=MemoryOperation.GENERATE_PROPOSALS,
            idempotency_key="k1",
            request_fingerprint="fp1",
        )
        self.assertEqual(ref, "e" * 64)

    def test_cas_approve(self) -> None:
        proposal = self._proposal()
        bundle = MemoryProposalBundle(
            client_id="client-12345678",
            through_week_number=1,
            source_week_revision_ids=("weekrev-12345678",),
            proposals=(proposal,),
            conflicts=(),
            proposal_count=1,
            conflict_count=0,
            requires_coach_review=True,
            bundle_fingerprint="f" * 64,
        )
        with self.repo.transaction():
            self.repo.insert_proposal_bundle(
                bundle=bundle,
                actor_id="coach-12345678",
                coach_id="coach-12345678",
                coaching_relationship_id="relationship-12345678",
            )
        mid = next(iter(self.repo._items))
        updated = self.repo.approve_proposed_memory(
            memory_id=mid,
            expected_version=1,
            approved_by="coach-12345678",
            approved_at=datetime(2026, 7, 18, tzinfo=timezone.utc),
            expires_at=None,
        )
        self.assertEqual(updated.status, MemoryProposalStatus.APPROVED.value)


class PostgresMemoryRepositoryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        if not _DB_URL:
            raise unittest.SkipTest("SUPABASE_DB_URL not set")

    def setUp(self) -> None:
        self.repo = PostgresProgramAgentV2MemoryRepository(_DB_URL)
        self.addCleanup(self._cleanup)

    def _cleanup(self) -> None:
        import psycopg

        with psycopg.connect(_DB_URL, autocommit=True) as conn:
            with conn.cursor() as cur:
                cur.execute("DELETE FROM program_agent_v2_memory_idempotency")
                cur.execute("DELETE FROM program_agent_v2_memory_events")
                cur.execute("DELETE FROM program_agent_v2_memory_evidence")
                cur.execute("DELETE FROM program_agent_v2_memory_items")

    def test_migration_tables_exist(self) -> None:
        import psycopg

        with psycopg.connect(_DB_URL, autocommit=True) as conn:
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename LIKE 'program_agent_v2_memory%'"
                )
                names = {r[0] for r in cur.fetchall()}
        self.assertIn("program_agent_v2_memory_items", names)
        self.assertIn("program_agent_v2_memory_evidence", names)
