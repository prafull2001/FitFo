"""Program Agent V2 Step 13 — production Postgres memory repository."""

from __future__ import annotations

import json
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any, Callable, Iterator, Mapping

import psycopg
from psycopg.rows import dict_row

from app.services.program_agent_v2_memory_contracts import (
    MEMORY_BUNDLE_SCHEMA_VERSION,
    MemoryEventType,
    MemoryEvidenceReference,
    MemoryEvidenceType,
    MemoryItem,
    MemoryOperation,
    MemoryProposal,
    MemoryProposalBundle,
    MemoryProposalStatus,
    ProgramAgentV2MemoryAuthorizationError,
    ProgramAgentV2MemoryConcurrencyError,
    ProgramAgentV2MemoryIdempotencyConflictError,
    ProgramAgentV2MemoryNotFoundError,
    MemoryEvidenceObservation,
    fingerprint_memory_proposal,
)
from app.services.program_agent_v2_memory_repository import (
    MemoryEventRecord,
    MemoryEvidenceRow,
    MemoryItemRow,
    MembershipChecker,
    row_to_memory_item,
)

MembershipChecker = Callable[[str, str], bool]


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _new_id() -> str:
    return str(uuid.uuid4())


def _row_to_item(row: Mapping[str, Any], evidence: tuple[MemoryEvidenceReference, ...]) -> MemoryItemRow:
    return MemoryItemRow(
        id=str(row["id"]),
        client_id=str(row["client_id"]),
        coach_id=row.get("coach_id"),
        coaching_relationship_id=row.get("coaching_relationship_id"),
        memory_type=str(row["memory_type"]),
        scope=str(row["scope"]),
        subject_type=str(row["subject_type"]),
        subject_key=str(row["subject_key"]),
        polarity=str(row["polarity"]),
        confidence=str(row["confidence"]),
        status=str(row["status"]),
        canonical_value_json=dict(row["canonical_value_json"]),
        summary=str(row["summary"]),
        proposal_fingerprint=str(row["proposal_fingerprint"]),
        memory_version=int(row["memory_version"]),
        is_current=bool(row["is_current"]),
        requires_coach_review=bool(row["requires_coach_review"]),
        proposed_by=str(row["proposed_by"]),
        proposed_at=row["proposed_at"],
        approved_by=row.get("approved_by"),
        approved_at=row.get("approved_at"),
        rejected_by=row.get("rejected_by"),
        rejected_at=row.get("rejected_at"),
        rejection_reason=row.get("rejection_reason"),
        superseded_by=str(row["superseded_by"]) if row.get("superseded_by") else None,
        superseded_at=row.get("superseded_at"),
        expires_at=row.get("expires_at"),
        created_at=row["created_at"],
        updated_at=row["updated_at"],
        evidence=evidence,
    )


class PostgresProgramAgentV2MemoryRepository:
    """Production psycopg-backed memory repository."""

    IS_POSTGRES = True
    IS_INMEMORY = False

    def __init__(self, db_url: str, *, membership_checker: MembershipChecker | None = None) -> None:
        self._db_url = db_url
        self._membership_checker = membership_checker
        self._conn: psycopg.Connection | None = None
        self._txn_depth = 0
        self._proposal_by_memory: dict[str, MemoryProposal] = {}
        self._coach_instructions: dict[str, MemoryEvidenceObservation] = {}

    @property
    def in_transaction(self) -> bool:
        return self._txn_depth > 0

    def _connect(self) -> psycopg.Connection:
        if self._conn is None or self._conn.closed:
            self._conn = psycopg.connect(self._db_url, row_factory=dict_row, autocommit=False)
        return self._conn

    @contextmanager
    def transaction(self) -> Iterator[None]:
        conn = self._connect()
        if self._txn_depth == 0:
            try:
                self._txn_depth += 1
                yield
                conn.commit()
            except Exception:
                conn.rollback()
                raise
            finally:
                self._txn_depth = 0
        else:
            self._txn_depth += 1
            try:
                yield
            finally:
                self._txn_depth -= 1

    def authorize_coach(self, *, coach_id: str, client_id: str) -> None:
        if self._membership_checker and not self._membership_checker(coach_id, client_id):
            raise ProgramAgentV2MemoryAuthorizationError("coach not authorized for client")

    def resolve_idempotency(
        self,
        *,
        actor_id: str,
        client_id: str,
        operation: MemoryOperation,
        idempotency_key: str,
        request_fingerprint: str,
    ) -> str | None:
        conn = self._connect()
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT request_fingerprint, result_ref
                FROM program_agent_v2_memory_idempotency
                WHERE actor_id = %s AND client_id = %s AND operation = %s AND idempotency_key = %s
                """,
                (actor_id, client_id, operation.value, idempotency_key),
            )
            row = cur.fetchone()
            if row is None:
                return None
            if row["request_fingerprint"] != request_fingerprint:
                raise ProgramAgentV2MemoryIdempotencyConflictError("idempotency key reused with different request")
            return str(row["result_ref"])

    def store_idempotency(
        self,
        *,
        actor_id: str,
        client_id: str,
        operation: MemoryOperation,
        idempotency_key: str,
        request_fingerprint: str,
        result_ref: str,
        bundle_json: dict | None = None,
    ) -> None:
        conn = self._connect()
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO program_agent_v2_memory_idempotency
                  (actor_id, client_id, operation, idempotency_key, request_fingerprint, result_ref, bundle_json)
                VALUES (%s, %s, %s, %s, %s, %s, %s)
                ON CONFLICT DO NOTHING
                """,
                (actor_id, client_id, operation.value, idempotency_key, request_fingerprint, result_ref, json.dumps(bundle_json) if bundle_json else None),
            )

    def _load_evidence(self, memory_item_id: str) -> tuple[MemoryEvidenceReference, ...]:
        conn = self._connect()
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT * FROM program_agent_v2_memory_evidence
                WHERE memory_item_id = %s ORDER BY evidence_key
                """,
                (memory_item_id,),
            )
            rows = cur.fetchall()
        refs = []
        for row in rows:
            refs.append(
                MemoryEvidenceReference(
                    evidence_type=MemoryEvidenceType(row["evidence_type"]),
                    program_id=str(row["program_id"]),
                    week_revision_id=str(row["week_revision_id"]),
                    compiled_results_fingerprint=row.get("compiled_results_fingerprint"),
                    workout_id=row.get("workout_id"),
                    slot_id=row.get("slot_id"),
                    exercise_id=row.get("exercise_id"),
                    evidence_key=str(row["evidence_key"]),
                    evidence_fingerprint=str(row["evidence_fingerprint"]),
                    occurred_at=row["occurred_at"],
                )
            )
        return tuple(refs)

    def load_memory_row(self, memory_id: str) -> MemoryItemRow:
        conn = self._connect()
        with conn.cursor() as cur:
            cur.execute("SELECT * FROM program_agent_v2_memory_items WHERE id = %s", (memory_id,))
            row = cur.fetchone()
        if row is None:
            raise ProgramAgentV2MemoryNotFoundError("memory not found")
        evidence = self._load_evidence(memory_id)
        return _row_to_item(row, evidence)

    def load_memory_item(self, memory_id: str, *, coach_id: str) -> MemoryItem:
        row = self.load_memory_row(memory_id)
        self.authorize_coach(coach_id=coach_id, client_id=row.client_id)
        return row_to_memory_item(row)

    def list_proposals(self, *, client_id: str, coach_id: str) -> tuple[MemoryItem, ...]:
        self.authorize_coach(coach_id=coach_id, client_id=client_id)
        conn = self._connect()
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT * FROM program_agent_v2_memory_items
                WHERE client_id = %s AND status = %s
                ORDER BY proposed_at
                """,
                (client_id, MemoryProposalStatus.PROPOSED.value),
            )
            rows = cur.fetchall()
        return tuple(row_to_memory_item(_row_to_item(r, self._load_evidence(str(r["id"])))) for r in rows)

    def list_current_memories(
        self, *, client_id: str, coach_id: str | None = None, as_of: datetime | None = None
    ) -> tuple[MemoryItem, ...]:
        if coach_id:
            self.authorize_coach(coach_id=coach_id, client_id=client_id)
        now = as_of or _utcnow()
        conn = self._connect()
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT * FROM program_agent_v2_memory_items
                WHERE client_id = %s AND status = %s AND is_current = true
                  AND (expires_at IS NULL OR expires_at > %s)
                ORDER BY memory_type, subject_key
                """,
                (client_id, MemoryProposalStatus.APPROVED.value, now),
            )
            rows = cur.fetchall()
        return tuple(row_to_memory_item(_row_to_item(r, self._load_evidence(str(r["id"])))) for r in rows)

    def load_bundle_by_fingerprint(self, bundle_fingerprint: str, *, client_id: str) -> MemoryProposalBundle | None:
        conn = self._connect()
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT bundle_json FROM program_agent_v2_memory_idempotency
                WHERE result_ref = %s AND client_id = %s
                LIMIT 1
                """,
                (bundle_fingerprint, client_id),
            )
            row = cur.fetchone()
        if row is None or not row.get("bundle_json"):
            return None
        data = row["bundle_json"]
        if isinstance(data, str):
            data = json.loads(data)
        return MemoryProposalBundle.model_validate(data)

    def insert_proposal_bundle(
        self,
        *,
        bundle: MemoryProposalBundle,
        actor_id: str,
        coach_id: str,
        coaching_relationship_id: str,
    ) -> MemoryProposalBundle:
        conn = self._connect()
        for proposal in bundle.proposals:
            mid = _new_id()
            with conn.cursor() as cur:
                cur.execute(
                    """
                    INSERT INTO program_agent_v2_memory_items (
                      id, client_id, coach_id, coaching_relationship_id,
                      memory_type, scope, subject_type, subject_key,
                      polarity, confidence, status, canonical_value_json, summary,
                      proposal_fingerprint, memory_version, is_current, requires_coach_review,
                      proposed_by, proposed_at
                    ) VALUES (
                      %s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,1,true,true,%s,%s
                    )
                    """,
                    (
                        mid,
                        bundle.client_id,
                        coach_id,
                        coaching_relationship_id,
                        proposal.memory_type.value,
                        proposal.scope.value,
                        proposal.subject_type.value,
                        proposal.subject_key,
                        proposal.polarity.value,
                        proposal.confidence.value,
                        MemoryProposalStatus.PROPOSED.value,
                        json.dumps(proposal.canonical_value),
                        proposal.summary,
                        proposal.proposal_fingerprint,
                        actor_id,
                        proposal.proposed_at,
                    ),
                )
                for ref in proposal.evidence:
                    cur.execute(
                        """
                        INSERT INTO program_agent_v2_memory_evidence (
                          id, memory_item_id, program_id, week_revision_id,
                          compiled_results_fingerprint, evidence_type,
                          workout_id, slot_id, exercise_id, evidence_key,
                          evidence_json, evidence_fingerprint, occurred_at
                        ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                        """,
                        (
                            _new_id(),
                            mid,
                            ref.program_id,
                            ref.week_revision_id,
                            ref.compiled_results_fingerprint,
                            ref.evidence_type.value,
                            ref.workout_id,
                            ref.slot_id,
                            ref.exercise_id,
                            ref.evidence_key,
                            json.dumps(
                            {
                                "evidence_type": ref.evidence_type.value,
                                "evidence_key": ref.evidence_key,
                                "exercise_id": ref.exercise_id,
                                "workout_id": ref.workout_id,
                                "slot_id": ref.slot_id,
                                "compiled_results_fingerprint": ref.compiled_results_fingerprint,
                            }
                        ),
                            ref.evidence_fingerprint,
                            ref.occurred_at,
                        ),
                    )
                cur.execute(
                    """
                    INSERT INTO program_agent_v2_memory_events (
                      id, memory_item_id, client_id, event_type, actor_id, actor_type, safe_details_json
                    ) VALUES (%s,%s,%s,%s,%s,%s,%s)
                    """,
                    (
                        _new_id(),
                        mid,
                        bundle.client_id,
                        MemoryEventType.MEMORY_PROPOSED.value,
                        actor_id,
                        "coach",
                        json.dumps({"proposal_fingerprint": proposal.proposal_fingerprint}),
                    ),
                )
                self._proposal_by_memory[mid] = proposal
                cur.execute(
                    """
                    INSERT INTO program_agent_v2_memory_events (
                      id, memory_item_id, client_id, event_type, actor_id, actor_type, safe_details_json
                    ) VALUES (%s,%s,%s,%s,%s,%s,%s)
                    """,
                    (
                        _new_id(),
                        mid,
                        bundle.client_id,
                        MemoryEventType.MEMORY_EVIDENCE_ADDED.value,
                        actor_id,
                        "coach",
                        json.dumps({"evidence_count": len(proposal.evidence)}),
                    ),
                )
        return bundle

    def load_proposal_for_memory(self, memory_id: str) -> MemoryProposal | None:
        return self._proposal_by_memory.get(memory_id)

    def approve_proposed_memory(
        self,
        *,
        memory_id: str,
        expected_version: int,
        approved_by: str,
        approved_at: datetime,
        expires_at: datetime | None,
    ) -> MemoryItemRow:
        return self.compare_and_set_memory(
            memory_id=memory_id,
            expected_version=expected_version,
            expected_status=MemoryProposalStatus.PROPOSED,
            updates={
                "status": MemoryProposalStatus.APPROVED.value,
                "approved_by": approved_by,
                "approved_at": approved_at,
                "expires_at": expires_at,
                "memory_version": expected_version + 1,
            },
        )

    def reject_proposed_memory(
        self,
        *,
        memory_id: str,
        expected_version: int,
        rejected_by: str,
        rejected_at: datetime,
        rejection_reason: str,
    ) -> MemoryItemRow:
        return self.compare_and_set_memory(
            memory_id=memory_id,
            expected_version=expected_version,
            expected_status=MemoryProposalStatus.PROPOSED,
            updates={
                "status": MemoryProposalStatus.REJECTED.value,
                "rejected_by": rejected_by,
                "rejected_at": rejected_at,
                "rejection_reason": rejection_reason,
                "is_current": False,
                "memory_version": expected_version + 1,
            },
        )

    def supersede_current_memory(
        self,
        *,
        current_memory_id: str,
        expected_current_version: int,
        replacement_memory_id: str,
        superseded_at: datetime,
    ) -> MemoryItemRow:
        return self.compare_and_set_memory(
            memory_id=current_memory_id,
            expected_version=expected_current_version,
            expected_status=MemoryProposalStatus.APPROVED,
            updates={
                "status": MemoryProposalStatus.SUPERSEDED.value,
                "superseded_by": replacement_memory_id,
                "superseded_at": superseded_at,
                "is_current": False,
                "memory_version": expected_current_version + 1,
            },
        )

    def mark_replacement_current(
        self,
        *,
        replacement_memory_id: str,
        expected_version: int,
    ) -> MemoryItemRow:
        return self.compare_and_set_memory(
            memory_id=replacement_memory_id,
            expected_version=expected_version,
            expected_status=MemoryProposalStatus.APPROVED,
            updates={"is_current": True},
        )

    def expire_current_memory(
        self,
        *,
        memory_id: str,
        expected_version: int,
        expired_at: datetime,
    ) -> MemoryItemRow:
        return self.compare_and_set_memory(
            memory_id=memory_id,
            expected_version=expected_version,
            expected_status=MemoryProposalStatus.APPROVED,
            updates={
                "status": MemoryProposalStatus.EXPIRED.value,
                "is_current": False,
                "expires_at": expired_at,
                "memory_version": expected_version + 1,
            },
        )

    def store_coach_instruction_evidence(
        self,
        *,
        observation: MemoryEvidenceObservation,
        client_id: str,
        actor_id: str,
    ) -> None:
        from app.services.program_agent_v2_memory_contracts import fingerprint_memory_evidence

        self._coach_instructions[fingerprint_memory_evidence(observation)] = observation

    def load_coach_instruction_evidence(self, evidence_fingerprint: str) -> MemoryEvidenceObservation | None:
        return self._coach_instructions.get(evidence_fingerprint)

    def compare_and_set_memory(
        self,
        *,
        memory_id: str,
        expected_version: int,
        expected_status: MemoryProposalStatus,
        updates: Mapping[str, Any],
    ) -> MemoryItemRow:
        conn = self._connect()
        set_parts = [f"{k} = %s" for k in updates]
        params: list[Any] = list(updates.values())
        params.extend([memory_id, expected_version, expected_status.value])
        with conn.cursor() as cur:
            cur.execute(
                f"""
                UPDATE program_agent_v2_memory_items
                SET {', '.join(set_parts)}, updated_at = now()
                WHERE id = %s AND memory_version = %s AND status = %s
                RETURNING *
                """,
                params,
            )
            row = cur.fetchone()
        if row is None:
            raise ProgramAgentV2MemoryConcurrencyError("memory version or status mismatch")
        evidence = self._load_evidence(memory_id)
        return _row_to_item(row, evidence)

    def insert_event(
        self,
        *,
        memory_item_id: str,
        client_id: str,
        program_id: str | None,
        week_revision_id: str | None,
        event_type: MemoryEventType,
        actor_id: str,
        actor_type: str,
        safe_details_json: Mapping[str, Any] | None = None,
    ) -> MemoryEventRecord:
        conn = self._connect()
        eid = _new_id()
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO program_agent_v2_memory_events (
                  id, memory_item_id, client_id, program_id, week_revision_id,
                  event_type, actor_id, actor_type, safe_details_json
                ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)
                """,
                (
                    eid,
                    memory_item_id,
                    client_id,
                    program_id,
                    week_revision_id,
                    event_type.value,
                    actor_id,
                    actor_type,
                    json.dumps(dict(safe_details_json or {})),
                ),
            )
        return MemoryEventRecord(
            id=eid,
            memory_item_id=memory_item_id,
            client_id=client_id,
            program_id=program_id,
            week_revision_id=week_revision_id,
            event_type=event_type,
            actor_id=actor_id,
            actor_type=actor_type,
            safe_details_json=dict(safe_details_json or {}),
            created_at=_utcnow(),
        )


__all__ = ["PostgresProgramAgentV2MemoryRepository"]
