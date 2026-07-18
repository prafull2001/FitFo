"""Program Agent V2 Step 13 — memory persistence repository."""

from __future__ import annotations

import copy
import json
import uuid
from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Callable, Iterator, Mapping, Protocol, runtime_checkable

from app.services.program_agent_v2_memory_contracts import (
    MemoryEventType,
    MemoryEvidenceObservation,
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
    fingerprint_memory_proposal,
)


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _deep_freeze_json(value: dict[str, Any]) -> dict[str, Any]:
    return json.loads(json.dumps(value, sort_keys=True, separators=(",", ":")))


def _deep_freeze_mapping(value: Mapping[str, Any] | None) -> dict[str, Any]:
    return _deep_freeze_json(dict(value or {}))


def _new_id() -> str:
    return str(uuid.uuid4())


MembershipChecker = Callable[[str, str], bool]


@dataclass(frozen=True)
class MemoryIdempotencyRecord:
    actor_id: str
    client_id: str
    operation: MemoryOperation
    idempotency_key: str
    request_fingerprint: str
    result_ref: str
    created_at: datetime


@dataclass
class MemoryEventRecord:
    id: str
    memory_item_id: str
    client_id: str
    program_id: str | None
    week_revision_id: str | None
    event_type: MemoryEventType
    actor_id: str
    actor_type: str
    safe_details_json: dict[str, Any]
    created_at: datetime


@dataclass
class MemoryEvidenceRow:
    id: str
    memory_item_id: str
    program_id: str
    week_revision_id: str
    compiled_results_fingerprint: str | None
    evidence_type: str
    workout_id: str | None
    slot_id: str | None
    exercise_id: str | None
    evidence_key: str
    evidence_json: dict[str, Any]
    evidence_fingerprint: str
    occurred_at: datetime
    created_at: datetime


@dataclass
class MemoryItemRow:
    id: str
    client_id: str
    coach_id: str | None
    coaching_relationship_id: str | None
    memory_type: str
    scope: str
    subject_type: str
    subject_key: str
    polarity: str
    confidence: str
    status: str
    canonical_value_json: dict[str, Any]
    summary: str
    proposal_fingerprint: str
    memory_version: int
    is_current: bool
    requires_coach_review: bool
    proposed_by: str
    proposed_at: datetime
    approved_by: str | None = None
    approved_at: datetime | None = None
    rejected_by: str | None = None
    rejected_at: datetime | None = None
    rejection_reason: str | None = None
    superseded_by: str | None = None
    superseded_at: datetime | None = None
    expires_at: datetime | None = None
    created_at: datetime = field(default_factory=_utcnow)
    updated_at: datetime = field(default_factory=_utcnow)
    evidence: tuple[MemoryEvidenceReference, ...] = ()


def row_to_memory_item(row: MemoryItemRow) -> MemoryItem:
    from app.services.program_agent_v2_memory_contracts import (
        MEMORY_ITEM_SCHEMA_VERSION,
        MemoryConfidence,
        MemoryPolarity,
        MemoryScope,
        MemorySubjectType,
        MemoryType,
    )

    return MemoryItem(
        schema_version=MEMORY_ITEM_SCHEMA_VERSION,
        memory_id=row.id,
        client_id=row.client_id,
        coach_id=row.coach_id,
        coaching_relationship_id=row.coaching_relationship_id,
        memory_type=MemoryType(row.memory_type),
        scope=MemoryScope(row.scope),
        subject_type=MemorySubjectType(row.subject_type),
        subject_key=row.subject_key,
        polarity=MemoryPolarity(row.polarity),
        confidence=MemoryConfidence(row.confidence),
        status=MemoryProposalStatus(row.status),
        canonical_value=dict(row.canonical_value_json),
        summary=row.summary,
        memory_version=row.memory_version,
        is_current=row.is_current,
        evidence=row.evidence,
        proposal_fingerprint=row.proposal_fingerprint,
        approved_by=row.approved_by,
        approved_at=row.approved_at,
        rejected_by=row.rejected_by,
        rejected_at=row.rejected_at,
        rejection_reason=row.rejection_reason,
        superseded_by=row.superseded_by,
        superseded_at=row.superseded_at,
        expires_at=row.expires_at,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


@runtime_checkable
class ProgramAgentV2MemoryRepository(Protocol):
    @property
    def in_transaction(self) -> bool: ...

    @contextmanager
    def transaction(self) -> Iterator[None]: ...

    def authorize_coach(self, *, coach_id: str, client_id: str) -> None: ...

    def resolve_idempotency(
        self,
        *,
        actor_id: str,
        client_id: str,
        operation: MemoryOperation,
        idempotency_key: str,
        request_fingerprint: str,
    ) -> str | None: ...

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
    ) -> None: ...

    def load_memory_item(self, memory_id: str, *, coach_id: str) -> MemoryItem: ...

    def list_proposals(self, *, client_id: str, coach_id: str) -> tuple[MemoryItem, ...]: ...

    def list_current_memories(
        self, *, client_id: str, coach_id: str | None = None, as_of: datetime | None = None
    ) -> tuple[MemoryItem, ...]: ...

    def load_bundle_by_fingerprint(self, bundle_fingerprint: str, *, client_id: str) -> MemoryProposalBundle | None: ...

    def insert_proposal_bundle(
        self,
        *,
        bundle: MemoryProposalBundle,
        actor_id: str,
        coach_id: str,
        coaching_relationship_id: str,
    ) -> MemoryProposalBundle: ...

    def compare_and_set_memory(
        self,
        *,
        memory_id: str,
        expected_version: int,
        expected_status: MemoryProposalStatus,
        updates: Mapping[str, Any],
    ) -> MemoryItemRow: ...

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
    ) -> MemoryEventRecord: ...

    def load_memory_row(self, memory_id: str) -> MemoryItemRow: ...

    def load_proposal_for_memory(self, memory_id: str) -> MemoryProposal | None: ...

    def approve_proposed_memory(
        self,
        *,
        memory_id: str,
        expected_version: int,
        approved_by: str,
        approved_at: datetime,
        expires_at: datetime | None,
    ) -> MemoryItemRow: ...

    def reject_proposed_memory(
        self,
        *,
        memory_id: str,
        expected_version: int,
        rejected_by: str,
        rejected_at: datetime,
        rejection_reason: str,
    ) -> MemoryItemRow: ...

    def supersede_current_memory(
        self,
        *,
        current_memory_id: str,
        expected_current_version: int,
        replacement_memory_id: str,
        superseded_at: datetime,
    ) -> MemoryItemRow: ...

    def mark_replacement_current(
        self,
        *,
        replacement_memory_id: str,
        expected_version: int,
    ) -> MemoryItemRow: ...

    def expire_current_memory(
        self,
        *,
        memory_id: str,
        expected_version: int,
        expired_at: datetime,
    ) -> MemoryItemRow: ...

    def store_coach_instruction_evidence(
        self,
        *,
        observation: MemoryEvidenceObservation,
        client_id: str,
        actor_id: str,
    ) -> None: ...

    def load_coach_instruction_evidence(self, evidence_fingerprint: str) -> MemoryEvidenceObservation | None: ...


class InMemoryProgramAgentV2MemoryRepository:
    """Test double — not for production."""

    def __init__(self, *, membership_checker: MembershipChecker | None = None) -> None:
        self._membership_checker = membership_checker
        self._items: dict[str, MemoryItemRow] = {}
        self._evidence: dict[str, list[MemoryEvidenceRow]] = {}
        self._events: list[MemoryEventRecord] = []
        self._idempotency: dict[tuple[str, str, str, str], MemoryIdempotencyRecord] = {}
        self._bundles: dict[str, MemoryProposalBundle] = {}
        self._bundle_by_ref: dict[str, MemoryProposalBundle] = {}
        self._bundle_by_ref: dict[str, MemoryProposalBundle] = {}
        self._proposal_by_memory: dict[str, MemoryProposal] = {}
        self._coach_instructions: dict[str, MemoryEvidenceObservation] = {}
        self._txn_depth = 0

    def _snapshot(self) -> dict[str, Any]:
        return {
            "items": copy.deepcopy(self._items),
            "evidence": copy.deepcopy(self._evidence),
            "events": copy.deepcopy(self._events),
            "idempotency": copy.deepcopy(self._idempotency),
            "bundles": copy.deepcopy(self._bundles),
            "bundle_by_ref": copy.deepcopy(self._bundle_by_ref),
            "proposal_by_memory": copy.deepcopy(self._proposal_by_memory),
            "coach_instructions": copy.deepcopy(self._coach_instructions),
        }

    def _restore(self, snap: dict[str, Any]) -> None:
        self._items = snap["items"]
        self._evidence = snap["evidence"]
        self._events = snap["events"]
        self._idempotency = snap["idempotency"]
        self._bundles = snap["bundles"]
        self._bundle_by_ref = snap["bundle_by_ref"]
        self._proposal_by_memory = snap["proposal_by_memory"]
        self._coach_instructions = snap["coach_instructions"]

    @property
    def in_transaction(self) -> bool:
        return self._txn_depth > 0

    @contextmanager
    def transaction(self) -> Iterator[None]:
        if self._txn_depth == 0:
            snap = self._snapshot()
            self._txn_depth += 1
            try:
                yield
            except Exception:
                self._restore(snap)
                raise
            finally:
                self._txn_depth -= 1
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
        key = (actor_id, client_id, operation.value, idempotency_key)
        rec = self._idempotency.get(key)
        if rec is None:
            return None
        if rec.request_fingerprint != request_fingerprint:
            raise ProgramAgentV2MemoryIdempotencyConflictError("idempotency key reused with different request")
        return rec.result_ref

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
        key = (actor_id, client_id, operation.value, idempotency_key)
        if key in self._idempotency and self._idempotency[key].request_fingerprint != request_fingerprint:
            raise ProgramAgentV2MemoryIdempotencyConflictError("idempotency key reused with different request")
        if bundle_json is not None:
            self._bundle_by_ref[result_ref] = MemoryProposalBundle.model_validate(bundle_json)
        self._idempotency[key] = MemoryIdempotencyRecord(
            actor_id=actor_id,
            client_id=client_id,
            operation=operation,
            idempotency_key=idempotency_key,
            request_fingerprint=request_fingerprint,
            result_ref=result_ref,
            created_at=_utcnow(),
        )

    def _attach_evidence(self, row: MemoryItemRow) -> MemoryItemRow:
        ev_rows = self._evidence.get(row.id, [])
        refs = tuple(
            MemoryEvidenceReference(
                evidence_type=MemoryEvidenceType(e.evidence_type),
                program_id=e.program_id,
                week_revision_id=e.week_revision_id,
                compiled_results_fingerprint=e.compiled_results_fingerprint,
                workout_id=e.workout_id,
                slot_id=e.slot_id,
                exercise_id=e.exercise_id,
                evidence_key=e.evidence_key,
                evidence_fingerprint=e.evidence_fingerprint,
                occurred_at=e.occurred_at,
            )
            for e in sorted(ev_rows, key=lambda x: x.evidence_key)
        )
        row.evidence = refs
        return row

    def load_memory_row(self, memory_id: str) -> MemoryItemRow:
        row = self._items.get(memory_id)
        if row is None:
            raise ProgramAgentV2MemoryNotFoundError("memory not found")
        return self._attach_evidence(copy.deepcopy(row))

    def load_memory_item(self, memory_id: str, *, coach_id: str) -> MemoryItem:
        row = self.load_memory_row(memory_id)
        self.authorize_coach(coach_id=coach_id, client_id=row.client_id)
        return row_to_memory_item(row)

    def list_proposals(self, *, client_id: str, coach_id: str) -> tuple[MemoryItem, ...]:
        self.authorize_coach(coach_id=coach_id, client_id=client_id)
        rows = [
            self._attach_evidence(copy.deepcopy(r))
            for r in self._items.values()
            if r.client_id == client_id and r.status == MemoryProposalStatus.PROPOSED.value
        ]
        rows.sort(key=lambda r: r.proposed_at)
        return tuple(row_to_memory_item(r) for r in rows)

    def list_current_memories(
        self, *, client_id: str, coach_id: str | None = None, as_of: datetime | None = None
    ) -> tuple[MemoryItem, ...]:
        if coach_id:
            self.authorize_coach(coach_id=coach_id, client_id=client_id)
        now = as_of or _utcnow()
        rows = []
        for r in self._items.values():
            if r.client_id != client_id or not r.is_current:
                continue
            if r.status != MemoryProposalStatus.APPROVED.value:
                continue
            if r.expires_at and r.expires_at <= now:
                continue
            rows.append(self._attach_evidence(copy.deepcopy(r)))
        rows.sort(key=lambda r: (r.memory_type, r.subject_key))
        return tuple(row_to_memory_item(r) for r in rows)

    def load_bundle_by_fingerprint(self, bundle_fingerprint: str, *, client_id: str) -> MemoryProposalBundle | None:
        bundle = self._bundles.get(bundle_fingerprint) or self._bundle_by_ref.get(bundle_fingerprint)
        if bundle is None or bundle.client_id != client_id:
            return None
        return bundle

    def insert_proposal_bundle(
        self,
        *,
        bundle: MemoryProposalBundle,
        actor_id: str,
        coach_id: str,
        coaching_relationship_id: str,
    ) -> MemoryProposalBundle:
        if bundle.bundle_fingerprint in self._bundles:
            return self._bundles[bundle.bundle_fingerprint]
        self._bundles[bundle.bundle_fingerprint] = bundle
        for proposal in bundle.proposals:
            mid = _new_id()
            row = MemoryItemRow(
                id=mid,
                client_id=bundle.client_id,
                coach_id=coach_id,
                coaching_relationship_id=coaching_relationship_id,
                memory_type=proposal.memory_type.value,
                scope=proposal.scope.value,
                subject_type=proposal.subject_type.value,
                subject_key=proposal.subject_key,
                polarity=proposal.polarity.value,
                confidence=proposal.confidence.value,
                status=MemoryProposalStatus.PROPOSED.value,
                canonical_value_json=_deep_freeze_json(dict(proposal.canonical_value)),
                summary=proposal.summary,
                proposal_fingerprint=proposal.proposal_fingerprint,
                memory_version=1,
                is_current=True,
                requires_coach_review=True,
                proposed_by=actor_id,
                proposed_at=proposal.proposed_at,
            )
            self._items[mid] = row
            self._proposal_by_memory[mid] = proposal
            ev_rows: list[MemoryEvidenceRow] = []
            for ref in proposal.evidence:
                ev_rows.append(
                    MemoryEvidenceRow(
                        id=_new_id(),
                        memory_item_id=mid,
                        program_id=ref.program_id,
                        week_revision_id=ref.week_revision_id,
                        compiled_results_fingerprint=ref.compiled_results_fingerprint,
                        evidence_type=ref.evidence_type.value,
                        workout_id=ref.workout_id,
                        slot_id=ref.slot_id,
                        exercise_id=ref.exercise_id,
                        evidence_key=ref.evidence_key,
                        evidence_json=_deep_freeze_json(
                            {
                                "evidence_type": ref.evidence_type.value,
                                "evidence_key": ref.evidence_key,
                                "exercise_id": ref.exercise_id,
                                "workout_id": ref.workout_id,
                                "slot_id": ref.slot_id,
                                "compiled_results_fingerprint": ref.compiled_results_fingerprint,
                            }
                        ),
                        evidence_fingerprint=ref.evidence_fingerprint,
                        occurred_at=ref.occurred_at,
                        created_at=_utcnow(),
                    )
                )
            self._evidence[mid] = ev_rows
            self.insert_event(
                memory_item_id=mid,
                client_id=bundle.client_id,
                program_id=None,
                week_revision_id=None,
                event_type=MemoryEventType.MEMORY_PROPOSED,
                actor_id=actor_id,
                actor_type="coach",
                safe_details_json=_deep_freeze_json({"proposal_fingerprint": proposal.proposal_fingerprint}),
            )
            self.insert_event(
                memory_item_id=mid,
                client_id=bundle.client_id,
                program_id=None,
                week_revision_id=None,
                event_type=MemoryEventType.MEMORY_EVIDENCE_ADDED,
                actor_id=actor_id,
                actor_type="coach",
                safe_details_json=_deep_freeze_json({"evidence_count": len(ev_rows)}),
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
        row = self._items.get(memory_id)
        if row is None:
            raise ProgramAgentV2MemoryNotFoundError("memory not found")
        if row.memory_version != expected_version or row.status != MemoryProposalStatus.PROPOSED.value:
            raise ProgramAgentV2MemoryConcurrencyError("memory version or status mismatch")
        row.status = MemoryProposalStatus.APPROVED.value
        row.approved_by = approved_by
        row.approved_at = approved_at
        row.expires_at = expires_at
        row.memory_version += 1
        row.updated_at = _utcnow()
        return self._attach_evidence(copy.deepcopy(row))

    def reject_proposed_memory(
        self,
        *,
        memory_id: str,
        expected_version: int,
        rejected_by: str,
        rejected_at: datetime,
        rejection_reason: str,
    ) -> MemoryItemRow:
        row = self._items.get(memory_id)
        if row is None:
            raise ProgramAgentV2MemoryNotFoundError("memory not found")
        if row.memory_version != expected_version or row.status != MemoryProposalStatus.PROPOSED.value:
            raise ProgramAgentV2MemoryConcurrencyError("memory version or status mismatch")
        row.status = MemoryProposalStatus.REJECTED.value
        row.rejected_by = rejected_by
        row.rejected_at = rejected_at
        row.rejection_reason = rejection_reason
        row.is_current = False
        row.memory_version += 1
        row.updated_at = _utcnow()
        return self._attach_evidence(copy.deepcopy(row))

    def supersede_current_memory(
        self,
        *,
        current_memory_id: str,
        expected_current_version: int,
        replacement_memory_id: str,
        superseded_at: datetime,
    ) -> MemoryItemRow:
        row = self._items.get(current_memory_id)
        if row is None:
            raise ProgramAgentV2MemoryNotFoundError("memory not found")
        if row.memory_version != expected_current_version or row.status != MemoryProposalStatus.APPROVED.value:
            raise ProgramAgentV2MemoryConcurrencyError("memory version or status mismatch")
        row.status = MemoryProposalStatus.SUPERSEDED.value
        row.superseded_by = replacement_memory_id
        row.superseded_at = superseded_at
        row.is_current = False
        row.memory_version += 1
        row.updated_at = _utcnow()
        return self._attach_evidence(copy.deepcopy(row))

    def mark_replacement_current(
        self,
        *,
        replacement_memory_id: str,
        expected_version: int,
    ) -> MemoryItemRow:
        row = self._items.get(replacement_memory_id)
        if row is None:
            raise ProgramAgentV2MemoryNotFoundError("memory not found")
        if row.memory_version != expected_version or row.status != MemoryProposalStatus.APPROVED.value:
            raise ProgramAgentV2MemoryConcurrencyError("memory version or status mismatch")
        row.is_current = True
        row.updated_at = _utcnow()
        return self._attach_evidence(copy.deepcopy(row))

    def expire_current_memory(
        self,
        *,
        memory_id: str,
        expected_version: int,
        expired_at: datetime,
    ) -> MemoryItemRow:
        row = self._items.get(memory_id)
        if row is None:
            raise ProgramAgentV2MemoryNotFoundError("memory not found")
        if row.memory_version != expected_version or row.status != MemoryProposalStatus.APPROVED.value:
            raise ProgramAgentV2MemoryConcurrencyError("memory version or status mismatch")
        row.status = MemoryProposalStatus.EXPIRED.value
        row.is_current = False
        row.expires_at = expired_at
        row.memory_version += 1
        row.updated_at = _utcnow()
        return self._attach_evidence(copy.deepcopy(row))

    def store_coach_instruction_evidence(
        self,
        *,
        observation: MemoryEvidenceObservation,
        client_id: str,
        actor_id: str,
    ) -> None:
        from app.services.program_agent_v2_memory_contracts import fingerprint_memory_evidence

        fp = fingerprint_memory_evidence(observation)
        self._coach_instructions[fp] = observation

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
        row = self._items.get(memory_id)
        if row is None:
            raise ProgramAgentV2MemoryNotFoundError("memory not found")
        if row.memory_version != expected_version or row.status != expected_status.value:
            raise ProgramAgentV2MemoryConcurrencyError("memory version or status mismatch")
        for k, v in updates.items():
            setattr(row, k, v)
        row.updated_at = _utcnow()
        return self._attach_evidence(copy.deepcopy(row))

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
        rec = MemoryEventRecord(
            id=_new_id(),
            memory_item_id=memory_item_id,
            client_id=client_id,
            program_id=program_id,
            week_revision_id=week_revision_id,
            event_type=event_type,
            actor_id=actor_id,
            actor_type=actor_type,
            safe_details_json=_deep_freeze_mapping(safe_details_json),
            created_at=_utcnow(),
        )
        self._events.append(rec)
        return rec


__all__ = [
    "InMemoryProgramAgentV2MemoryRepository",
    "MemoryEventRecord",
    "MemoryEvidenceRow",
    "MemoryIdempotencyRecord",
    "MemoryItemRow",
    "ProgramAgentV2MemoryRepository",
    "row_to_memory_item",
]
