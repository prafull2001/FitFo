"""Program Agent V2 Step 12 — lifecycle service orchestration."""

from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from typing import Any

from app.services.program_agent_v2_adaptation_contracts import AdaptedWeekTwo
from app.services.program_agent_v2_adaptation_prompt import WEEKLY_ADAPTATION_PROMPT_VERSION
from app.services.program_agent_v2_lifecycle_contracts import (
    ActivateWeekCommand,
    ApproveWeekCommand,
    CompleteWeekCommand,
    CreateInitialProgramCommand,
    LifecycleActorType,
    LifecycleEventType,
    LifecycleOperation,
    ProgramAgentV2LifecycleArtifactMismatchError,
    ProgramAgentV2LifecycleFeatureDisabledError,
    ProgramAgentV2LifecycleNotFoundError,
    ProgramAgentV2LifecycleStateTransitionError,
    ProgramAgentV2LifecycleValidationError,
    ProgramLifecycleRecord,
    ProgramLifecycleStatus,
    ProgramWeekLifecycleStatus,
    ProgramWeekOrigin,
    ProgramWeekRevisionSummary,
    RejectWeekCommand,
    StageAdaptedWeekCommand,
    artifact_schema_for_origin,
    fingerprint_adapted_week,
    fingerprint_program_agent_v2_context,
    fingerprint_reviewed_initial_week,
    reviewed_week_artifact_json,
    validate_approval_acknowledgement,
)
from app.services.program_agent_v2_lifecycle_repository import (
    ProgramAgentV2LifecycleRepository,
    WeekRevisionRow,
)
from app.services.program_agent_v2_quality_contracts import (
    QualityReviewStatus,
    ReviewedInitialWeek,
)


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _request_fingerprint(payload: Any) -> str:
    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":"), default=str)
    return hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def _ensure_lifecycle_enabled(*, lifecycle_enabled: bool) -> None:
    if not lifecycle_enabled:
        raise ProgramAgentV2LifecycleFeatureDisabledError("lifecycle feature disabled")


def _week_summary_from_repo(
    repo: ProgramAgentV2LifecycleRepository,
    week_revision_id: str,
) -> ProgramWeekRevisionSummary:
    return repo.summarize_week_revision(week_revision_id)


def _verify_artifact_fingerprint(row: WeekRevisionRow) -> None:
    if row.origin == ProgramWeekOrigin.INITIAL_GENERATION:
        reviewed = ReviewedInitialWeek.model_validate(row.artifact_json)
        computed = fingerprint_reviewed_initial_week(reviewed)
    else:
        adapted = AdaptedWeekTwo.model_validate(row.artifact_json)
        computed = fingerprint_adapted_week(adapted)
    if computed != row.artifact_fingerprint:
        raise ProgramAgentV2LifecycleArtifactMismatchError("artifact fingerprint mismatch")


def create_program_from_reviewed_week(
    command: CreateInitialProgramCommand,
    *,
    repository: ProgramAgentV2LifecycleRepository,
    lifecycle_enabled: bool,
) -> ProgramLifecycleRecord:
    _ensure_lifecycle_enabled(lifecycle_enabled=lifecycle_enabled)
    reviewed = command.reviewed_week
    if reviewed.status == QualityReviewStatus.REJECTED:
        raise ProgramAgentV2LifecycleValidationError("rejected reviewed week cannot be persisted")
    if reviewed.quality_review.hard_failure_count > 0:
        raise ProgramAgentV2LifecycleValidationError("hard-failure reviewed week cannot be persisted")

    context_fp = fingerprint_program_agent_v2_context(command.context)
    week_fp = fingerprint_reviewed_initial_week(reviewed)
    artifact_json = reviewed_week_artifact_json(reviewed)
    request_fp = _request_fingerprint(
        {
            "context_fp": context_fp,
            "week_fp": week_fp,
            "client_id": command.client_id,
            "coach_id": command.coach_id,
            "relationship_id": command.coaching_relationship_id,
        }
    )
    with repository.transaction():
        existing = repository.resolve_idempotency(
            actor_id=command.actor_id,
            program_id=command.coaching_relationship_id,
            operation=LifecycleOperation.CREATE_PROGRAM,
            idempotency_key=command.idempotency_key,
            request_fingerprint=request_fp,
        )
        if existing:
            return repository.load_lifecycle(existing, coach_id=command.coach_id)
        return repository.create_program(
            client_id=command.client_id,
            coach_id=command.coach_id,
            coaching_relationship_id=command.coaching_relationship_id,
            initial_context_json=command.context.model_dump(mode="json"),
            initial_context_fingerprint=context_fp,
            week_revision={
                "week_number": 1,
                "revision_number": 1,
                "lifecycle_status": ProgramWeekLifecycleStatus.PENDING_APPROVAL.value,
                "origin": ProgramWeekOrigin.INITIAL_GENERATION.value,
                "artifact_schema_version": artifact_schema_for_origin(
                    ProgramWeekOrigin.INITIAL_GENERATION
                ),
                "artifact_json": artifact_json,
                "artifact_fingerprint": week_fp,
                "source_week_revision_id": None,
                "source_program_fingerprint": week_fp,
                "source_compiled_results_fingerprint": None,
                "requires_coach_review": reviewed.final_requires_coach_review,
                "review_reasons": list(reviewed.final_review_reasons),
            },
            actor_id=command.actor_id,
            idempotency_key=command.idempotency_key,
            request_fingerprint=request_fp,
        )


def approve_program_week(
    command: ApproveWeekCommand,
    *,
    repository: ProgramAgentV2LifecycleRepository,
    lifecycle_enabled: bool,
) -> ProgramWeekRevisionSummary:
    _ensure_lifecycle_enabled(lifecycle_enabled=lifecycle_enabled)
    request_fp = _request_fingerprint(
        {
            "week_revision_id": command.week_revision_id,
            "ack": command.acknowledged_review_codes,
            "note": command.acknowledgement_note,
        }
    )
    with repository.transaction():
        existing = repository.resolve_idempotency(
            actor_id=command.actor_id,
            program_id=command.program_id,
            operation=LifecycleOperation.APPROVE_WEEK,
            idempotency_key=command.idempotency_key,
            request_fingerprint=request_fp,
        )
        if existing:
            return _week_summary_from_repo(repository, existing)

        row = repository.load_week_revision_by_id(command.week_revision_id)
        if row.program_id != command.program_id:
            raise ProgramAgentV2LifecycleValidationError("week revision program mismatch")
        if not row.is_current_revision:
            raise ProgramAgentV2LifecycleStateTransitionError("only current revision may be approved")
        if row.lifecycle_status != ProgramWeekLifecycleStatus.PENDING_APPROVAL:
            raise ProgramAgentV2LifecycleStateTransitionError("only pending_approval may be approved")
        _verify_artifact_fingerprint(row)

        ack_issues = validate_approval_acknowledgement(
            requires_coach_review=row.requires_coach_review,
            review_reasons=row.review_reasons_json,
            acknowledged_review_codes=command.acknowledged_review_codes,
            acknowledgement_note=command.acknowledgement_note,
        )
        if ack_issues:
            raise ProgramAgentV2LifecycleValidationError(ack_issues[0], issues=tuple(ack_issues))

        repository.compare_and_set_program(
            program_id=command.program_id,
            expected_lock_version=command.expected_program_lock_version,
            updates={},
        )
        updated = repository.approve_week_revision(
            command.week_revision_id,
            approved_by=command.actor_id,
            approved_at=_utcnow(),
        )
        repository.insert_event(
            program_id=command.program_id,
            week_revision_id=updated.id,
            generation_run_id=None,
            event_type=LifecycleEventType.WEEK_APPROVED,
            actor_id=command.actor_id,
            actor_type=LifecycleActorType.COACH,
            idempotency_key=command.idempotency_key,
            previous_status=ProgramWeekLifecycleStatus.PENDING_APPROVAL.value,
            new_status=ProgramWeekLifecycleStatus.APPROVED_LOCKED.value,
        )
        if command.acknowledged_review_codes:
            repository.insert_event(
                program_id=command.program_id,
                week_revision_id=updated.id,
                generation_run_id=None,
                event_type=LifecycleEventType.REVIEW_ACKNOWLEDGED,
                actor_id=command.actor_id,
                actor_type=LifecycleActorType.COACH,
                idempotency_key=command.idempotency_key,
                previous_status=None,
                new_status=None,
                safe_details_json={"codes": list(command.acknowledged_review_codes)},
            )
        repository.store_idempotency(
            actor_id=command.actor_id,
            program_id=command.program_id,
            operation=LifecycleOperation.APPROVE_WEEK,
            idempotency_key=command.idempotency_key,
            request_fingerprint=request_fp,
            result_ref=updated.id,
        )
        return _week_summary_from_repo(repository, updated.id)


def reject_program_week(
    command: RejectWeekCommand,
    *,
    repository: ProgramAgentV2LifecycleRepository,
    lifecycle_enabled: bool,
) -> ProgramWeekRevisionSummary:
    _ensure_lifecycle_enabled(lifecycle_enabled=lifecycle_enabled)
    request_fp = _request_fingerprint({"week_revision_id": command.week_revision_id, "reason": command.reason})
    with repository.transaction():
        existing = repository.resolve_idempotency(
            actor_id=command.actor_id,
            program_id=command.program_id,
            operation=LifecycleOperation.REJECT_WEEK,
            idempotency_key=command.idempotency_key,
            request_fingerprint=request_fp,
        )
        if existing:
            return _week_summary_from_repo(repository, existing)

        row = repository.load_week_revision_by_id(command.week_revision_id)
        if row.program_id != command.program_id:
            raise ProgramAgentV2LifecycleValidationError("week revision program mismatch")
        if row.lifecycle_status != ProgramWeekLifecycleStatus.PENDING_APPROVAL:
            raise ProgramAgentV2LifecycleStateTransitionError("only pending_approval may be rejected")

        repository.compare_and_set_program(
            program_id=command.program_id,
            expected_lock_version=command.expected_program_lock_version,
            updates={},
        )
        updated = repository.reject_week_revision(
            command.week_revision_id,
            rejected_by=command.actor_id,
            rejected_at=_utcnow(),
            rejection_reason=command.reason,
        )
        repository.insert_event(
            program_id=command.program_id,
            week_revision_id=updated.id,
            generation_run_id=None,
            event_type=LifecycleEventType.WEEK_REJECTED,
            actor_id=command.actor_id,
            actor_type=LifecycleActorType.COACH,
            idempotency_key=command.idempotency_key,
            previous_status=ProgramWeekLifecycleStatus.PENDING_APPROVAL.value,
            new_status=ProgramWeekLifecycleStatus.REJECTED.value,
        )
        repository.store_idempotency(
            actor_id=command.actor_id,
            program_id=command.program_id,
            operation=LifecycleOperation.REJECT_WEEK,
            idempotency_key=command.idempotency_key,
            request_fingerprint=request_fp,
            result_ref=updated.id,
        )
        return _week_summary_from_repo(repository, updated.id)


def activate_program_week(
    command: ActivateWeekCommand,
    *,
    repository: ProgramAgentV2LifecycleRepository,
    lifecycle_enabled: bool,
) -> ProgramWeekRevisionSummary:
    _ensure_lifecycle_enabled(lifecycle_enabled=lifecycle_enabled)
    request_fp = _request_fingerprint({"week_revision_id": command.week_revision_id})
    with repository.transaction():
        existing = repository.resolve_idempotency(
            actor_id=command.actor_id,
            program_id=command.program_id,
            operation=LifecycleOperation.ACTIVATE_WEEK,
            idempotency_key=command.idempotency_key,
            request_fingerprint=request_fp,
        )
        if existing:
            return _week_summary_from_repo(repository, existing)

        row = repository.load_week_revision_by_id(command.week_revision_id)
        if row.program_id != command.program_id:
            raise ProgramAgentV2LifecycleValidationError("week revision program mismatch")
        if row.lifecycle_status != ProgramWeekLifecycleStatus.APPROVED_LOCKED:
            raise ProgramAgentV2LifecycleStateTransitionError("only approved_locked may activate")
        _verify_artifact_fingerprint(row)
        if repository.get_active_week_revision(command.program_id) is not None:
            raise ProgramAgentV2LifecycleStateTransitionError("only one active week allowed")
        if row.week_number > 1:
            prior = repository.load_current_week_revision(command.program_id, row.week_number - 1)
            if prior.lifecycle_status != ProgramWeekLifecycleStatus.COMPLETED:
                raise ProgramAgentV2LifecycleStateTransitionError(
                    "previous week must be completed before activation"
                )

        repository.compare_and_set_program(
            program_id=command.program_id,
            expected_lock_version=command.expected_program_lock_version,
            updates={
                "lifecycle_status": ProgramLifecycleStatus.ACTIVE,
                "current_active_week_number": row.week_number,
            },
        )
        updated = repository.activate_week_revision(
            command.week_revision_id,
            activated_at=_utcnow(),
        )
        repository.insert_event(
            program_id=command.program_id,
            week_revision_id=updated.id,
            generation_run_id=None,
            event_type=LifecycleEventType.WEEK_ACTIVATED,
            actor_id=command.actor_id,
            actor_type=LifecycleActorType.COACH,
            idempotency_key=command.idempotency_key,
            previous_status=ProgramWeekLifecycleStatus.APPROVED_LOCKED.value,
            new_status=ProgramWeekLifecycleStatus.ACTIVE.value,
        )
        repository.store_idempotency(
            actor_id=command.actor_id,
            program_id=command.program_id,
            operation=LifecycleOperation.ACTIVATE_WEEK,
            idempotency_key=command.idempotency_key,
            request_fingerprint=request_fp,
            result_ref=updated.id,
        )
        return _week_summary_from_repo(repository, updated.id)


def complete_program_week(
    command: CompleteWeekCommand,
    *,
    repository: ProgramAgentV2LifecycleRepository,
    lifecycle_enabled: bool,
) -> ProgramWeekRevisionSummary:
    _ensure_lifecycle_enabled(lifecycle_enabled=lifecycle_enabled)
    request_fp = _request_fingerprint({"week_revision_id": command.week_revision_id})
    with repository.transaction():
        existing = repository.resolve_idempotency(
            actor_id=command.actor_id,
            program_id=command.program_id,
            operation=LifecycleOperation.COMPLETE_WEEK,
            idempotency_key=command.idempotency_key,
            request_fingerprint=request_fp,
        )
        if existing:
            return _week_summary_from_repo(repository, existing)

        row = repository.load_week_revision_by_id(command.week_revision_id)
        if row.program_id != command.program_id:
            raise ProgramAgentV2LifecycleValidationError("week revision program mismatch")
        if row.lifecycle_status != ProgramWeekLifecycleStatus.ACTIVE:
            raise ProgramAgentV2LifecycleStateTransitionError("only active week may complete")
        _verify_artifact_fingerprint(row)

        repository.compare_and_set_program(
            program_id=command.program_id,
            expected_lock_version=command.expected_program_lock_version,
            updates={"current_active_week_number": None},
        )
        updated = repository.complete_week_revision(
            command.week_revision_id,
            completed_at=_utcnow(),
        )
        repository.insert_event(
            program_id=command.program_id,
            week_revision_id=updated.id,
            generation_run_id=None,
            event_type=LifecycleEventType.WEEK_COMPLETED,
            actor_id=command.actor_id,
            actor_type=LifecycleActorType.COACH,
            idempotency_key=command.idempotency_key,
            previous_status=ProgramWeekLifecycleStatus.ACTIVE.value,
            new_status=ProgramWeekLifecycleStatus.COMPLETED.value,
        )
        repository.store_idempotency(
            actor_id=command.actor_id,
            program_id=command.program_id,
            operation=LifecycleOperation.COMPLETE_WEEK,
            idempotency_key=command.idempotency_key,
            request_fingerprint=request_fp,
            result_ref=updated.id,
        )
        return _week_summary_from_repo(repository, updated.id)


def stage_adapted_week_revision(
    command: StageAdaptedWeekCommand,
    *,
    repository: ProgramAgentV2LifecycleRepository,
    lifecycle_enabled: bool,
) -> ProgramWeekRevisionSummary:
    _ensure_lifecycle_enabled(lifecycle_enabled=lifecycle_enabled)
    source = repository.load_week_revision_by_id(command.source_week_revision_id)
    if source.program_id != command.program_id:
        raise ProgramAgentV2LifecycleValidationError("source revision program mismatch")
    if not source.is_current_revision:
        raise ProgramAgentV2LifecycleStateTransitionError("source revision must be current")
    if source.lifecycle_status in {
        ProgramWeekLifecycleStatus.REJECTED,
        ProgramWeekLifecycleStatus.SUPERSEDED,
    }:
        raise ProgramAgentV2LifecycleStateTransitionError("source revision cannot be rejected or superseded")

    adapted = command.adapted_week
    if adapted.proposal.week_number != source.week_number + 1:
        raise ProgramAgentV2LifecycleValidationError("target week must be source week + 1")
    if adapted.proposal.week_number != 2:
        raise ProgramAgentV2LifecycleValidationError("target week must be 2")

    expected_source_fp = source.artifact_fingerprint
    if adapted.decision.source_program_fingerprint != expected_source_fp:
        raise ProgramAgentV2LifecycleArtifactMismatchError("source fingerprint mismatch")

    artifact_json = adapted.model_dump(mode="json")
    artifact_fp = fingerprint_adapted_week(adapted)
    compiled_fp = adapted.provenance.source_compiled_results_fingerprint

    request_fp = _request_fingerprint(
        {
            "source_week_revision_id": command.source_week_revision_id,
            "artifact_fp": artifact_fp,
        }
    )
    with repository.transaction():
        existing = repository.resolve_idempotency(
            actor_id=command.actor_id,
            program_id=command.program_id,
            operation=LifecycleOperation.STAGE_ADAPTED_WEEK,
            idempotency_key=command.idempotency_key,
            request_fingerprint=request_fp,
        )
        if existing:
            return _week_summary_from_repo(repository, existing)

        repository.compare_and_set_program(
            program_id=command.program_id,
            expected_lock_version=command.expected_program_lock_version,
            updates={"latest_staged_week_number": adapted.proposal.week_number},
        )
        repository.assert_no_target_week_conflict(command.program_id, adapted.proposal.week_number)
        lifecycle = repository.load_lifecycle(command.program_id, coach_id=command.actor_id)
        target_revisions = [
            w.revision_number
            for w in lifecycle.weeks
            if w.week_number == adapted.proposal.week_number
        ]
        next_revision = (max(target_revisions) if target_revisions else 0) + 1
        supersede_ids: tuple[str, ...] = ()
        try:
            rejected_current = repository.load_current_week_revision(
                command.program_id, adapted.proposal.week_number
            )
            if rejected_current.lifecycle_status == ProgramWeekLifecycleStatus.REJECTED:
                supersede_ids = (rejected_current.id,)
        except ProgramAgentV2LifecycleNotFoundError:
            pass
        inserted = repository.insert_week_revision(
            program_id=command.program_id,
            week_number=adapted.proposal.week_number,
            revision_number=next_revision,
            lifecycle_status=ProgramWeekLifecycleStatus.PENDING_APPROVAL,
            origin=ProgramWeekOrigin.WEEKLY_ADAPTATION,
            artifact_schema_version=artifact_schema_for_origin(ProgramWeekOrigin.WEEKLY_ADAPTATION),
            artifact_json=artifact_json,
            artifact_fingerprint=artifact_fp,
            source_week_revision_id=source.id,
            source_program_fingerprint=expected_source_fp,
            source_compiled_results_fingerprint=compiled_fp,
            adaptation_prompt_version=WEEKLY_ADAPTATION_PROMPT_VERSION,
            requires_coach_review=adapted.requires_coach_review,
            review_reasons=adapted.review_reasons,
            created_by=command.actor_id,
            supersede_revision_ids=supersede_ids,
        )
        repository.insert_event(
            program_id=command.program_id,
            week_revision_id=inserted.id,
            generation_run_id=None,
            event_type=LifecycleEventType.WEEK_STAGED,
            actor_id=command.actor_id,
            actor_type=LifecycleActorType.COACH,
            idempotency_key=command.idempotency_key,
            previous_status=None,
            new_status=ProgramWeekLifecycleStatus.PENDING_APPROVAL.value,
        )
        repository.store_idempotency(
            actor_id=command.actor_id,
            program_id=command.program_id,
            operation=LifecycleOperation.STAGE_ADAPTED_WEEK,
            idempotency_key=command.idempotency_key,
            request_fingerprint=request_fp,
            result_ref=inserted.id,
        )
        return _week_summary_from_repo(repository, inserted.id)


def verify_reviewed_week_for_creation(reviewed) -> None:  # noqa: ANN001
    if reviewed.status == QualityReviewStatus.REJECTED:
        raise ProgramAgentV2LifecycleValidationError("rejected reviewed week")
    if reviewed.quality_review.hard_failure_count > 0:
        raise ProgramAgentV2LifecycleValidationError("hard failures present")


__all__ = [
    "activate_program_week",
    "approve_program_week",
    "complete_program_week",
    "create_program_from_reviewed_week",
    "reject_program_week",
    "stage_adapted_week_revision",
    "verify_reviewed_week_for_creation",
]
