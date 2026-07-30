"""Program Agent V2 Step 12 — next-week generation orchestrator."""

from __future__ import annotations

import hashlib
import json
from typing import Any, Protocol, runtime_checkable

from app.services.program_agent_v2_adaptation import (
    fingerprint_compiled_weekly_results,
    generate_week_two_adaptation,
    validate_adapted_week_two,
)
from app.services.program_agent_v2_adaptation_contracts import WeeklyAdaptationBlocked
from app.services.program_agent_v2_adaptation_prompt import WEEKLY_ADAPTATION_PROMPT_VERSION
from app.services.program_agent_v2_candidates import build_split_candidate_bundle
from app.services.program_agent_v2_context import ProgramAgentV2Context
from app.services.program_agent_v2_lifecycle_contracts import (
    GenerationRunStatus,
    LifecycleActorType,
    LifecycleEventType,
    LifecycleOperation,
    ProgramAgentV2LifecycleConcurrencyError,
    ProgramAgentV2LifecycleFeatureDisabledError,
    ProgramAgentV2LifecycleValidationError,
    ProgramWeekArtifactRecord,
    ProgramWeekLifecycleStatus,
    ProgramWeekOrigin,
    ProgramWeekRevisionSummary,
    adapted_week_artifact_json,
    artifact_schema_for_origin,
    fingerprint_adapted_week,
)
from app.services.program_agent_v2_lifecycle_repository import (
    ProgramAgentV2LifecycleRepository,
)
from app.services.program_agent_v2_planner import (
    InitialWeekPlannerModelClient,
    ProgramAgentV2ModelUnavailableError,
    ProgramAgentV2PlannerTransportError,
)
from app.services.program_agent_v2_quality_contracts import ReviewedInitialWeek
from app.services.program_agent_v2_schedule import schedule_initial_week
from app.services.program_agent_v2_split_selection import select_initial_split
from app.services.program_agent_v2_splits import get_split_skeleton
from app.services.program_agent_v2_skeleton_builder import (
    augmented_skeleton_for_context,
)
from app.services.program_agent_v2_weekly_results import compile_weekly_results
from app.services.program_agent_v2_weekly_results_contracts import (
    WeeklyClientCheckIn,
    WeeklyExecutionInput,
    WorkoutExecutionRecord,
    WorkoutExecutionStatus,
)


@runtime_checkable
class ProgramAgentV2WeeklyExecutionSource(Protocol):
    def build_weekly_execution_input(
        self,
        *,
        program_id: str,
        source_week_revision: ProgramWeekArtifactRecord,
    ) -> WeeklyExecutionInput: ...


class MissingEvidenceWeeklyExecutionSource:
    """Honest empty execution source when stored logs/check-ins are unavailable."""

    def build_weekly_execution_input(
        self,
        *,
        program_id: str,
        source_week_revision: ProgramWeekArtifactRecord,
    ) -> WeeklyExecutionInput:
        _ = program_id
        reviewed = ReviewedInitialWeek.model_validate(source_week_revision.artifact_json)
        workouts = tuple(
            WorkoutExecutionRecord(
                workout_id=workout.workout_id,
                status=WorkoutExecutionStatus.NOT_STARTED,
                exercises=(),
            )
            for workout in reviewed.assembled.proposal.week.workouts
        )
        return WeeklyExecutionInput(
            completed_week_number=1,
            workouts=workouts,
            check_in=WeeklyClientCheckIn(submitted=False),
        )


def _load_reviewed_week(artifact: ProgramWeekArtifactRecord) -> ReviewedInitialWeek:
    return ReviewedInitialWeek.model_validate(artifact.artifact_json)


def _week_summary(
    repository: ProgramAgentV2LifecycleRepository,
    week_revision_id: str,
) -> ProgramWeekRevisionSummary:
    return repository.summarize_week_revision(week_revision_id)


def _request_fingerprint(payload: object) -> str:
    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":"), default=str)
    return hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def _commit_fail_generation(
    repository: ProgramAgentV2LifecycleRepository,
    *,
    generation_run_id: str,
    program_id: str,
    source_week_revision_id: str,
    actor_id: str,
    idempotency_key: str,
    safe_error_code: str,
    include_event: bool = True,
) -> None:
    with repository.transaction():
        repository.fail_generation_run(
            generation_run_id=generation_run_id,
            safe_error_code=safe_error_code,
        )
        if include_event:
            repository.insert_event(
                program_id=program_id,
                week_revision_id=source_week_revision_id,
                generation_run_id=generation_run_id,
                event_type=LifecycleEventType.GENERATION_FAILED,
                actor_id=actor_id,
                actor_type=LifecycleActorType.COACH,
                idempotency_key=idempotency_key,
                previous_status=GenerationRunStatus.STARTED.value,
                new_status=GenerationRunStatus.FAILED.value,
                safe_details_json={"code": safe_error_code},
            )


def _commit_supersede_generation(
    repository: ProgramAgentV2LifecycleRepository,
    *,
    generation_run_id: str,
    program_id: str,
    source_week_revision_id: str,
    actor_id: str,
    idempotency_key: str,
    safe_error_code: str,
    previous_status: str,
) -> None:
    with repository.transaction():
        repository.supersede_generation_run(
            generation_run_id=generation_run_id,
            safe_error_code=safe_error_code,
        )
        repository.insert_event(
            program_id=program_id,
            week_revision_id=source_week_revision_id,
            generation_run_id=generation_run_id,
            event_type=LifecycleEventType.CONCURRENCY_CONFLICT,
            actor_id=actor_id,
            actor_type=LifecycleActorType.COACH,
            idempotency_key=idempotency_key,
            previous_status=previous_status,
            new_status=GenerationRunStatus.SUPERSEDED.value,
        )


def generate_and_stage_next_week(
    *,
    program_id: str,
    source_week_revision_id: str,
    expected_program_lock_version: int,
    idempotency_key: str,
    actor_id: str,
    repository: ProgramAgentV2LifecycleRepository,
    execution_source: ProgramAgentV2WeeklyExecutionSource,
    model_client: InitialWeekPlannerModelClient,
    lifecycle_enabled: bool,
    generation_enabled: bool,
    memory_context: Any | None = None,
) -> ProgramWeekRevisionSummary | WeeklyAdaptationBlocked:
    if not lifecycle_enabled:
        raise ProgramAgentV2LifecycleFeatureDisabledError("lifecycle feature disabled")
    if not generation_enabled:
        raise ProgramAgentV2LifecycleFeatureDisabledError("next week generation disabled")

    source_row = repository.load_week_revision_by_id(source_week_revision_id)
    if source_row.program_id != program_id:
        raise ProgramAgentV2LifecycleValidationError("source revision program mismatch")
    if not source_row.is_current_revision:
        raise ProgramAgentV2LifecycleValidationError("source revision must be current")
    if source_row.lifecycle_status not in {
        ProgramWeekLifecycleStatus.ACTIVE,
        ProgramWeekLifecycleStatus.COMPLETED,
    }:
        raise ProgramAgentV2LifecycleValidationError("source week must be active or completed")

    target_week_number = source_row.week_number + 1
    if target_week_number != 2:
        raise ProgramAgentV2LifecycleValidationError("target week must be 2")

    source_fp = source_row.artifact_fingerprint
    artifact = repository.load_artifact(source_week_revision_id, coach_id=actor_id)
    reviewed = _load_reviewed_week(artifact)

    # Phase A — no transaction: compile Step 10 with real fingerprint
    program = repository.load_program_row(program_id)
    context = ProgramAgentV2Context.model_validate(program.initial_context_json)
    execution_input = execution_source.build_weekly_execution_input(
        program_id=program_id,
        source_week_revision=artifact,
    )
    compiled = compile_weekly_results(reviewed_week=reviewed, execution=execution_input)

    if compiled.status.value == "blocked" or not compiled.ready_for_adaptation:
        return WeeklyAdaptationBlocked(
            schema_version="program_agent_v2_week2_adaptation_v1",
            status="blocked",
            block_reasons=("compiled weekly results blocked",),
            source_program_fingerprint=source_fp,
        )

    compiled_fp = fingerprint_compiled_weekly_results(compiled)

    request_fp = _request_fingerprint(
        {
            "source_week_revision_id": source_week_revision_id,
            "source_fp": source_fp,
            "compiled_fp": compiled_fp,
        }
    )

    completed = repository.find_completed_generation_run(
        program_id=program_id,
        source_week_revision_id=source_week_revision_id,
        source_program_fingerprint=source_fp,
        source_compiled_results_fingerprint=compiled_fp,
        idempotency_key=idempotency_key,
    )
    if completed and completed.staged_week_revision_id:
        return _week_summary(repository, completed.staged_week_revision_id)

    generation_run_id: str | None = None

    # Phase B — short transaction: lock, create gen run with real compiled fp
    with repository.transaction():
        idem = repository.resolve_idempotency(
            actor_id=actor_id,
            program_id=program_id,
            operation=LifecycleOperation.GENERATE_NEXT_WEEK,
            idempotency_key=idempotency_key,
            request_fingerprint=request_fp,
        )
        if idem:
            return _week_summary(repository, idem)

        locked = repository.load_program_row(program_id)
        if locked.lock_version != expected_program_lock_version:
            raise ProgramAgentV2LifecycleConcurrencyError("stale program lock version")
        repository.assert_no_target_week_conflict(program_id, target_week_number)
        run = repository.create_generation_run(
            program_id=program_id,
            source_week_revision_id=source_week_revision_id,
            target_week_number=target_week_number,
            source_program_fingerprint=source_fp,
            source_compiled_results_fingerprint=compiled_fp,
            idempotency_key=idempotency_key,
            started_by=actor_id,
        )
        generation_run_id = run.id
        repository.insert_event(
            program_id=program_id,
            week_revision_id=source_week_revision_id,
            generation_run_id=run.id,
            event_type=LifecycleEventType.GENERATION_STARTED,
            actor_id=actor_id,
            actor_type=LifecycleActorType.COACH,
            idempotency_key=idempotency_key,
            previous_status=source_row.lifecycle_status.value,
            new_status=GenerationRunStatus.STARTED.value,
        )

    assert not repository.in_transaction

    # Phase C — no transaction: candidates, model, validate
    split_selection = select_initial_split(context)
    split, _augmentation_reasons = augmented_skeleton_for_context(
        context, get_split_skeleton(split_selection.split_id)
    )
    schedule = schedule_initial_week(context, split)
    candidate_bundle = build_split_candidate_bundle(
        context=context,
        split=split,
        memory_context=memory_context,
    )

    try:
        result = generate_week_two_adaptation(
            context=context,
            previous_week=reviewed,
            weekly_results=compiled,
            split_selection=split_selection,
            split=split,
            schedule=schedule,
            candidate_bundle=candidate_bundle,
            model_client=model_client,
        )
    except ProgramAgentV2ModelUnavailableError:
        _commit_fail_generation(
            repository,
            generation_run_id=generation_run_id or "",
            program_id=program_id,
            source_week_revision_id=source_week_revision_id,
            actor_id=actor_id,
            idempotency_key=idempotency_key,
            safe_error_code="model_unavailable",
            include_event=False,
        )
        raise
    except ProgramAgentV2PlannerTransportError:
        _commit_fail_generation(
            repository,
            generation_run_id=generation_run_id or "",
            program_id=program_id,
            source_week_revision_id=source_week_revision_id,
            actor_id=actor_id,
            idempotency_key=idempotency_key,
            safe_error_code="planner_transport_error",
            include_event=False,
        )
        raise

    if isinstance(result, WeeklyAdaptationBlocked):
        _commit_fail_generation(
            repository,
            generation_run_id=generation_run_id or "",
            program_id=program_id,
            source_week_revision_id=source_week_revision_id,
            actor_id=actor_id,
            idempotency_key=idempotency_key,
            safe_error_code="adaptation_blocked",
        )
        return result

    validation_issues = validate_adapted_week_two(
        adapted=result,
        context=context,
        previous_week=reviewed,
        weekly_results=compiled,
        split_selection=split_selection,
        split=split,
        schedule=schedule,
        candidate_bundle=candidate_bundle,
    )
    if validation_issues:
        _commit_fail_generation(
            repository,
            generation_run_id=generation_run_id or "",
            program_id=program_id,
            source_week_revision_id=source_week_revision_id,
            actor_id=actor_id,
            idempotency_key=idempotency_key,
            safe_error_code="adaptation_validation_failed",
            include_event=False,
        )
        raise ProgramAgentV2LifecycleValidationError(
            "adapted week failed independent validation",
            issues=tuple(validation_issues),
        )

    # Phase D — short transaction: stage, complete run, idempotency
    fresh_source = repository.load_week_revision_by_id(source_week_revision_id)
    if not fresh_source.is_current_revision:
        _commit_supersede_generation(
            repository,
            generation_run_id=generation_run_id or "",
            program_id=program_id,
            source_week_revision_id=source_week_revision_id,
            actor_id=actor_id,
            idempotency_key=idempotency_key,
            safe_error_code="source_superseded",
            previous_status=fresh_source.lifecycle_status.value,
        )
        raise ProgramAgentV2LifecycleConcurrencyError("source revision changed during generation")

    fresh_program = repository.load_program_row(program_id)
    if fresh_program.lock_version != expected_program_lock_version:
        _commit_supersede_generation(
            repository,
            generation_run_id=generation_run_id or "",
            program_id=program_id,
            source_week_revision_id=source_week_revision_id,
            actor_id=actor_id,
            idempotency_key=idempotency_key,
            safe_error_code="stale_lock_version",
            previous_status=fresh_source.lifecycle_status.value,
        )
        raise ProgramAgentV2LifecycleConcurrencyError("program changed during generation")

    artifact_json = adapted_week_artifact_json(result)
    artifact_fp = fingerprint_adapted_week(result)

    with repository.transaction():
        idem = repository.resolve_idempotency(
            actor_id=actor_id,
            program_id=program_id,
            operation=LifecycleOperation.GENERATE_NEXT_WEEK,
            idempotency_key=idempotency_key,
            request_fingerprint=request_fp,
        )
        if idem:
            return _week_summary(repository, idem)

        repository.assert_no_target_week_conflict(program_id, target_week_number)
        lifecycle = repository.load_lifecycle(program_id, coach_id=actor_id)
        target_revisions = [
            w.revision_number for w in lifecycle.weeks if w.week_number == target_week_number
        ]
        next_revision = (max(target_revisions) if target_revisions else 0) + 1
        supersede_ids: tuple[str, ...] = ()
        try:
            rejected = repository.load_current_week_revision(program_id, target_week_number)
            if rejected.lifecycle_status == ProgramWeekLifecycleStatus.REJECTED:
                supersede_ids = (rejected.id,)
        except Exception:
            pass

        program_locked = repository.load_program_row(program_id)
        repository.compare_and_set_program(
            program_id=program_id,
            expected_lock_version=program_locked.lock_version,
            updates={"latest_staged_week_number": target_week_number},
        )
        inserted = repository.insert_week_revision(
            program_id=program_id,
            week_number=target_week_number,
            revision_number=next_revision,
            lifecycle_status=ProgramWeekLifecycleStatus.PENDING_APPROVAL,
            origin=ProgramWeekOrigin.WEEKLY_ADAPTATION,
            artifact_schema_version=artifact_schema_for_origin(ProgramWeekOrigin.WEEKLY_ADAPTATION),
            artifact_json=artifact_json,
            artifact_fingerprint=artifact_fp,
            source_week_revision_id=source_week_revision_id,
            source_program_fingerprint=source_fp,
            source_compiled_results_fingerprint=compiled_fp,
            adaptation_prompt_version=WEEKLY_ADAPTATION_PROMPT_VERSION,
            requires_coach_review=result.requires_coach_review,
            review_reasons=result.review_reasons,
            created_by=actor_id,
            supersede_revision_ids=supersede_ids,
        )
        repository.complete_generation_run(
            generation_run_id=generation_run_id or "",
            staged_week_revision_id=inserted.id,
        )
        repository.insert_event(
            program_id=program_id,
            week_revision_id=inserted.id,
            generation_run_id=generation_run_id,
            event_type=LifecycleEventType.WEEK_STAGED,
            actor_id=actor_id,
            actor_type=LifecycleActorType.COACH,
            idempotency_key=idempotency_key,
            previous_status=None,
            new_status=ProgramWeekLifecycleStatus.PENDING_APPROVAL.value,
        )
        repository.insert_event(
            program_id=program_id,
            week_revision_id=inserted.id,
            generation_run_id=generation_run_id,
            event_type=LifecycleEventType.GENERATION_COMPLETED,
            actor_id=actor_id,
            actor_type=LifecycleActorType.COACH,
            idempotency_key=idempotency_key,
            previous_status=GenerationRunStatus.STARTED.value,
            new_status=GenerationRunStatus.COMPLETED.value,
        )
        repository.store_idempotency(
            actor_id=actor_id,
            program_id=program_id,
            operation=LifecycleOperation.GENERATE_NEXT_WEEK,
            idempotency_key=idempotency_key,
            request_fingerprint=request_fp,
            result_ref=inserted.id,
        )
        return repository.summarize_week_revision(inserted.id)


__all__ = [
    "MissingEvidenceWeeklyExecutionSource",
    "ProgramAgentV2WeeklyExecutionSource",
    "generate_and_stage_next_week",
]
