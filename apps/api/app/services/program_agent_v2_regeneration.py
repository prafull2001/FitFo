"""Program Agent V2 — coach Regenerate product orchestrator."""

from __future__ import annotations

import json
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Callable, Mapping
from uuid import uuid4

import psycopg
from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.services.program_agent_v2_adaptation_contracts import AdaptedWeekTwo
from app.services.program_agent_v2_assembler import assemble_initial_week_proposal
from app.services.program_agent_v2_candidates import build_split_candidate_bundle
from app.services.program_agent_v2_context import build_program_agent_v2_context
from app.services.program_agent_v2_lifecycle import (
    activate_program_week,
    approve_program_week,
    create_program_from_reviewed_week,
)
from app.services.program_agent_v2_lifecycle_contracts import (
    ActivateWeekCommand,
    ApproveWeekCommand,
    CreateInitialProgramCommand,
    ProgramAgentV2LifecycleFeatureDisabledError,
    ProgramAgentV2LifecycleValidationError,
    ProgramWeekLifecycleStatus,
    ProgramWeekOrigin,
)
from app.services.program_agent_v2_lifecycle_repository import ProgramAgentV2LifecycleRepository
from app.services.program_agent_v2_memory_context import load_approved_memory_context
from app.services.program_agent_v2_planner import (
    InitialWeekPlannerModelClient,
    generate_initial_week_planning_decision_from_artifacts,
)
from app.services.program_agent_v2_planner_contracts import InitialWeekPlanningBlocked
from app.services.program_agent_v2_program_adapter import (
    active_v2_week_to_client_program_view,
    adapted_week_to_coach_program_view,
    reviewed_week_to_coach_program_view,
    strip_internal_fields,
)
from app.services.program_agent_v2_quality import review_initial_week_quality
from app.services.program_agent_v2_quality_contracts import QualityReviewStatus, ReviewedInitialWeek
from app.services.program_agent_v2_schedule import schedule_initial_week
from app.services.program_agent_v2_settings import (
    memory_enabled_from_settings,
    regenerate_v2_pipeline_enabled,
    resolve_lifecycle_db_url,
)
from app.services.program_agent_v2_split_selection import select_initial_split
from app.services.program_agent_v2_splits import get_split_skeleton
from app.services.program_agent_v2_skeleton_builder import (
    augmented_skeleton_for_context,
)

MembershipChecker = Callable[[str, str], bool]


class ProgramAgentV2RegenerationError(Exception):
    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


class ProgramAgentV2RegenerationFeatureDisabledError(ProgramAgentV2RegenerationError):
    pass


class ProgramAgentV2RegenerationAuthorizationError(ProgramAgentV2RegenerationError):
    pass


class ProgramAgentV2RegenerationValidationError(ProgramAgentV2RegenerationError):
    pass


class RegenerateClientProgramV2Command(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    client_id: str = Field(min_length=1, max_length=128)
    coaching_relationship_id: str = Field(min_length=1, max_length=128)
    idempotency_key: str = Field(min_length=1, max_length=128)
    actor_id: str = Field(min_length=1, max_length=128)
    expected_lifecycle_lock_version: int | None = None
    plan_review_job_id: str | None = None
    migration_origin: str = "regenerate"

    @field_validator(
        "client_id",
        "coaching_relationship_id",
        "idempotency_key",
        "actor_id",
        "migration_origin",
        mode="before",
    )
    @classmethod
    def _require_str(cls, v: object, info) -> str:  # type: ignore[no-untyped-def]
        if not isinstance(v, str):
            raise ValueError(f"{info.field_name} must be a string")
        text = v.strip()
        if not text:
            raise ValueError(f"{info.field_name} must be non-empty")
        return text

    @field_validator("expected_lifecycle_lock_version", mode="before")
    @classmethod
    def _lock(cls, v: object) -> int | None:
        if v is None:
            return None
        if isinstance(v, bool) or not isinstance(v, int) or v < 1:
            raise ValueError("expected_lifecycle_lock_version must be a strict integer >= 1")
        return v


class PublishRegeneratedProgramV2Command(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    client_id: str = Field(min_length=1, max_length=128)
    lifecycle_program_id: str = Field(min_length=1, max_length=128)
    week_revision_id: str = Field(min_length=1, max_length=128)
    expected_program_lock_version: int = Field(ge=1)
    idempotency_key: str = Field(min_length=1, max_length=128)
    actor_id: str = Field(min_length=1, max_length=128)
    acknowledged_review_codes: tuple[str, ...] = ()

    @field_validator(
        "client_id",
        "lifecycle_program_id",
        "week_revision_id",
        "idempotency_key",
        "actor_id",
        mode="before",
    )
    @classmethod
    def _require_str(cls, v: object, info) -> str:  # type: ignore[no-untyped-def]
        if not isinstance(v, str):
            raise ValueError(f"{info.field_name} must be a string")
        text = v.strip()
        if not text:
            raise ValueError(f"{info.field_name} must be non-empty")
        return text

    @field_validator("expected_program_lock_version", mode="before")
    @classmethod
    def _lock(cls, v: object) -> int:
        if isinstance(v, bool) or not isinstance(v, int) or v < 1:
            raise ValueError("expected_program_lock_version must be a strict integer >= 1")
        return v

    @field_validator("acknowledged_review_codes", mode="before")
    @classmethod
    def _acks(cls, v: object) -> tuple[str, ...]:
        if v is None:
            return ()
        if not isinstance(v, (list, tuple)):
            raise ValueError("acknowledged_review_codes must be a list of strings")
        out: list[str] = []
        for item in v:
            if not isinstance(item, str):
                raise ValueError("acknowledged_review_codes must contain only strings")
            text = item.strip()
            if text:
                out.append(text)
        return tuple(out)


@dataclass(frozen=True)
class RegeneratedProgramV2Result:
    program_view: dict[str, Any]
    lifecycle_program_id: str
    week_revision_id: str
    week_number: int
    lock_version: int
    lifecycle_status: str
    requires_coach_review: bool
    review_reasons: tuple[str, ...]
    legacy_program_id: str | None
    legacy_still_active: bool
    client_still_on_legacy: bool


@dataclass(frozen=True)
class PublishedProgramV2Result:
    program_view: dict[str, Any]
    lifecycle_program_id: str
    week_revision_id: str
    week_number: int
    lock_version: int
    legacy_program_id: str | None
    legacy_archived: bool


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _db_url() -> str:
    url = resolve_lifecycle_db_url()
    if not url:
        raise ProgramAgentV2RegenerationFeatureDisabledError("lifecycle database not configured")
    return url


def _load_legacy_active_program_id(client_id: str) -> str | None:
    try:
        from app.services import coaching_programs

        active = coaching_programs._active_program(client_id)  # noqa: SLF001
        if active and active.get("id"):
            return str(active["id"])
    except Exception:  # noqa: BLE001
        return None
    return None


def _archive_legacy_program(client_id: str) -> None:
    from app.services import coaching_programs

    coaching_programs._archive_active_for_client(client_id)  # noqa: SLF001 — intentional product switch


def upsert_client_pointer(
    *,
    client_id: str,
    coaching_relationship_id: str,
    pending_lifecycle_program_id: str | None = None,
    pending_week_revision_id: str | None = None,
    active_lifecycle_program_id: str | None = None,
    legacy_program_id: str | None = None,
    clear_pending: bool = False,
) -> None:
    now = _utcnow()
    with psycopg.connect(_db_url(), autocommit=True) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                insert into program_agent_v2_client_pointers (
                  client_id, coaching_relationship_id,
                  pending_lifecycle_program_id, pending_week_revision_id,
                  active_lifecycle_program_id, legacy_program_id, updated_at
                ) values (%s, %s, %s, %s, %s, %s, %s)
                on conflict (client_id) do update set
                  coaching_relationship_id = excluded.coaching_relationship_id,
                  pending_lifecycle_program_id = case
                    when %s then null else coalesce(excluded.pending_lifecycle_program_id, program_agent_v2_client_pointers.pending_lifecycle_program_id)
                  end,
                  pending_week_revision_id = case
                    when %s then null else coalesce(excluded.pending_week_revision_id, program_agent_v2_client_pointers.pending_week_revision_id)
                  end,
                  active_lifecycle_program_id = coalesce(
                    excluded.active_lifecycle_program_id,
                    program_agent_v2_client_pointers.active_lifecycle_program_id
                  ),
                  legacy_program_id = coalesce(
                    excluded.legacy_program_id,
                    program_agent_v2_client_pointers.legacy_program_id
                  ),
                  updated_at = excluded.updated_at
                """,
                (
                    client_id,
                    coaching_relationship_id,
                    pending_lifecycle_program_id,
                    pending_week_revision_id,
                    active_lifecycle_program_id,
                    legacy_program_id,
                    now,
                    clear_pending,
                    clear_pending,
                ),
            )


def load_client_pointer(client_id: str) -> dict[str, Any] | None:
    try:
        with psycopg.connect(_db_url()) as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    select client_id, coaching_relationship_id,
                           active_lifecycle_program_id, pending_lifecycle_program_id,
                           pending_week_revision_id, legacy_program_id, updated_at
                    from program_agent_v2_client_pointers
                    where client_id = %s
                    """,
                    (client_id,),
                )
                row = cur.fetchone()
        if not row:
            return None
        keys = (
            "client_id",
            "coaching_relationship_id",
            "active_lifecycle_program_id",
            "pending_lifecycle_program_id",
            "pending_week_revision_id",
            "legacy_program_id",
            "updated_at",
        )
        return {k: (str(v) if hasattr(v, "hex") else v) for k, v in zip(keys, row)}
    except Exception:  # noqa: BLE001
        return None


def _mark_program_legacy_link(
    *,
    lifecycle_program_id: str,
    legacy_program_id: str | None,
    migration_origin: str,
    switched: bool = False,
) -> None:
    with psycopg.connect(_db_url(), autocommit=True) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                update program_agent_v2_programs
                set source_legacy_program_id = coalesce(%s, source_legacy_program_id),
                    replaces_legacy_program_id = coalesce(%s, replaces_legacy_program_id),
                    migration_origin = coalesce(%s, migration_origin),
                    switched_to_v2_at = case when %s then now() else switched_to_v2_at end,
                    updated_at = now()
                where id = %s::uuid
                """,
                (
                    legacy_program_id,
                    legacy_program_id if switched else None,
                    migration_origin,
                    switched,
                    lifecycle_program_id,
                ),
            )


def regenerate_client_program_v2(
    command: RegenerateClientProgramV2Command,
    *,
    coach_id: str,
    lifecycle_repository: ProgramAgentV2LifecycleRepository,
    model_client: InitialWeekPlannerModelClient,
    membership_checker: MembershipChecker,
    memory_repository: Any | None = None,
    snapshot: Mapping[str, Any] | None = None,
) -> RegeneratedProgramV2Result:
    if not regenerate_v2_pipeline_enabled():
        raise ProgramAgentV2RegenerationFeatureDisabledError(
            "Program Agent V2 regenerate is disabled"
        )
    if not membership_checker(coach_id, command.client_id):
        raise ProgramAgentV2RegenerationAuthorizationError("coach cannot access client")

    if snapshot is None:
        from app.services import coaching_plan_delivery

        try:
            snapshot = coaching_plan_delivery.build_snapshot_for_client(command.client_id)
        except LookupError as exc:
            raise ProgramAgentV2RegenerationValidationError(str(exc)) from exc
        except Exception as exc:  # noqa: BLE001
            raise ProgramAgentV2RegenerationValidationError("invalid or missing intake") from exc

    context = build_program_agent_v2_context(dict(snapshot))
    split_selection = select_initial_split(context)
    split, _augmentation_reasons = augmented_skeleton_for_context(
        context, get_split_skeleton(split_selection.split_id)
    )
    schedule = schedule_initial_week(context, split)

    memory_context = None
    if memory_enabled_from_settings() and memory_repository is not None:
        memory_context = load_approved_memory_context(
            client_id=command.client_id,
            coaching_relationship_id=command.coaching_relationship_id,
            as_of=_utcnow(),
            repository=memory_repository,
            coach_id=coach_id,
        )

    candidate_bundle = build_split_candidate_bundle(
        context=context,
        split=split,
        memory_context=memory_context,
    )

    decision = generate_initial_week_planning_decision_from_artifacts(
        context=context,
        split_selection=split_selection,
        split=split,
        schedule=schedule,
        candidate_bundle=candidate_bundle,
        model_client=model_client,
    )
    if isinstance(decision, InitialWeekPlanningBlocked):
        raise ProgramAgentV2RegenerationValidationError(
            "; ".join(decision.block_reasons) or "planning blocked"
        )

    assembled = assemble_initial_week_proposal(
        context=context,
        split_selection=split_selection,
        split=split,
        schedule=schedule,
        candidate_bundle=candidate_bundle,
        decision=decision,
    )
    reviewed = review_initial_week_quality(
        context=context,
        split_selection=split_selection,
        split=split,
        schedule=schedule,
        candidate_bundle=candidate_bundle,
        decision=decision,
        assembled=assembled,
    )
    if reviewed.status == QualityReviewStatus.REJECTED:
        raise ProgramAgentV2RegenerationValidationError("quality review rejected the program")
    if reviewed.quality_review.hard_failure_count > 0:
        raise ProgramAgentV2RegenerationValidationError("quality review hard failure")

    legacy_id = _load_legacy_active_program_id(command.client_id)
    # Lazy re-regenerate: archive any prior non-archived V2 lifecycle for this relationship.
    with psycopg.connect(_db_url(), autocommit=True) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                update program_agent_v2_programs
                set lifecycle_status = 'archived',
                    archived_at = coalesce(archived_at, now()),
                    updated_at = now()
                where coaching_relationship_id = %s
                  and archived_at is null
                """,
                (command.coaching_relationship_id,),
            )

    create_cmd = CreateInitialProgramCommand(
        context=context,
        reviewed_week=reviewed,
        client_id=command.client_id,
        coach_id=coach_id,
        coaching_relationship_id=command.coaching_relationship_id,
        idempotency_key=command.idempotency_key,
        actor_id=command.actor_id,
    )
    try:
        record = create_program_from_reviewed_week(
            create_cmd,
            repository=lifecycle_repository,
            lifecycle_enabled=True,
        )
    except ProgramAgentV2LifecycleFeatureDisabledError as exc:
        raise ProgramAgentV2RegenerationFeatureDisabledError(exc.message) from exc
    except ProgramAgentV2LifecycleValidationError as exc:
        raise ProgramAgentV2RegenerationValidationError(exc.message) from exc

    week = record.weeks[0]
    _mark_program_legacy_link(
        lifecycle_program_id=record.program_id,
        legacy_program_id=legacy_id,
        migration_origin=command.migration_origin,
        switched=False,
    )
    upsert_client_pointer(
        client_id=command.client_id,
        coaching_relationship_id=command.coaching_relationship_id,
        pending_lifecycle_program_id=record.program_id,
        pending_week_revision_id=week.week_revision_id,
        legacy_program_id=legacy_id,
    )

    view = reviewed_week_to_coach_program_view(
        reviewed,
        lifecycle_program_id=record.program_id,
        week_revision_id=week.week_revision_id,
        requires_coach_review=bool(week.requires_coach_review),
        review_reasons=tuple(week.review_reasons),
        lifecycle_status=week.lifecycle_status.value
        if hasattr(week.lifecycle_status, "value")
        else str(week.lifecycle_status),
    )
    return RegeneratedProgramV2Result(
        program_view=view,
        lifecycle_program_id=record.program_id,
        week_revision_id=week.week_revision_id,
        week_number=int(week.week_number),
        lock_version=int(record.lock_version),
        lifecycle_status=str(
            week.lifecycle_status.value
            if hasattr(week.lifecycle_status, "value")
            else week.lifecycle_status
        ),
        requires_coach_review=bool(week.requires_coach_review),
        review_reasons=tuple(week.review_reasons),
        legacy_program_id=legacy_id,
        legacy_still_active=legacy_id is not None,
        client_still_on_legacy=True,
    )


def publish_regenerated_program_v2(
    command: PublishRegeneratedProgramV2Command,
    *,
    coach_id: str,
    lifecycle_repository: ProgramAgentV2LifecycleRepository,
    membership_checker: MembershipChecker,
) -> PublishedProgramV2Result:
    if not regenerate_v2_pipeline_enabled():
        raise ProgramAgentV2RegenerationFeatureDisabledError(
            "Program Agent V2 regenerate is disabled"
        )
    if not membership_checker(coach_id, command.client_id):
        raise ProgramAgentV2RegenerationAuthorizationError("coach cannot access client")

    lifecycle = lifecycle_repository.load_lifecycle(
        command.lifecycle_program_id, coach_id=coach_id
    )
    if lifecycle.client_id != command.client_id:
        raise ProgramAgentV2RegenerationAuthorizationError("client mismatch")

    week_row = lifecycle_repository.load_week_revision_by_id(command.week_revision_id)
    if week_row.program_id != command.lifecycle_program_id:
        raise ProgramAgentV2RegenerationValidationError("week revision program mismatch")

    ack = command.acknowledged_review_codes
    if week_row.requires_coach_review and not ack:
        ack = tuple(week_row.review_reasons_json)

    approved = approve_program_week(
        ApproveWeekCommand(
            program_id=command.lifecycle_program_id,
            week_revision_id=command.week_revision_id,
            expected_program_lock_version=command.expected_program_lock_version,
            acknowledged_review_codes=ack,
            idempotency_key=f"{command.idempotency_key}:approve",
            actor_id=command.actor_id,
        ),
        repository=lifecycle_repository,
        lifecycle_enabled=True,
    )
    lifecycle = lifecycle_repository.load_lifecycle(
        command.lifecycle_program_id, coach_id=coach_id
    )
    activated = activate_program_week(
        ActivateWeekCommand(
            program_id=command.lifecycle_program_id,
            week_revision_id=command.week_revision_id,
            expected_program_lock_version=lifecycle.lock_version,
            idempotency_key=f"{command.idempotency_key}:activate",
            actor_id=command.actor_id,
        ),
        repository=lifecycle_repository,
        lifecycle_enabled=True,
    )

    pointer = load_client_pointer(command.client_id) or {}
    legacy_id = pointer.get("legacy_program_id") or _load_legacy_active_program_id(command.client_id)
    legacy_archived = False
    if legacy_id:
        try:
            _archive_legacy_program(command.client_id)
            legacy_archived = True
        except Exception:  # noqa: BLE001
            legacy_archived = False

    _mark_program_legacy_link(
        lifecycle_program_id=command.lifecycle_program_id,
        legacy_program_id=str(legacy_id) if legacy_id else None,
        migration_origin="regenerate",
        switched=True,
    )
    upsert_client_pointer(
        client_id=command.client_id,
        coaching_relationship_id=lifecycle.coaching_relationship_id,
        active_lifecycle_program_id=command.lifecycle_program_id,
        legacy_program_id=str(legacy_id) if legacy_id else None,
        clear_pending=True,
    )

    artifact = lifecycle_repository.load_artifact(command.week_revision_id, coach_id=coach_id)
    if week_row.origin == ProgramWeekOrigin.INITIAL_GENERATION:
        source = ReviewedInitialWeek.model_validate(artifact.artifact_json)
        view = reviewed_week_to_coach_program_view(
            source,
            lifecycle_program_id=command.lifecycle_program_id,
            week_revision_id=command.week_revision_id,
            lifecycle_status="active",
        )
    else:
        source = AdaptedWeekTwo.model_validate(artifact.artifact_json)
        view = adapted_week_to_coach_program_view(
            source,
            lifecycle_program_id=command.lifecycle_program_id,
            week_revision_id=command.week_revision_id,
            lifecycle_status="active",
        )

    return PublishedProgramV2Result(
        program_view=view,
        lifecycle_program_id=command.lifecycle_program_id,
        week_revision_id=command.week_revision_id,
        week_number=int(activated.week_number),
        lock_version=int(
            lifecycle_repository.load_lifecycle(
                command.lifecycle_program_id, coach_id=coach_id
            ).lock_version
        ),
        legacy_program_id=str(legacy_id) if legacy_id else None,
        legacy_archived=legacy_archived,
    )


def get_current_coaching_program(
    *,
    client_id: str,
    lifecycle_repository: ProgramAgentV2LifecycleRepository | None = None,
    coach_id: str | None = None,
    for_client: bool = False,
) -> dict[str, Any] | None:
    """Unified program read: active V2 → pending V2 (coach only) → legacy."""
    pointer = load_client_pointer(client_id)
    if pointer and pointer.get("active_lifecycle_program_id") and lifecycle_repository is not None:
        program_id = str(pointer["active_lifecycle_program_id"])
        try:
            lifecycle = lifecycle_repository.load_lifecycle(
                program_id,
                coach_id=coach_id,
                client_id=client_id if for_client else None,
            )
        except Exception:  # noqa: BLE001
            lifecycle = None
        if lifecycle and lifecycle.current_active_week_number:
            week_num = int(lifecycle.current_active_week_number)
            row = lifecycle_repository.load_current_week_revision(program_id, week_num)
            if row.lifecycle_status == ProgramWeekLifecycleStatus.ACTIVE:
                artifact = lifecycle_repository.load_artifact(
                    row.id,
                    coach_id=coach_id,
                    client_id=client_id if for_client else None,
                )
                if row.origin == ProgramWeekOrigin.INITIAL_GENERATION:
                    source: ReviewedInitialWeek | AdaptedWeekTwo = ReviewedInitialWeek.model_validate(
                        artifact.artifact_json
                    )
                else:
                    source = AdaptedWeekTwo.model_validate(artifact.artifact_json)
                view = active_v2_week_to_client_program_view(
                    source=source,
                    lifecycle_program_id=program_id,
                    week_revision_id=row.id,
                )
                return strip_internal_fields(view) if for_client else view

    if (
        not for_client
        and pointer
        and pointer.get("pending_lifecycle_program_id")
        and pointer.get("pending_week_revision_id")
        and lifecycle_repository is not None
        and coach_id
    ):
        program_id = str(pointer["pending_lifecycle_program_id"])
        revision_id = str(pointer["pending_week_revision_id"])
        try:
            row = lifecycle_repository.load_week_revision_by_id(revision_id)
            artifact = lifecycle_repository.load_artifact(revision_id, coach_id=coach_id)
            if row.origin == ProgramWeekOrigin.INITIAL_GENERATION:
                reviewed = ReviewedInitialWeek.model_validate(artifact.artifact_json)
                return reviewed_week_to_coach_program_view(
                    reviewed,
                    lifecycle_program_id=program_id,
                    week_revision_id=revision_id,
                    requires_coach_review=row.requires_coach_review,
                    review_reasons=tuple(row.review_reasons_json),
                    lifecycle_status=row.lifecycle_status.value,
                )
            adapted = AdaptedWeekTwo.model_validate(artifact.artifact_json)
            return adapted_week_to_coach_program_view(
                adapted,
                lifecycle_program_id=program_id,
                week_revision_id=revision_id,
                requires_coach_review=row.requires_coach_review,
                review_reasons=tuple(row.review_reasons_json),
                lifecycle_status=row.lifecycle_status.value,
            )
        except Exception:  # noqa: BLE001
            pass

    try:
        from app.services import coaching_programs

        return coaching_programs._active_program(client_id)  # noqa: SLF001
    except Exception:  # noqa: BLE001
        return None


def relationship_id_for_client(client_id: str) -> str:
    """Canonical V2 relationship key for a coaching_clients row.

    Lifecycle contracts require a snake/kebab-safe id token (no colons).
    """
    token = client_id.strip().replace(":", "-").replace("/", "-")
    if not token.startswith("rel-"):
        return f"rel-{token}"
    return token


__all__ = [
    "ProgramAgentV2RegenerationAuthorizationError",
    "ProgramAgentV2RegenerationError",
    "ProgramAgentV2RegenerationFeatureDisabledError",
    "ProgramAgentV2RegenerationValidationError",
    "PublishRegeneratedProgramV2Command",
    "PublishedProgramV2Result",
    "RegenerateClientProgramV2Command",
    "RegeneratedProgramV2Result",
    "get_current_coaching_program",
    "load_client_pointer",
    "publish_regenerated_program_v2",
    "regenerate_client_program_v2",
    "relationship_id_for_client",
    "upsert_client_pointer",
]
