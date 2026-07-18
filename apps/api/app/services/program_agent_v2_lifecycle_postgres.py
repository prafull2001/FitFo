"""Program Agent V2 Step 12 — production Postgres lifecycle repository."""

from __future__ import annotations

import json
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any, Callable, Iterator, Mapping

import psycopg
from psycopg.rows import dict_row

from app.services.program_agent_v2_lifecycle_contracts import (
    GenerationRunStatus,
    LifecycleActorType,
    LifecycleEventType,
    LifecycleOperation,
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
)
from app.services.program_agent_v2_lifecycle_repository import (
    GenerationRunRecord,
    LifecycleEventRecord,
    ProgramRow,
    WeekRevisionRow,
)

MembershipChecker = Callable[[str, str], bool]


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _new_id() -> str:
    return str(uuid.uuid4())


def _row_to_program(row: Mapping[str, Any]) -> ProgramRow:
    return ProgramRow(
        id=str(row["id"]),
        client_id=str(row["client_id"]),
        coach_id=str(row["coach_id"]),
        coaching_relationship_id=str(row["coaching_relationship_id"]),
        lifecycle_status=ProgramLifecycleStatus(row["lifecycle_status"]),
        current_active_week_number=row.get("current_active_week_number"),
        latest_staged_week_number=int(row["latest_staged_week_number"]),
        initial_context_json=dict(row["initial_context_json"]),
        initial_context_fingerprint=str(row["initial_context_fingerprint"]),
        lock_version=int(row["lock_version"]),
        created_at=row["created_at"],
        updated_at=row["updated_at"],
        completed_at=row.get("completed_at"),
        archived_at=row.get("archived_at"),
    )


def _row_to_week(row: Mapping[str, Any]) -> WeekRevisionRow:
    reasons = row.get("review_reasons_json") or []
    if isinstance(reasons, str):
        reasons = json.loads(reasons)
    return WeekRevisionRow(
        id=str(row["id"]),
        program_id=str(row["program_id"]),
        week_number=int(row["week_number"]),
        revision_number=int(row["revision_number"]),
        lifecycle_status=ProgramWeekLifecycleStatus(row["lifecycle_status"]),
        origin=ProgramWeekOrigin(row["origin"]),
        artifact_schema_version=str(row["artifact_schema_version"]),
        artifact_json=dict(row["artifact_json"]),
        artifact_fingerprint=str(row["artifact_fingerprint"]),
        source_week_revision_id=(
            str(row["source_week_revision_id"]) if row.get("source_week_revision_id") else None
        ),
        source_program_fingerprint=str(row["source_program_fingerprint"]),
        source_compiled_results_fingerprint=(
            str(row["source_compiled_results_fingerprint"])
            if row.get("source_compiled_results_fingerprint")
            else None
        ),
        adaptation_prompt_version=row.get("adaptation_prompt_version"),
        requires_coach_review=bool(row["requires_coach_review"]),
        review_reasons_json=tuple(str(x) for x in reasons),
        is_current_revision=bool(row["is_current_revision"]),
        approved_by=row.get("approved_by"),
        approved_at=row.get("approved_at"),
        rejected_by=row.get("rejected_by"),
        rejected_at=row.get("rejected_at"),
        rejection_reason=row.get("rejection_reason"),
        activated_at=row.get("activated_at"),
        completed_at=row.get("completed_at"),
        superseded_at=row.get("superseded_at"),
        created_by=str(row["created_by"]),
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


def _row_to_generation_run(row: Mapping[str, Any]) -> GenerationRunRecord:
    return GenerationRunRecord(
        id=str(row["id"]),
        program_id=str(row["program_id"]),
        source_week_revision_id=str(row["source_week_revision_id"]),
        target_week_number=int(row["target_week_number"]),
        source_program_fingerprint=str(row["source_program_fingerprint"]),
        source_compiled_results_fingerprint=str(row["source_compiled_results_fingerprint"]),
        idempotency_key=str(row["idempotency_key"]),
        status=GenerationRunStatus(row["status"]),
        started_by=str(row["started_by"]),
        started_at=row["started_at"],
        completed_at=row.get("completed_at"),
        failed_at=row.get("failed_at"),
        safe_error_code=row.get("safe_error_code"),
        staged_week_revision_id=(
            str(row["staged_week_revision_id"]) if row.get("staged_week_revision_id") else None
        ),
    )


def _row_to_event(row: Mapping[str, Any]) -> LifecycleEventRecord:
    return LifecycleEventRecord(
        id=str(row["id"]),
        program_id=str(row["program_id"]),
        week_revision_id=str(row["week_revision_id"]) if row.get("week_revision_id") else None,
        generation_run_id=str(row["generation_run_id"]) if row.get("generation_run_id") else None,
        event_type=LifecycleEventType(row["event_type"]),
        actor_id=str(row["actor_id"]),
        actor_type=LifecycleActorType(row["actor_type"]),
        idempotency_key=row.get("idempotency_key"),
        previous_status=row.get("previous_status"),
        new_status=row.get("new_status"),
        safe_details_json=dict(row.get("safe_details_json") or {}),
        created_at=row["created_at"],
    )


def _summary(row: WeekRevisionRow) -> ProgramWeekRevisionSummary:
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


class PostgresProgramAgentV2LifecycleRepository:
    """Production psycopg-backed lifecycle repository with CAS locking."""

    def __init__(
        self,
        db_url: str,
        *,
        membership_checker: MembershipChecker | None = None,
    ) -> None:
        self._db_url = db_url
        self._membership_checker = membership_checker
        self._conn: psycopg.Connection | None = None
        self._txn_depth = 0

    @property
    def in_transaction(self) -> bool:
        return self._txn_depth > 0

    @contextmanager
    def transaction(self) -> Iterator[None]:
        if self._txn_depth > 0:
            self._txn_depth += 1
            try:
                yield
            finally:
                self._txn_depth -= 1
            return

        with psycopg.connect(self._db_url, row_factory=dict_row) as conn:
            with conn.transaction():
                self._conn = conn
                self._txn_depth = 1
                try:
                    yield
                finally:
                    self._conn = None
                    self._txn_depth = 0

    @contextmanager
    def _cursor(self) -> Iterator[Any]:
        if self._conn is not None:
            with self._conn.cursor() as cur:
                yield cur
            return
        with psycopg.connect(self._db_url, row_factory=dict_row) as conn:
            with conn.cursor() as cur:
                yield cur

    def _authorize_program(
        self,
        row: ProgramRow,
        *,
        coach_id: str | None,
        client_id: str | None,
    ) -> None:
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

    def _lifecycle_record(self, program: ProgramRow, weeks: tuple[WeekRevisionRow, ...]) -> ProgramLifecycleRecord:
        return ProgramLifecycleRecord(
            program_id=program.id,
            client_id=program.client_id,
            coach_id=program.coach_id,
            coaching_relationship_id=program.coaching_relationship_id,
            lifecycle_status=program.lifecycle_status,
            current_active_week_number=program.current_active_week_number,
            latest_staged_week_number=program.latest_staged_week_number,
            lock_version=program.lock_version,
            weeks=tuple(_summary(w) for w in weeks),
            created_at=program.created_at,
            updated_at=program.updated_at,
        )

    def _load_weeks_for_program(self, cur: Any, program_id: str) -> tuple[WeekRevisionRow, ...]:
        cur.execute(
            """
            SELECT * FROM program_agent_v2_week_revisions
            WHERE program_id = %s
            ORDER BY week_number, revision_number
            """,
            (program_id,),
        )
        return tuple(_row_to_week(row) for row in cur.fetchall())

    def assert_no_active_non_archived_program(self, coaching_relationship_id: str) -> None:
        with self._cursor() as cur:
            cur.execute(
                """
                SELECT id FROM program_agent_v2_programs
                WHERE coaching_relationship_id = %s
                  AND archived_at IS NULL
                  AND lifecycle_status <> 'archived'
                LIMIT 1
                """,
                (coaching_relationship_id,),
            )
            if cur.fetchone():
                raise ProgramAgentV2LifecycleValidationError(
                    "active lifecycle already exists for relationship"
                )

    def assert_no_target_week_conflict(self, program_id: str, target_week_number: int) -> None:
        with self._cursor() as cur:
            cur.execute(
                """
                SELECT lifecycle_status FROM program_agent_v2_week_revisions
                WHERE program_id = %s AND week_number = %s AND is_current_revision = true
                LIMIT 1
                """,
                (program_id, target_week_number),
            )
            row = cur.fetchone()
            if row and row["lifecycle_status"] in {
                ProgramWeekLifecycleStatus.PENDING_APPROVAL.value,
                ProgramWeekLifecycleStatus.APPROVED_LOCKED.value,
                ProgramWeekLifecycleStatus.ACTIVE.value,
                ProgramWeekLifecycleStatus.COMPLETED.value,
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
        with self._cursor() as cur:
            cur.execute(
                """
                SELECT request_fingerprint, result_ref
                FROM program_agent_v2_idempotency
                WHERE actor_id = %s AND program_id = %s AND operation = %s AND idempotency_key = %s
                """,
                (actor_id, program_id, operation.value, idempotency_key),
            )
            row = cur.fetchone()
            if row is None:
                return None
            if row["request_fingerprint"] != request_fingerprint:
                raise ProgramAgentV2LifecycleIdempotencyConflictError(
                    "idempotency key reused with different request"
                )
            return str(row["result_ref"])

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
        with self._cursor() as cur:
            cur.execute(
                """
                INSERT INTO program_agent_v2_idempotency
                  (actor_id, program_id, operation, idempotency_key, request_fingerprint, result_ref)
                VALUES (%s, %s, %s, %s, %s, %s)
                ON CONFLICT (actor_id, program_id, operation, idempotency_key) DO NOTHING
                """,
                (
                    actor_id,
                    program_id,
                    operation.value,
                    idempotency_key,
                    request_fingerprint,
                    result_ref,
                ),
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
        program_id = _new_id()
        week_id = str(week_revision.get("week_revision_id") or _new_id())
        now = _utcnow()

        with self._cursor() as cur:
            cur.execute(
                """
                INSERT INTO program_agent_v2_programs (
                  id, client_id, coach_id, coaching_relationship_id,
                  lifecycle_status, current_active_week_number, latest_staged_week_number,
                  initial_context_json, initial_context_fingerprint, lock_version,
                  created_at, updated_at
                ) VALUES (
                  %s, %s, %s, %s, 'draft', NULL, %s, %s, %s, 1, %s, %s
                )
                RETURNING *
                """,
                (
                    program_id,
                    client_id,
                    coach_id,
                    coaching_relationship_id,
                    int(week_revision["week_number"]),
                    json.dumps(dict(initial_context_json)),
                    initial_context_fingerprint,
                    now,
                    now,
                ),
            )
            program = _row_to_program(cur.fetchone())
            cur.execute(
                """
                INSERT INTO program_agent_v2_week_revisions (
                  id, program_id, week_number, revision_number, lifecycle_status, origin,
                  artifact_schema_version, artifact_json, artifact_fingerprint,
                  source_week_revision_id, source_program_fingerprint,
                  source_compiled_results_fingerprint, adaptation_prompt_version,
                  requires_coach_review, review_reasons_json, is_current_revision,
                  created_by, created_at, updated_at
                ) VALUES (
                  %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, true, %s, %s, %s
                )
                """,
                (
                    week_id,
                    program_id,
                    int(week_revision["week_number"]),
                    int(week_revision["revision_number"]),
                    week_revision["lifecycle_status"],
                    week_revision["origin"],
                    week_revision["artifact_schema_version"],
                    json.dumps(dict(week_revision["artifact_json"])),
                    week_revision["artifact_fingerprint"],
                    week_revision.get("source_week_revision_id"),
                    week_revision["source_program_fingerprint"],
                    week_revision.get("source_compiled_results_fingerprint"),
                    week_revision.get("adaptation_prompt_version"),
                    bool(week_revision["requires_coach_review"]),
                    json.dumps(list(week_revision.get("review_reasons") or ())),
                    actor_id,
                    now,
                    now,
                ),
            )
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
                week_revision_id=week_id,
                generation_run_id=None,
                event_type=LifecycleEventType.WEEK_STAGED,
                actor_id=actor_id,
                actor_type=LifecycleActorType.COACH,
                idempotency_key=idempotency_key,
                previous_status=None,
                new_status=str(week_revision["lifecycle_status"]),
            )
            self.store_idempotency(
                actor_id=actor_id,
                program_id=coaching_relationship_id,
                operation=LifecycleOperation.CREATE_PROGRAM,
                idempotency_key=idempotency_key,
                request_fingerprint=request_fingerprint,
                result_ref=program_id,
            )
            weeks = self._load_weeks_for_program(cur, program_id)
            return self._lifecycle_record(program, weeks)

    def load_program_row(self, program_id: str, *, for_update: bool = False) -> ProgramRow:
        with self._cursor() as cur:
            lock = " FOR UPDATE" if for_update or self.in_transaction else ""
            cur.execute(
                f"SELECT * FROM program_agent_v2_programs WHERE id = %s{lock}",
                (program_id,),
            )
            row = cur.fetchone()
            if row is None:
                raise ProgramAgentV2LifecycleNotFoundError("program not found")
            return _row_to_program(row)

    def load_lifecycle(
        self,
        program_id: str,
        *,
        coach_id: str | None = None,
        client_id: str | None = None,
        allow_team: bool = False,
    ) -> ProgramLifecycleRecord:
        _ = allow_team
        program = self.load_program_row(program_id)
        self._authorize_program(program, coach_id=coach_id, client_id=client_id)
        with self._cursor() as cur:
            weeks = self._load_weeks_for_program(cur, program_id)
        return self._lifecycle_record(program, weeks)

    def load_current_week_revision(self, program_id: str, week_number: int) -> WeekRevisionRow:
        with self._cursor() as cur:
            cur.execute(
                """
                SELECT * FROM program_agent_v2_week_revisions
                WHERE program_id = %s AND week_number = %s AND is_current_revision = true
                LIMIT 1
                """,
                (program_id, week_number),
            )
            row = cur.fetchone()
            if row is None:
                raise ProgramAgentV2LifecycleNotFoundError("current week revision not found")
            return _row_to_week(row)

    def load_week_revision_by_id(self, week_revision_id: str) -> WeekRevisionRow:
        with self._cursor() as cur:
            cur.execute(
                "SELECT * FROM program_agent_v2_week_revisions WHERE id = %s",
                (week_revision_id,),
            )
            row = cur.fetchone()
            if row is None:
                raise ProgramAgentV2LifecycleNotFoundError("week revision not found")
            return _row_to_week(row)

    def load_artifact(
        self,
        week_revision_id: str,
        *,
        coach_id: str | None = None,
        client_id: str | None = None,
        allow_team: bool = False,
    ) -> ProgramWeekArtifactRecord:
        _ = allow_team
        row = self.load_week_revision_by_id(week_revision_id)
        program = self.load_program_row(row.program_id)
        self._authorize_program(program, coach_id=coach_id, client_id=client_id)
        if client_id is not None and row.lifecycle_status not in {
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
            artifact_json=dict(row.artifact_json),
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
        self.load_program_row(program_id, for_update=True)
        set_parts: list[str] = ["lock_version = %s", "updated_at = %s"]
        values: list[Any] = [expected_lock_version + 1, _utcnow()]
        for key, value in updates.items():
            if key == "lifecycle_status" and isinstance(value, ProgramLifecycleStatus):
                value = value.value
            set_parts.append(f"{key} = %s")
            values.append(value)
        values.extend([program_id, expected_lock_version])
        with self._cursor() as cur:
            cur.execute(
                f"""
                UPDATE program_agent_v2_programs
                SET {', '.join(set_parts)}
                WHERE id = %s AND lock_version = %s
                RETURNING *
                """,
                values,
            )
            row = cur.fetchone()
            if row is None:
                raise ProgramAgentV2LifecycleConcurrencyError("stale program lock version")
            return _row_to_program(row)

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
        with self._cursor() as cur:
            cur.execute(
                """
                UPDATE program_agent_v2_week_revisions
                SET lifecycle_status = 'superseded',
                    is_current_revision = false,
                    superseded_at = %s,
                    updated_at = %s
                WHERE id = %s AND lifecycle_status = 'rejected' AND is_current_revision = true
                RETURNING *
                """,
                (superseded_at, _utcnow(), week_revision_id),
            )
            updated = cur.fetchone()
            if updated is None:
                raise ProgramAgentV2LifecycleStateTransitionError("supersede failed")
            return _row_to_week(updated)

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
        set_parts = ["lifecycle_status = %s", "updated_at = %s"]
        values: list[Any] = [to_status.value, _utcnow()]
        for key, value in extra.items():
            set_parts.append(f"{key} = %s")
            values.append(value)
        values.append(week_revision_id)
        with self._cursor() as cur:
            cur.execute(
                f"""
                UPDATE program_agent_v2_week_revisions
                SET {', '.join(set_parts)}
                WHERE id = %s
                RETURNING *
                """,
                values,
            )
            updated = cur.fetchone()
            if updated is None:
                raise ProgramAgentV2LifecycleNotFoundError("week revision not found")
            return _row_to_week(updated)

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
        now = _utcnow()
        for sid in supersede_revision_ids:
            self.supersede_rejected_revision(sid, superseded_at=now)
        with self._cursor() as cur:
            cur.execute(
                """
                UPDATE program_agent_v2_week_revisions
                SET is_current_revision = false, updated_at = %s
                WHERE program_id = %s AND week_number = %s AND is_current_revision = true
                """,
                (now, program_id, week_number),
            )
            week_id = _new_id()
            cur.execute(
                """
                INSERT INTO program_agent_v2_week_revisions (
                  id, program_id, week_number, revision_number, lifecycle_status, origin,
                  artifact_schema_version, artifact_json, artifact_fingerprint,
                  source_week_revision_id, source_program_fingerprint,
                  source_compiled_results_fingerprint, adaptation_prompt_version,
                  requires_coach_review, review_reasons_json, is_current_revision,
                  created_by, created_at, updated_at
                ) VALUES (
                  %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, true, %s, %s, %s
                )
                RETURNING *
                """,
                (
                    week_id,
                    program_id,
                    week_number,
                    revision_number,
                    lifecycle_status.value,
                    origin.value,
                    artifact_schema_version,
                    json.dumps(dict(artifact_json)),
                    artifact_fingerprint,
                    source_week_revision_id,
                    source_program_fingerprint,
                    source_compiled_results_fingerprint,
                    adaptation_prompt_version,
                    requires_coach_review,
                    json.dumps(list(review_reasons)),
                    created_by,
                    now,
                    now,
                ),
            )
            return _row_to_week(cur.fetchone())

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
        completed = self.find_completed_generation_run(
            program_id=program_id,
            source_week_revision_id=source_week_revision_id,
            source_program_fingerprint=source_program_fingerprint,
            source_compiled_results_fingerprint=source_compiled_results_fingerprint,
            idempotency_key=idempotency_key,
        )
        if completed:
            return completed
        started = self.find_started_generation_run(
            program_id=program_id,
            source_week_revision_id=source_week_revision_id,
            idempotency_key=idempotency_key,
        )
        if started:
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
        run_id = _new_id()
        now = _utcnow()
        with self._cursor() as cur:
            cur.execute(
                """
                INSERT INTO program_agent_v2_generation_runs (
                  id, program_id, source_week_revision_id, target_week_number,
                  source_program_fingerprint, source_compiled_results_fingerprint,
                  idempotency_key, status, started_by, started_at
                ) VALUES (%s, %s, %s, %s, %s, %s, %s, 'started', %s, %s)
                RETURNING *
                """,
                (
                    run_id,
                    program_id,
                    source_week_revision_id,
                    target_week_number,
                    source_program_fingerprint,
                    source_compiled_results_fingerprint,
                    idempotency_key,
                    started_by,
                    now,
                ),
            )
            return _row_to_generation_run(cur.fetchone())

    def complete_generation_run(
        self,
        *,
        generation_run_id: str,
        staged_week_revision_id: str,
    ) -> GenerationRunRecord:
        now = _utcnow()
        with self._cursor() as cur:
            cur.execute(
                """
                UPDATE program_agent_v2_generation_runs
                SET status = 'completed', completed_at = %s, staged_week_revision_id = %s
                WHERE id = %s
                RETURNING *
                """,
                (now, staged_week_revision_id, generation_run_id),
            )
            row = cur.fetchone()
            if row is None:
                raise ProgramAgentV2LifecycleNotFoundError("generation run not found")
            return _row_to_generation_run(row)

    def fail_generation_run(
        self,
        *,
        generation_run_id: str,
        safe_error_code: str,
    ) -> GenerationRunRecord:
        now = _utcnow()
        with self._cursor() as cur:
            cur.execute(
                """
                UPDATE program_agent_v2_generation_runs
                SET status = 'failed', failed_at = %s, safe_error_code = %s
                WHERE id = %s
                RETURNING *
                """,
                (now, safe_error_code, generation_run_id),
            )
            row = cur.fetchone()
            if row is None:
                raise ProgramAgentV2LifecycleNotFoundError("generation run not found")
            return _row_to_generation_run(row)

    def supersede_generation_run(
        self,
        *,
        generation_run_id: str,
        safe_error_code: str,
    ) -> GenerationRunRecord:
        now = _utcnow()
        with self._cursor() as cur:
            cur.execute(
                """
                UPDATE program_agent_v2_generation_runs
                SET status = 'superseded', failed_at = %s, safe_error_code = %s
                WHERE id = %s
                RETURNING *
                """,
                (now, safe_error_code, generation_run_id),
            )
            row = cur.fetchone()
            if row is None:
                raise ProgramAgentV2LifecycleNotFoundError("generation run not found")
            return _row_to_generation_run(row)

    def find_completed_generation_run(
        self,
        *,
        program_id: str,
        source_week_revision_id: str,
        source_program_fingerprint: str,
        source_compiled_results_fingerprint: str,
        idempotency_key: str,
    ) -> GenerationRunRecord | None:
        with self._cursor() as cur:
            cur.execute(
                """
                SELECT * FROM program_agent_v2_generation_runs
                WHERE program_id = %s
                  AND source_week_revision_id = %s
                  AND source_program_fingerprint = %s
                  AND source_compiled_results_fingerprint = %s
                  AND idempotency_key = %s
                  AND status = 'completed'
                  AND staged_week_revision_id IS NOT NULL
                LIMIT 1
                """,
                (
                    program_id,
                    source_week_revision_id,
                    source_program_fingerprint,
                    source_compiled_results_fingerprint,
                    idempotency_key,
                ),
            )
            row = cur.fetchone()
            return _row_to_generation_run(row) if row else None

    def find_started_generation_run(
        self,
        *,
        program_id: str,
        source_week_revision_id: str,
        idempotency_key: str,
    ) -> GenerationRunRecord | None:
        with self._cursor() as cur:
            cur.execute(
                """
                SELECT * FROM program_agent_v2_generation_runs
                WHERE program_id = %s
                  AND source_week_revision_id = %s
                  AND idempotency_key = %s
                  AND status = 'started'
                LIMIT 1
                """,
                (program_id, source_week_revision_id, idempotency_key),
            )
            row = cur.fetchone()
            return _row_to_generation_run(row) if row else None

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
        event_id = _new_id()
        now = _utcnow()
        with self._cursor() as cur:
            cur.execute(
                """
                INSERT INTO program_agent_v2_lifecycle_events (
                  id, program_id, week_revision_id, generation_run_id, event_type,
                  actor_id, actor_type, idempotency_key, previous_status, new_status,
                  safe_details_json, created_at
                ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                RETURNING *
                """,
                (
                    event_id,
                    program_id,
                    week_revision_id,
                    generation_run_id,
                    event_type.value,
                    actor_id,
                    actor_type.value,
                    idempotency_key,
                    previous_status,
                    new_status,
                    json.dumps(dict(safe_details_json or {})),
                    now,
                ),
            )
            return _row_to_event(cur.fetchone())

    def list_events(self, program_id: str) -> tuple[LifecycleEventRecord, ...]:
        with self._cursor() as cur:
            cur.execute(
                """
                SELECT * FROM program_agent_v2_lifecycle_events
                WHERE program_id = %s
                ORDER BY created_at ASC
                """,
                (program_id,),
            )
            return tuple(_row_to_event(row) for row in cur.fetchall())

    def get_active_week_revision(self, program_id: str) -> WeekRevisionRow | None:
        with self._cursor() as cur:
            cur.execute(
                """
                SELECT * FROM program_agent_v2_week_revisions
                WHERE program_id = %s AND lifecycle_status = 'active'
                LIMIT 1
                """,
                (program_id,),
            )
            row = cur.fetchone()
            return _row_to_week(row) if row else None

    def summarize_week_revision(self, week_revision_id: str) -> ProgramWeekRevisionSummary:
        return _summary(self.load_week_revision_by_id(week_revision_id))


# Backward-compatible alias
SupabaseProgramAgentV2LifecycleRepository = PostgresProgramAgentV2LifecycleRepository


__all__ = [
    "PostgresProgramAgentV2LifecycleRepository",
    "SupabaseProgramAgentV2LifecycleRepository",
]
