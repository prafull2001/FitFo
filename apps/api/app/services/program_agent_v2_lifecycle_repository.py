"""Program Agent V2 Step 12 — lifecycle persistence repository."""

from __future__ import annotations

import copy
import uuid
from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Callable, Iterator, Mapping, Protocol, runtime_checkable

from app.services.program_agent_v2_lifecycle_contracts import (
    GenerationRunStatus,
    LifecycleActorType,
    LifecycleEventType,
    LifecycleOperation,
    ProgramAgentV2LifecycleArtifactMismatchError,
    ProgramAgentV2LifecycleAuthorizationError,
    ProgramAgentV2LifecycleConcurrencyError,
    ProgramAgentV2LifecycleGenerationInProgressError,
    ProgramAgentV2LifecycleIdempotencyConflictError,
    ProgramAgentV2LifecycleNotFoundError,
    ProgramAgentV2LifecycleStateTransitionError,
    ProgramAgentV2LifecycleValidationError,
    ProgramLifecycleRecord,
    ProgramLifecycleStatus,
    ProgramWeekArtifactRecord,
    ProgramWeekLifecycleStatus,
    ProgramWeekOrigin,
    ProgramWeekRevisionSummary,
    week_revision_summary_to_dict,
)


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _new_id() -> str:
    return str(uuid.uuid4())


@dataclass(frozen=True)
class IdempotencyRecord:
    actor_id: str
    program_id: str
    operation: LifecycleOperation
    idempotency_key: str
    request_fingerprint: str
    result_ref: str
    created_at: datetime


@dataclass
class GenerationRunRecord:
    id: str
    program_id: str
    source_week_revision_id: str
    target_week_number: int
    source_program_fingerprint: str
    source_compiled_results_fingerprint: str
    idempotency_key: str
    status: GenerationRunStatus
    started_by: str
    started_at: datetime
    completed_at: datetime | None = None
    failed_at: datetime | None = None
    safe_error_code: str | None = None
    staged_week_revision_id: str | None = None


@dataclass
class LifecycleEventRecord:
    id: str
    program_id: str
    week_revision_id: str | None
    generation_run_id: str | None
    event_type: LifecycleEventType
    actor_id: str
    actor_type: LifecycleActorType
    idempotency_key: str | None
    previous_status: str | None
    new_status: str | None
    safe_details_json: dict[str, Any]
    created_at: datetime


@dataclass
class ProgramRow:
    id: str
    client_id: str
    coach_id: str
    coaching_relationship_id: str
    lifecycle_status: ProgramLifecycleStatus
    current_active_week_number: int | None
    latest_staged_week_number: int
    initial_context_json: dict[str, Any]
    initial_context_fingerprint: str
    lock_version: int
    created_at: datetime
    updated_at: datetime
    completed_at: datetime | None = None
    archived_at: datetime | None = None


@dataclass
class WeekRevisionRow:
    id: str
    program_id: str
    week_number: int
    revision_number: int
    lifecycle_status: ProgramWeekLifecycleStatus
    origin: ProgramWeekOrigin
    artifact_schema_version: str
    artifact_json: dict[str, Any]
    artifact_fingerprint: str
    source_week_revision_id: str | None
    source_program_fingerprint: str
    source_compiled_results_fingerprint: str | None
    adaptation_prompt_version: str | None
    requires_coach_review: bool
    review_reasons_json: tuple[str, ...]
    is_current_revision: bool
    approved_by: str | None
    approved_at: datetime | None
    rejected_by: str | None
    rejected_at: datetime | None
    rejection_reason: str | None
    activated_at: datetime | None
    completed_at: datetime | None
    superseded_at: datetime | None
    created_by: str
    created_at: datetime
    updated_at: datetime


@runtime_checkable
class ProgramAgentV2LifecycleRepository(Protocol):
    @property
    def in_transaction(self) -> bool: ...

    @contextmanager
    def transaction(self) -> Iterator[None]: ...

    def create_program(
        self,
        *,
        client_id: str,
        coach_id: str,
        coaching_relationship_id: str,
        initial_context_json: Mapping[str, Any],
        initial_context_fingerprint: str,
        week_revision: Mapping[str, Any],
        actor_id: str,
        idempotency_key: str,
        request_fingerprint: str,
    ) -> ProgramLifecycleRecord: ...

    def load_lifecycle(
        self,
        program_id: str,
        *,
        coach_id: str | None = None,
        client_id: str | None = None,
        allow_team: bool = False,
    ) -> ProgramLifecycleRecord: ...

    def load_program_row(self, program_id: str) -> ProgramRow: ...

    def load_current_week_revision(
        self,
        program_id: str,
        week_number: int,
    ) -> WeekRevisionRow: ...

    def load_week_revision_by_id(self, week_revision_id: str) -> WeekRevisionRow: ...

    def load_artifact(
        self,
        week_revision_id: str,
        *,
        coach_id: str | None = None,
        client_id: str | None = None,
        allow_team: bool = False,
    ) -> ProgramWeekArtifactRecord: ...

    def compare_and_set_program(
        self,
        *,
        program_id: str,
        expected_lock_version: int,
        updates: Mapping[str, Any],
    ) -> ProgramRow: ...

    def approve_week_revision(
        self,
        week_revision_id: str,
        *,
        approved_by: str,
        approved_at: datetime,
    ) -> WeekRevisionRow: ...

    def reject_week_revision(
        self,
        week_revision_id: str,
        *,
        rejected_by: str,
        rejected_at: datetime,
        rejection_reason: str,
    ) -> WeekRevisionRow: ...

    def activate_week_revision(
        self,
        week_revision_id: str,
        *,
        activated_at: datetime,
    ) -> WeekRevisionRow: ...

    def complete_week_revision(
        self,
        week_revision_id: str,
        *,
        completed_at: datetime,
    ) -> WeekRevisionRow: ...

    def supersede_rejected_revision(
        self,
        week_revision_id: str,
        *,
        superseded_at: datetime,
    ) -> WeekRevisionRow: ...

    def insert_week_revision(
        self,
        *,
        program_id: str,
        week_number: int,
        revision_number: int,
        lifecycle_status: ProgramWeekLifecycleStatus,
        origin: ProgramWeekOrigin,
        artifact_schema_version: str,
        artifact_json: Mapping[str, Any],
        artifact_fingerprint: str,
        source_week_revision_id: str | None,
        source_program_fingerprint: str,
        source_compiled_results_fingerprint: str | None,
        adaptation_prompt_version: str | None,
        requires_coach_review: bool,
        review_reasons: tuple[str, ...],
        created_by: str,
        supersede_revision_ids: tuple[str, ...] = (),
    ) -> WeekRevisionRow: ...

    def resolve_idempotency(
        self,
        *,
        actor_id: str,
        program_id: str,
        operation: LifecycleOperation,
        idempotency_key: str,
        request_fingerprint: str,
    ) -> str | None: ...

    def store_idempotency(
        self,
        *,
        actor_id: str,
        program_id: str,
        operation: LifecycleOperation,
        idempotency_key: str,
        request_fingerprint: str,
        result_ref: str,
    ) -> None: ...

    def create_generation_run(
        self,
        *,
        program_id: str,
        source_week_revision_id: str,
        target_week_number: int,
        source_program_fingerprint: str,
        source_compiled_results_fingerprint: str,
        idempotency_key: str,
        started_by: str,
    ) -> GenerationRunRecord: ...

    def complete_generation_run(
        self,
        *,
        generation_run_id: str,
        staged_week_revision_id: str,
    ) -> GenerationRunRecord: ...

    def fail_generation_run(
        self,
        *,
        generation_run_id: str,
        safe_error_code: str,
    ) -> GenerationRunRecord: ...

    def supersede_generation_run(
        self,
        *,
        generation_run_id: str,
        safe_error_code: str,
    ) -> GenerationRunRecord: ...

    def find_completed_generation_run(
        self,
        *,
        program_id: str,
        source_week_revision_id: str,
        source_program_fingerprint: str,
        source_compiled_results_fingerprint: str,
        idempotency_key: str,
    ) -> GenerationRunRecord | None: ...

    def find_started_generation_run(
        self,
        *,
        program_id: str,
        source_week_revision_id: str,
        idempotency_key: str,
    ) -> GenerationRunRecord | None: ...

    def insert_event(
        self,
        *,
        program_id: str,
        week_revision_id: str | None,
        generation_run_id: str | None,
        event_type: LifecycleEventType,
        actor_id: str,
        actor_type: LifecycleActorType,
        idempotency_key: str | None,
        previous_status: str | None,
        new_status: str | None,
        safe_details_json: Mapping[str, Any] | None = None,
    ) -> LifecycleEventRecord: ...

    def list_events(self, program_id: str) -> tuple[LifecycleEventRecord, ...]: ...

    def summarize_week_revision(self, week_revision_id: str) -> ProgramWeekRevisionSummary: ...

    def assert_no_active_non_archived_program(self, coaching_relationship_id: str) -> None: ...

    def assert_no_target_week_conflict(
        self,
        program_id: str,
        target_week_number: int,
    ) -> None: ...

    def get_active_week_revision(self, program_id: str) -> WeekRevisionRow | None: ...


class InMemoryProgramAgentV2LifecycleRepository:
    """Primary testable repository with transactional semantics and CAS locking."""

    def __init__(
        self,
        *,
        membership_checker: Callable[[str, str], bool] | None = None,
    ) -> None:
        self._programs: dict[str, ProgramRow] = {}
        self._weeks: dict[str, WeekRevisionRow] = {}
        self._idempotency: dict[tuple[str, str, LifecycleOperation, str], IdempotencyRecord] = {}
        self._generation_runs: dict[str, GenerationRunRecord] = {}
        self._events: list[LifecycleEventRecord] = []
        self._txn_depth = 0
        self._snapshot: dict[str, Any] | None = None
        self._fail_next_event = False
        self._membership_checker = membership_checker

    @property
    def in_transaction(self) -> bool:
        return self._txn_depth > 0

    @contextmanager
    def transaction(self) -> Iterator[None]:
        if self._txn_depth == 0:
            self._snapshot = {
                "programs": copy.deepcopy(self._programs),
                "weeks": copy.deepcopy(self._weeks),
                "idempotency": copy.deepcopy(self._idempotency),
                "generation_runs": copy.deepcopy(self._generation_runs),
                "events": copy.deepcopy(self._events),
            }
        self._txn_depth += 1
        try:
            yield
            self._txn_depth -= 1
            if self._txn_depth == 0:
                self._snapshot = None
        except Exception:
            if self._snapshot is not None:
                self._programs = copy.deepcopy(self._snapshot["programs"])
                self._weeks = copy.deepcopy(self._snapshot["weeks"])
                self._idempotency = copy.deepcopy(self._snapshot["idempotency"])
                self._generation_runs = copy.deepcopy(self._snapshot["generation_runs"])
                self._events = copy.deepcopy(self._snapshot["events"])
            self._txn_depth = 0
            self._snapshot = None
            raise

    def set_fail_next_event(self, value: bool) -> None:
        self._fail_next_event = value

    def _authorize_program(
        self,
        row: ProgramRow,
        *,
        coach_id: str | None,
        client_id: str | None,
        allow_team: bool = False,
    ) -> None:
        _ = allow_team
        if coach_id is not None and row.coach_id == coach_id:
            return
        if client_id is not None and row.client_id == client_id:
            return
        if (
            coach_id is not None
            and self._membership_checker is not None
            and self._membership_checker(coach_id, row.client_id)
        ):
            return
        raise ProgramAgentV2LifecycleAuthorizationError("program access denied")

    def _summary(self, row: WeekRevisionRow) -> ProgramWeekRevisionSummary:
        return ProgramWeekRevisionSummary(
            week_revision_id=row.id,
            program_id=row.program_id,
            week_number=row.week_number,
            revision_number=row.revision_number,
            lifecycle_status=row.lifecycle_status,
            origin=row.origin,
            artifact_schema_version=row.artifact_schema_version,
            artifact_fingerprint=row.artifact_fingerprint,
            source_week_revision_id=row.source_week_revision_id,
            source_program_fingerprint=row.source_program_fingerprint,
            source_compiled_results_fingerprint=row.source_compiled_results_fingerprint,
            requires_coach_review=row.requires_coach_review,
            review_reasons=row.review_reasons_json,
            approved_by=row.approved_by,
            approved_at=row.approved_at,
            rejected_by=row.rejected_by,
            rejected_at=row.rejected_at,
            rejection_reason=row.rejection_reason,
            activated_at=row.activated_at,
            completed_at=row.completed_at,
            created_by=row.created_by,
            created_at=row.created_at,
            updated_at=row.updated_at,
        )

    def _lifecycle_record(self, program: ProgramRow) -> ProgramLifecycleRecord:
        weeks = tuple(
            self._summary(row)
            for row in sorted(
                self._weeks.values(),
                key=lambda w: (w.program_id, w.week_number, w.revision_number),
            )
            if row.program_id == program.id
        )
        return ProgramLifecycleRecord(
            program_id=program.id,
            client_id=program.client_id,
            coach_id=program.coach_id,
            coaching_relationship_id=program.coaching_relationship_id,
            lifecycle_status=program.lifecycle_status,
            current_active_week_number=program.current_active_week_number,
            latest_staged_week_number=program.latest_staged_week_number,
            lock_version=program.lock_version,
            weeks=weeks,
            created_at=program.created_at,
            updated_at=program.updated_at,
        )

    def assert_no_active_non_archived_program(self, coaching_relationship_id: str) -> None:
        for program in self._programs.values():
            if (
                program.coaching_relationship_id == coaching_relationship_id
                and program.archived_at is None
                and program.lifecycle_status != ProgramLifecycleStatus.ARCHIVED
            ):
                raise ProgramAgentV2LifecycleValidationError(
                    "active lifecycle already exists for relationship"
                )

    def assert_no_target_week_conflict(self, program_id: str, target_week_number: int) -> None:
        for row in self._weeks.values():
            if row.program_id != program_id or row.week_number != target_week_number:
                continue
            if not row.is_current_revision:
                continue
            if row.lifecycle_status in {
                ProgramWeekLifecycleStatus.PENDING_APPROVAL,
                ProgramWeekLifecycleStatus.APPROVED_LOCKED,
                ProgramWeekLifecycleStatus.ACTIVE,
                ProgramWeekLifecycleStatus.COMPLETED,
            }:
                raise ProgramAgentV2LifecycleStateTransitionError(
                    "target week revision already exists"
                )

    def resolve_idempotency(
        self,
        *,
        actor_id: str,
        program_id: str,
        operation: LifecycleOperation,
        idempotency_key: str,
        request_fingerprint: str,
    ) -> str | None:
        key = (actor_id, program_id, operation, idempotency_key)
        existing = self._idempotency.get(key)
        if existing is None:
            return None
        if existing.request_fingerprint != request_fingerprint:
            raise ProgramAgentV2LifecycleIdempotencyConflictError(
                "idempotency key reused with different request"
            )
        return existing.result_ref

    def store_idempotency(
        self,
        *,
        actor_id: str,
        program_id: str,
        operation: LifecycleOperation,
        idempotency_key: str,
        request_fingerprint: str,
        result_ref: str,
    ) -> None:
        key = (actor_id, program_id, operation, idempotency_key)
        self._idempotency[key] = IdempotencyRecord(
            actor_id=actor_id,
            program_id=program_id,
            operation=operation,
            idempotency_key=idempotency_key,
            request_fingerprint=request_fingerprint,
            result_ref=result_ref,
            created_at=_utcnow(),
        )

    def create_program(
        self,
        *,
        client_id: str,
        coach_id: str,
        coaching_relationship_id: str,
        initial_context_json: Mapping[str, Any],
        initial_context_fingerprint: str,
        week_revision: Mapping[str, Any],
        actor_id: str,
        idempotency_key: str,
        request_fingerprint: str,
    ) -> ProgramLifecycleRecord:
        existing = self.resolve_idempotency(
            actor_id=actor_id,
            program_id=coaching_relationship_id,
            operation=LifecycleOperation.CREATE_PROGRAM,
            idempotency_key=idempotency_key,
            request_fingerprint=request_fingerprint,
        )
        if existing is not None:
            return self.load_lifecycle(existing, coach_id=coach_id)

        self.assert_no_active_non_archived_program(coaching_relationship_id)
        now = _utcnow()
        program_id = _new_id()
        program = ProgramRow(
            id=program_id,
            client_id=client_id,
            coach_id=coach_id,
            coaching_relationship_id=coaching_relationship_id,
            lifecycle_status=ProgramLifecycleStatus.DRAFT,
            current_active_week_number=None,
            latest_staged_week_number=int(week_revision["week_number"]),
            initial_context_json=copy.deepcopy(dict(initial_context_json)),
            initial_context_fingerprint=initial_context_fingerprint,
            lock_version=1,
            created_at=now,
            updated_at=now,
        )
        self._programs[program_id] = program
        week_row = self._build_week_row(program_id=program_id, payload=week_revision, created_by=actor_id)
        self._weeks[week_row.id] = week_row
        self.insert_event(
            program_id=program_id,
            week_revision_id=None,
            generation_run_id=None,
            event_type=LifecycleEventType.PROGRAM_CREATED,
            actor_id=actor_id,
            actor_type=LifecycleActorType.COACH,
            idempotency_key=idempotency_key,
            previous_status=None,
            new_status=program.lifecycle_status.value,
        )
        self.insert_event(
            program_id=program_id,
            week_revision_id=week_row.id,
            generation_run_id=None,
            event_type=LifecycleEventType.WEEK_STAGED,
            actor_id=actor_id,
            actor_type=LifecycleActorType.COACH,
            idempotency_key=idempotency_key,
            previous_status=None,
            new_status=week_row.lifecycle_status.value,
        )
        self.store_idempotency(
            actor_id=actor_id,
            program_id=coaching_relationship_id,
            operation=LifecycleOperation.CREATE_PROGRAM,
            idempotency_key=idempotency_key,
            request_fingerprint=request_fingerprint,
            result_ref=program_id,
        )
        return self._lifecycle_record(program)

    def _build_week_row(
        self,
        *,
        program_id: str,
        payload: Mapping[str, Any],
        created_by: str,
    ) -> WeekRevisionRow:
        now = _utcnow()
        return WeekRevisionRow(
            id=str(payload.get("week_revision_id") or _new_id()),
            program_id=program_id,
            week_number=int(payload["week_number"]),
            revision_number=int(payload["revision_number"]),
            lifecycle_status=ProgramWeekLifecycleStatus(payload["lifecycle_status"]),
            origin=ProgramWeekOrigin(payload["origin"]),
            artifact_schema_version=str(payload["artifact_schema_version"]),
            artifact_json=copy.deepcopy(dict(payload["artifact_json"])),
            artifact_fingerprint=str(payload["artifact_fingerprint"]),
            source_week_revision_id=payload.get("source_week_revision_id"),
            source_program_fingerprint=str(payload["source_program_fingerprint"]),
            source_compiled_results_fingerprint=payload.get("source_compiled_results_fingerprint"),
            adaptation_prompt_version=payload.get("adaptation_prompt_version"),
            requires_coach_review=bool(payload["requires_coach_review"]),
            review_reasons_json=tuple(payload.get("review_reasons") or ()),
            is_current_revision=True,
            approved_by=None,
            approved_at=None,
            rejected_by=None,
            rejected_at=None,
            rejection_reason=None,
            activated_at=None,
            completed_at=None,
            superseded_at=None,
            created_by=created_by,
            created_at=now,
            updated_at=now,
        )

    def load_program_row(self, program_id: str) -> ProgramRow:
        row = self._programs.get(program_id)
        if row is None:
            raise ProgramAgentV2LifecycleNotFoundError("program not found")
        return row

    def load_lifecycle(
        self,
        program_id: str,
        *,
        coach_id: str | None = None,
        client_id: str | None = None,
        allow_team: bool = False,
    ) -> ProgramLifecycleRecord:
        program = self.load_program_row(program_id)
        self._authorize_program(program, coach_id=coach_id, client_id=client_id, allow_team=allow_team)
        return self._lifecycle_record(program)

    def load_current_week_revision(self, program_id: str, week_number: int) -> WeekRevisionRow:
        matches = [
            row
            for row in self._weeks.values()
            if row.program_id == program_id
            and row.week_number == week_number
            and row.is_current_revision
        ]
        if not matches:
            raise ProgramAgentV2LifecycleNotFoundError("current week revision not found")
        return matches[0]

    def load_week_revision_by_id(self, week_revision_id: str) -> WeekRevisionRow:
        row = self._weeks.get(week_revision_id)
        if row is None:
            raise ProgramAgentV2LifecycleNotFoundError("week revision not found")
        return row

    def load_artifact(
        self,
        week_revision_id: str,
        *,
        coach_id: str | None = None,
        client_id: str | None = None,
        allow_team: bool = False,
    ) -> ProgramWeekArtifactRecord:
        row = self.load_week_revision_by_id(week_revision_id)
        program = self.load_program_row(row.program_id)
        self._authorize_program(program, coach_id=coach_id, client_id=client_id, allow_team=allow_team)
        if client_id is not None:
            if row.lifecycle_status not in {
                ProgramWeekLifecycleStatus.ACTIVE,
                ProgramWeekLifecycleStatus.COMPLETED,
            }:
                raise ProgramAgentV2LifecycleAuthorizationError("client cannot read artifact")
        return ProgramWeekArtifactRecord(
            week_revision_id=row.id,
            program_id=row.program_id,
            week_number=row.week_number,
            revision_number=row.revision_number,
            lifecycle_status=row.lifecycle_status,
            origin=row.origin,
            artifact_schema_version=row.artifact_schema_version,
            artifact_json=copy.deepcopy(row.artifact_json),
            artifact_fingerprint=row.artifact_fingerprint,
            source_week_revision_id=row.source_week_revision_id,
            source_program_fingerprint=row.source_program_fingerprint,
            source_compiled_results_fingerprint=row.source_compiled_results_fingerprint,
            requires_coach_review=row.requires_coach_review,
            review_reasons=row.review_reasons_json,
            completed_at=row.completed_at,
        )

    def compare_and_set_program(
        self,
        *,
        program_id: str,
        expected_lock_version: int,
        updates: Mapping[str, Any],
    ) -> ProgramRow:
        program = self.load_program_row(program_id)
        if program.lock_version != expected_lock_version:
            raise ProgramAgentV2LifecycleConcurrencyError("stale program lock version")
        for key, value in updates.items():
            setattr(program, key, value)
        program.lock_version = expected_lock_version + 1
        program.updated_at = _utcnow()
        self._programs[program_id] = program
        return program

    def approve_week_revision(
        self,
        week_revision_id: str,
        *,
        approved_by: str,
        approved_at: datetime,
    ) -> WeekRevisionRow:
        return self._transition_week_revision(
            week_revision_id,
            from_status=ProgramWeekLifecycleStatus.PENDING_APPROVAL,
            to_status=ProgramWeekLifecycleStatus.APPROVED_LOCKED,
            extra={"approved_by": approved_by, "approved_at": approved_at},
        )

    def reject_week_revision(
        self,
        week_revision_id: str,
        *,
        rejected_by: str,
        rejected_at: datetime,
        rejection_reason: str,
    ) -> WeekRevisionRow:
        return self._transition_week_revision(
            week_revision_id,
            from_status=ProgramWeekLifecycleStatus.PENDING_APPROVAL,
            to_status=ProgramWeekLifecycleStatus.REJECTED,
            extra={
                "rejected_by": rejected_by,
                "rejected_at": rejected_at,
                "rejection_reason": rejection_reason,
            },
        )

    def activate_week_revision(
        self,
        week_revision_id: str,
        *,
        activated_at: datetime,
    ) -> WeekRevisionRow:
        return self._transition_week_revision(
            week_revision_id,
            from_status=ProgramWeekLifecycleStatus.APPROVED_LOCKED,
            to_status=ProgramWeekLifecycleStatus.ACTIVE,
            extra={"activated_at": activated_at},
        )

    def complete_week_revision(
        self,
        week_revision_id: str,
        *,
        completed_at: datetime,
    ) -> WeekRevisionRow:
        return self._transition_week_revision(
            week_revision_id,
            from_status=ProgramWeekLifecycleStatus.ACTIVE,
            to_status=ProgramWeekLifecycleStatus.COMPLETED,
            extra={"completed_at": completed_at},
        )

    def supersede_rejected_revision(
        self,
        week_revision_id: str,
        *,
        superseded_at: datetime,
    ) -> WeekRevisionRow:
        row = self.load_week_revision_by_id(week_revision_id)
        if row.lifecycle_status != ProgramWeekLifecycleStatus.REJECTED:
            raise ProgramAgentV2LifecycleStateTransitionError(
                "only rejected revisions may be superseded"
            )
        if not row.is_current_revision:
            raise ProgramAgentV2LifecycleStateTransitionError(
                "only current rejected revision may be superseded"
            )
        return self._transition_week_revision(
            week_revision_id,
            from_status=ProgramWeekLifecycleStatus.REJECTED,
            to_status=ProgramWeekLifecycleStatus.SUPERSEDED,
            extra={"is_current_revision": False, "superseded_at": superseded_at},
        )

    def _transition_week_revision(
        self,
        week_revision_id: str,
        *,
        from_status: ProgramWeekLifecycleStatus,
        to_status: ProgramWeekLifecycleStatus,
        extra: Mapping[str, Any],
    ) -> WeekRevisionRow:
        row = self.load_week_revision_by_id(week_revision_id)
        if row.lifecycle_status == ProgramWeekLifecycleStatus.COMPLETED:
            raise ProgramAgentV2LifecycleStateTransitionError("completed revision is immutable")
        if row.lifecycle_status != from_status:
            raise ProgramAgentV2LifecycleStateTransitionError(
                f"expected {from_status.value}, got {row.lifecycle_status.value}"
            )
        for key, value in extra.items():
            setattr(row, key, value)
        row.lifecycle_status = to_status
        row.updated_at = _utcnow()
        self._weeks[week_revision_id] = row
        return row

    def insert_week_revision(
        self,
        *,
        program_id: str,
        week_number: int,
        revision_number: int,
        lifecycle_status: ProgramWeekLifecycleStatus,
        origin: ProgramWeekOrigin,
        artifact_schema_version: str,
        artifact_json: Mapping[str, Any],
        artifact_fingerprint: str,
        source_week_revision_id: str | None,
        source_program_fingerprint: str,
        source_compiled_results_fingerprint: str | None,
        adaptation_prompt_version: str | None,
        requires_coach_review: bool,
        review_reasons: tuple[str, ...],
        created_by: str,
        supersede_revision_ids: tuple[str, ...] = (),
    ) -> WeekRevisionRow:
        for existing in self._weeks.values():
            if (
                existing.program_id == program_id
                and existing.week_number == week_number
                and existing.revision_number == revision_number
            ):
                raise ProgramAgentV2LifecycleValidationError("revision number already exists")
        now = _utcnow()
        for sid in supersede_revision_ids:
            self.supersede_rejected_revision(sid, superseded_at=now)
        for existing in self._weeks.values():
            if existing.program_id == program_id and existing.week_number == week_number:
                if existing.lifecycle_status in {
                    ProgramWeekLifecycleStatus.ACTIVE,
                    ProgramWeekLifecycleStatus.COMPLETED,
                }:
                    raise ProgramAgentV2LifecycleStateTransitionError(
                        "cannot supersede active or completed revision"
                    )
                existing.is_current_revision = False
        row = WeekRevisionRow(
            id=_new_id(),
            program_id=program_id,
            week_number=week_number,
            revision_number=revision_number,
            lifecycle_status=lifecycle_status,
            origin=origin,
            artifact_schema_version=artifact_schema_version,
            artifact_json=copy.deepcopy(dict(artifact_json)),
            artifact_fingerprint=artifact_fingerprint,
            source_week_revision_id=source_week_revision_id,
            source_program_fingerprint=source_program_fingerprint,
            source_compiled_results_fingerprint=source_compiled_results_fingerprint,
            adaptation_prompt_version=adaptation_prompt_version,
            requires_coach_review=requires_coach_review,
            review_reasons_json=review_reasons,
            is_current_revision=True,
            approved_by=None,
            approved_at=None,
            rejected_by=None,
            rejected_at=None,
            rejection_reason=None,
            activated_at=None,
            completed_at=None,
            superseded_at=None,
            created_by=created_by,
            created_at=_utcnow(),
            updated_at=_utcnow(),
        )
        self._weeks[row.id] = row
        return row

    def create_generation_run(
        self,
        *,
        program_id: str,
        source_week_revision_id: str,
        target_week_number: int,
        source_program_fingerprint: str,
        source_compiled_results_fingerprint: str,
        idempotency_key: str,
        started_by: str,
    ) -> GenerationRunRecord:
        for run in self._generation_runs.values():
            if (
                run.program_id == program_id
                and run.source_week_revision_id == source_week_revision_id
                and run.source_program_fingerprint == source_program_fingerprint
                and run.source_compiled_results_fingerprint == source_compiled_results_fingerprint
                and run.idempotency_key == idempotency_key
                and run.status == GenerationRunStatus.COMPLETED
            ):
                return run
        for run in self._generation_runs.values():
            if (
                run.program_id == program_id
                and run.source_week_revision_id == source_week_revision_id
                and run.idempotency_key == idempotency_key
                and run.status == GenerationRunStatus.STARTED
            ):
                raise ProgramAgentV2LifecycleGenerationInProgressError(
                    "generation already in progress"
                )
        source = self.load_week_revision_by_id(source_week_revision_id)
        if target_week_number != source.week_number + 1:
            raise ProgramAgentV2LifecycleValidationError("target week must be source week + 1")
        if not source_compiled_results_fingerprint:
            raise ProgramAgentV2LifecycleValidationError(
                "source_compiled_results_fingerprint is required"
            )
        run = GenerationRunRecord(
            id=_new_id(),
            program_id=program_id,
            source_week_revision_id=source_week_revision_id,
            target_week_number=target_week_number,
            source_program_fingerprint=source_program_fingerprint,
            source_compiled_results_fingerprint=source_compiled_results_fingerprint,
            idempotency_key=idempotency_key,
            status=GenerationRunStatus.STARTED,
            started_by=started_by,
            started_at=_utcnow(),
        )
        self._generation_runs[run.id] = run
        return run

    def complete_generation_run(
        self,
        *,
        generation_run_id: str,
        staged_week_revision_id: str,
    ) -> GenerationRunRecord:
        run = self._generation_runs.get(generation_run_id)
        if run is None:
            raise ProgramAgentV2LifecycleNotFoundError("generation run not found")
        run.status = GenerationRunStatus.COMPLETED
        run.completed_at = _utcnow()
        run.staged_week_revision_id = staged_week_revision_id
        return run

    def fail_generation_run(
        self,
        *,
        generation_run_id: str,
        safe_error_code: str,
    ) -> GenerationRunRecord:
        run = self._generation_runs.get(generation_run_id)
        if run is None:
            raise ProgramAgentV2LifecycleNotFoundError("generation run not found")
        run.status = GenerationRunStatus.FAILED
        run.failed_at = _utcnow()
        run.safe_error_code = safe_error_code
        return run

    def supersede_generation_run(
        self,
        *,
        generation_run_id: str,
        safe_error_code: str,
    ) -> GenerationRunRecord:
        run = self._generation_runs.get(generation_run_id)
        if run is None:
            raise ProgramAgentV2LifecycleNotFoundError("generation run not found")
        run.status = GenerationRunStatus.SUPERSEDED
        run.failed_at = _utcnow()
        run.safe_error_code = safe_error_code
        return run

    def find_completed_generation_run(
        self,
        *,
        program_id: str,
        source_week_revision_id: str,
        source_program_fingerprint: str,
        source_compiled_results_fingerprint: str,
        idempotency_key: str,
    ) -> GenerationRunRecord | None:
        for run in self._generation_runs.values():
            if (
                run.program_id == program_id
                and run.source_week_revision_id == source_week_revision_id
                and run.source_program_fingerprint == source_program_fingerprint
                and run.source_compiled_results_fingerprint == source_compiled_results_fingerprint
                and run.idempotency_key == idempotency_key
                and run.status == GenerationRunStatus.COMPLETED
                and run.staged_week_revision_id
            ):
                return run
        return None

    def find_started_generation_run(
        self,
        *,
        program_id: str,
        source_week_revision_id: str,
        idempotency_key: str,
    ) -> GenerationRunRecord | None:
        for run in self._generation_runs.values():
            if (
                run.program_id == program_id
                and run.source_week_revision_id == source_week_revision_id
                and run.idempotency_key == idempotency_key
                and run.status == GenerationRunStatus.STARTED
            ):
                return run
        return None

    def insert_event(
        self,
        *,
        program_id: str,
        week_revision_id: str | None,
        generation_run_id: str | None,
        event_type: LifecycleEventType,
        actor_id: str,
        actor_type: LifecycleActorType,
        idempotency_key: str | None,
        previous_status: str | None,
        new_status: str | None,
        safe_details_json: Mapping[str, Any] | None = None,
    ) -> LifecycleEventRecord:
        if self._fail_next_event:
            self._fail_next_event = False
            raise RuntimeError("simulated event insert failure")
        event = LifecycleEventRecord(
            id=_new_id(),
            program_id=program_id,
            week_revision_id=week_revision_id,
            generation_run_id=generation_run_id,
            event_type=event_type,
            actor_id=actor_id,
            actor_type=actor_type,
            idempotency_key=idempotency_key,
            previous_status=previous_status,
            new_status=new_status,
            safe_details_json=dict(safe_details_json or {}),
            created_at=_utcnow(),
        )
        self._events.append(event)
        return event

    def list_events(self, program_id: str) -> tuple[LifecycleEventRecord, ...]:
        return tuple(event for event in self._events if event.program_id == program_id)

    def get_active_week_revision(self, program_id: str) -> WeekRevisionRow | None:
        for row in self._weeks.values():
            if row.program_id == program_id and row.lifecycle_status == ProgramWeekLifecycleStatus.ACTIVE:
                return row
        return None

    def summarize_week_revision(self, week_revision_id: str) -> ProgramWeekRevisionSummary:
        return self._summary(self.load_week_revision_by_id(week_revision_id))


__all__ = [
    "GenerationRunRecord",
    "InMemoryProgramAgentV2LifecycleRepository",
    "LifecycleEventRecord",
    "ProgramAgentV2LifecycleRepository",
    "ProgramRow",
    "WeekRevisionRow",
    "week_revision_summary_to_dict",
]
