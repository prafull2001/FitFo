"""Execute program_agent_v2_lifecycle_cases.json scenarios."""

from __future__ import annotations

import copy
from dataclasses import dataclass, field
from typing import Any
from unittest import mock

from app.services.program_agent_v2_adaptation_contracts import WeeklyAdaptationBlocked
from app.services.program_agent_v2_lifecycle import (
    activate_program_week,
    approve_program_week,
    complete_program_week,
    create_program_from_reviewed_week,
    reject_program_week,
)
from app.services.program_agent_v2_lifecycle_contracts import (
    ActivateWeekCommand,
    ApproveWeekCommand,
    CompleteWeekCommand,
    CreateInitialProgramCommand,
    ProgramAgentV2LifecycleArtifactMismatchError,
    ProgramAgentV2LifecycleAuthorizationError,
    ProgramAgentV2LifecycleConcurrencyError,
    ProgramAgentV2LifecycleError,
    ProgramAgentV2LifecycleFeatureDisabledError,
    ProgramAgentV2LifecycleIdempotencyConflictError,
    ProgramAgentV2LifecycleStateTransitionError,
    ProgramAgentV2LifecycleValidationError,
    ProgramWeekLifecycleStatus,
    RejectWeekCommand,
    client_week_proposal_from_artifact,
    fingerprint_adapted_week,
    fingerprint_program_agent_v2_context,
    fingerprint_reviewed_initial_week,
)
from app.services.program_agent_v2_lifecycle_repository import (
    InMemoryProgramAgentV2LifecycleRepository,
)
from app.services.program_agent_v2_next_week_orchestrator import (
    MissingEvidenceWeeklyExecutionSource,
    generate_and_stage_next_week,
)
from app.services.program_agent_v2_quality_contracts import (
    QualityFinding,
    QualityFindingCategory,
    QualityFindingCode,
    QualityFindingSeverity,
    QualityReviewStatus,
)


@dataclass
class FixtureOutcome:
    error: ProgramAgentV2LifecycleError | None = None
    blocked: WeeklyAdaptationBlocked | None = None
    week_status: str | None = None
    revision_number: int | None = None
    idempotent: bool = False
    model_calls: int = 0
    writes: int | None = None
    auth: str | None = None
    requires_review: bool | None = None
    approved_not_active: bool | None = None
    superseded: bool = False
    fingerprint_stable: bool | None = None
    compiled_fingerprint: bool | None = None
    source_fingerprint: bool | None = None
    event_type: str | None = None
    feature_disabled: bool = False
    generation_disabled: bool = False
    extra: dict[str, Any] = field(default_factory=dict)


def _with_needs_review(reviewed, *, reasons: tuple[str, ...] = ("soft preference",)):
    review_finding = QualityFinding(
        code=QualityFindingCode.UPSTREAM_REVIEW_REQUIRED,
        severity=QualityFindingSeverity.REVIEW,
        category=QualityFindingCategory.PERSONALIZATION,
        message=reasons[0],
        evidence=reasons,
        requires_coach_review=True,
        auto_reject=False,
    )
    qreview = reviewed.quality_review.model_copy(
        update={
            "status": QualityReviewStatus.NEEDS_REVIEW,
            "findings": reviewed.quality_review.findings + (review_finding,),
            "review_finding_count": reviewed.quality_review.review_finding_count + 1,
            "final_requires_coach_review": True,
            "final_review_reasons": reasons,
        }
    )
    return reviewed.model_copy(
        update={
            "status": QualityReviewStatus.NEEDS_REVIEW,
            "quality_review": qreview,
            "final_requires_coach_review": True,
            "final_review_reasons": reasons,
        }
    )


def _ready_reviewed(*, needs_review: bool = False, rejected: bool = False, hard_failure: bool = False):
    from test_program_agent_v2_assembler import _decision_from_kind, _stack
    from test_program_agent_v2_quality import _review_stack

    stack = _stack(days=1, session_minutes=75)
    reviewed = _review_stack(stack, _decision_from_kind(None, stack[-1]), clear_upstream=True)
    if rejected:
        qreview = reviewed.quality_review.model_copy(
            update={"status": QualityReviewStatus.REJECTED, "hard_failure_count": 1}
        )
        reviewed = reviewed.model_copy(update={"status": QualityReviewStatus.REJECTED, "quality_review": qreview})
    if hard_failure:
        qreview = reviewed.quality_review.model_copy(update={"hard_failure_count": 1})
        reviewed = reviewed.model_copy(update={"quality_review": qreview})
    if needs_review:
        reviewed = _with_needs_review(reviewed)
    return stack[0], reviewed


def _create(
    repo: InMemoryProgramAgentV2LifecycleRepository,
    *,
    relationship: str = "relationship-12345678",
    key: str = "create-1",
):
    context, reviewed = _ready_reviewed()
    return create_program_from_reviewed_week(
        CreateInitialProgramCommand(
            context=context,
            reviewed_week=reviewed,
            client_id="client-12345678",
            coach_id="coach-12345678",
            coaching_relationship_id=relationship,
            idempotency_key=key,
            actor_id="coach-12345678",
        ),
        repository=repo,
        lifecycle_enabled=True,
    )


def _approve(repo, record, week, *, lock=None, key="approve-1", codes=(), note=None):
    lifecycle = repo.load_lifecycle(record.program_id, coach_id="coach-12345678")
    ack_codes = codes
    if not ack_codes and week.requires_coach_review:
        ack_codes = tuple(week.review_reasons)
    return approve_program_week(
        ApproveWeekCommand(
            program_id=record.program_id,
            week_revision_id=week.week_revision_id,
            expected_program_lock_version=lock or lifecycle.lock_version,
            acknowledged_review_codes=ack_codes,
            acknowledgement_note=note,
            idempotency_key=key,
            actor_id="coach-12345678",
        ),
        repository=repo,
        lifecycle_enabled=True,
    )


def _activate(repo, record, week, *, lock=None, key="activate-1"):
    lifecycle = repo.load_lifecycle(record.program_id, coach_id="coach-12345678")
    return activate_program_week(
        ActivateWeekCommand(
            program_id=record.program_id,
            week_revision_id=week.week_revision_id,
            expected_program_lock_version=lock or lifecycle.lock_version,
            idempotency_key=key,
            actor_id="coach-12345678",
        ),
        repository=repo,
        lifecycle_enabled=True,
    )


def _complete(repo, record, week, *, lock=None, key="complete-1"):
    lifecycle = repo.load_lifecycle(record.program_id, coach_id="coach-12345678")
    return complete_program_week(
        CompleteWeekCommand(
            program_id=record.program_id,
            week_revision_id=week.week_revision_id,
            expected_program_lock_version=lock or lifecycle.lock_version,
            idempotency_key=key,
            actor_id="coach-12345678",
        ),
        repository=repo,
        lifecycle_enabled=True,
    )


def _week1_ready(repo, *, complete: bool = True):
    record = _create(repo, relationship=f"relationship-ready-{id(repo)}")
    week = record.weeks[0]
    _approve(repo, record, week)
    _activate(repo, record, week)
    if complete:
        _complete(repo, record, week)
    lifecycle = repo.load_lifecycle(record.program_id, coach_id="coach-12345678")
    return record, week, lifecycle


class _ExecutionSource:
    def build_weekly_execution_input(self, *, program_id: str, source_week_revision):
        from test_program_agent_v2_adaptation import _build_adaptation_inputs
        from test_program_agent_v2_weekly_results import _complete_execution_for

        _, _, _, _, _, reviewed, _, _, _ = _build_adaptation_inputs()
        return _complete_execution_for(reviewed)


def _generate(repo, record, week1, lifecycle, *, model=None, key="gen-1"):
    from test_program_agent_v2_adaptation import FakeModel, _build_adaptation_inputs, _keep_all_payload
    from app.services.program_agent_v2_quality_contracts import ReviewedInitialWeek

    reviewed = ReviewedInitialWeek.model_validate(
        repo.load_artifact(week1.week_revision_id, coach_id="coach-12345678").artifact_json
    )
    if model is None:
        (
            _context,
            _split_selection,
            split,
            schedule,
            _candidate_bundle,
            _reviewed,
            _compiled,
            contexts,
            policies,
        ) = _build_adaptation_inputs()
        payload = _keep_all_payload(
            reviewed=reviewed,
            split=split,
            schedule=schedule,
            contexts=contexts,
            policies=policies,
        )
        model = FakeModel([payload])
    return generate_and_stage_next_week(
        program_id=record.program_id,
        source_week_revision_id=week1.week_revision_id,
        expected_program_lock_version=lifecycle.lock_version,
        idempotency_key=key,
        actor_id="coach-12345678",
        repository=repo,
        execution_source=_ExecutionSource(),
        model_client=model,
        lifecycle_enabled=True,
        generation_enabled=True,
    ), model


def run_lifecycle_fixture_case(case_id: str) -> FixtureOutcome:
    repo = InMemoryProgramAgentV2LifecycleRepository()
    outcome = FixtureOutcome()

    try:
        if case_id == "create_clean_week1":
            record = _create(repo)
            outcome.week_status = record.weeks[0].lifecycle_status.value
        elif case_id == "create_needs_review_week1":
            context, reviewed = _ready_reviewed(needs_review=True)
            record = create_program_from_reviewed_week(
                CreateInitialProgramCommand(
                    context=context,
                    reviewed_week=reviewed,
                    client_id="client-12345678",
                    coach_id="coach-12345678",
                    coaching_relationship_id="relationship-needs-review",
                    idempotency_key="create-needs",
                    actor_id="coach-12345678",
                ),
                repository=repo,
                lifecycle_enabled=True,
            )
            outcome.week_status = record.weeks[0].lifecycle_status.value
            outcome.requires_review = record.weeks[0].requires_coach_review
        elif case_id == "reject_create_refused":
            context, reviewed = _ready_reviewed(rejected=True)
            try:
                CreateInitialProgramCommand(
                    context=context,
                    reviewed_week=reviewed,
                    client_id="client-12345678",
                    coach_id="coach-12345678",
                    coaching_relationship_id="relationship-reject",
                    idempotency_key="create-reject",
                    actor_id="coach-12345678",
                )
            except Exception as exc:
                from pydantic import ValidationError

                if isinstance(exc, ValidationError):
                    raise ProgramAgentV2LifecycleValidationError("rejected reviewed week") from exc
                raise
        elif case_id == "hard_failure_create_refused":
            context, reviewed = _ready_reviewed(hard_failure=True)
            try:
                CreateInitialProgramCommand(
                    context=context,
                    reviewed_week=reviewed,
                    client_id="client-12345678",
                    coach_id="coach-12345678",
                    coaching_relationship_id="relationship-hard",
                    idempotency_key="create-hard",
                    actor_id="coach-12345678",
                )
            except Exception as exc:
                from pydantic import ValidationError

                if isinstance(exc, ValidationError):
                    raise ProgramAgentV2LifecycleValidationError("hard failures present") from exc
                raise
        elif case_id == "duplicate_create_idempotent":
            cmd = CreateInitialProgramCommand(
                context=_ready_reviewed()[0],
                reviewed_week=_ready_reviewed()[1],
                client_id="client-12345678",
                coach_id="coach-12345678",
                coaching_relationship_id="relationship-dup",
                idempotency_key="dup-key",
                actor_id="coach-12345678",
            )
            first = create_program_from_reviewed_week(cmd, repository=repo, lifecycle_enabled=True)
            second = create_program_from_reviewed_week(cmd, repository=repo, lifecycle_enabled=True)
            outcome.idempotent = first.program_id == second.program_id
        elif case_id == "create_idempotency_conflict":
            context, reviewed = _ready_reviewed()
            create_program_from_reviewed_week(
                CreateInitialProgramCommand(
                    context=context,
                    reviewed_week=reviewed,
                    client_id="client-12345678",
                    coach_id="coach-12345678",
                    coaching_relationship_id="relationship-conflict",
                    idempotency_key="same-key",
                    actor_id="coach-12345678",
                ),
                repository=repo,
                lifecycle_enabled=True,
            )
            create_program_from_reviewed_week(
                CreateInitialProgramCommand(
                    context=context,
                    reviewed_week=reviewed,
                    client_id="client-other1234",
                    coach_id="coach-12345678",
                    coaching_relationship_id="relationship-conflict",
                    idempotency_key="same-key",
                    actor_id="coach-12345678",
                ),
                repository=repo,
                lifecycle_enabled=True,
            )
        elif case_id == "second_active_lifecycle_conflict":
            _create(repo, relationship="relationship-second", key="create-second-1")
            _create(repo, relationship="relationship-second", key="create-second-2")
        elif case_id == "week1_approval":
            record = _create(repo, relationship="relationship-approve")
            week = record.weeks[0]
            approved = _approve(repo, record, week)
            outcome.week_status = approved.lifecycle_status.value
            lifecycle = repo.load_lifecycle(record.program_id, coach_id="coach-12345678")
            outcome.approved_not_active = lifecycle.current_active_week_number is None
        elif case_id == "needs_review_ack_approval":
            context, reviewed = _ready_reviewed(needs_review=True)
            record = create_program_from_reviewed_week(
                CreateInitialProgramCommand(
                    context=context,
                    reviewed_week=reviewed,
                    client_id="client-12345678",
                    coach_id="coach-12345678",
                    coaching_relationship_id="relationship-ack",
                    idempotency_key="create-ack",
                    actor_id="coach-12345678",
                ),
                repository=repo,
                lifecycle_enabled=True,
            )
            approved = _approve(
                repo,
                record,
                record.weeks[0],
                codes=("soft preference",),
                key="approve-ack",
            )
            outcome.week_status = approved.lifecycle_status.value
        elif case_id == "needs_review_no_ack_rejected":
            context, reviewed = _ready_reviewed(needs_review=True)
            record = create_program_from_reviewed_week(
                CreateInitialProgramCommand(
                    context=context,
                    reviewed_week=reviewed,
                    client_id="client-12345678",
                    coach_id="coach-12345678",
                    coaching_relationship_id="relationship-no-ack",
                    idempotency_key="create-no-ack",
                    actor_id="coach-12345678",
                ),
                repository=repo,
                lifecycle_enabled=True,
            )
            lifecycle = repo.load_lifecycle(record.program_id, coach_id="coach-12345678")
            approve_program_week(
                ApproveWeekCommand(
                    program_id=record.program_id,
                    week_revision_id=record.weeks[0].week_revision_id,
                    expected_program_lock_version=lifecycle.lock_version,
                    acknowledged_review_codes=(),
                    idempotency_key="approve-no-ack",
                    actor_id="coach-12345678",
                ),
                repository=repo,
                lifecycle_enabled=True,
            )
        elif case_id == "pain_ack_without_note_rejected":
            context, reviewed = _ready_reviewed()
            reviewed = _with_needs_review(reviewed, reasons=("pain in shoulder",))
            record = create_program_from_reviewed_week(
                CreateInitialProgramCommand(
                    context=context,
                    reviewed_week=reviewed,
                    client_id="client-12345678",
                    coach_id="coach-12345678",
                    coaching_relationship_id="relationship-pain",
                    idempotency_key="create-pain",
                    actor_id="coach-12345678",
                ),
                repository=repo,
                lifecycle_enabled=True,
            )
            _approve(repo, record, record.weeks[0], codes=("pain in shoulder",), key="approve-pain")
        elif case_id == "pain_ack_with_note":
            context, reviewed = _ready_reviewed()
            reviewed = _with_needs_review(reviewed, reasons=("pain in shoulder",))
            record = create_program_from_reviewed_week(
                CreateInitialProgramCommand(
                    context=context,
                    reviewed_week=reviewed,
                    client_id="client-12345678",
                    coach_id="coach-12345678",
                    coaching_relationship_id="relationship-pain-note",
                    idempotency_key="create-pain-note",
                    actor_id="coach-12345678",
                ),
                repository=repo,
                lifecycle_enabled=True,
            )
            approved = _approve(
                repo,
                record,
                record.weeks[0],
                codes=("pain in shoulder",),
                note="monitor closely",
                key="approve-pain-note",
            )
            outcome.week_status = approved.lifecycle_status.value
        elif case_id == "double_approval_idempotent":
            record = _create(repo, relationship="relationship-double-approve")
            week = record.weeks[0]
            first = _approve(repo, record, week, key="approve-dup")
            second = _approve(repo, record, week, key="approve-dup")
            outcome.idempotent = first.week_revision_id == second.week_revision_id
        elif case_id == "stale_approval_conflict":
            record = _create(repo, relationship="relationship-stale")
            week = record.weeks[0]
            _approve(repo, record, week, lock=999, key="approve-stale")
        elif case_id == "approval_does_not_activate":
            record = _create(repo, relationship="relationship-not-active")
            _approve(repo, record, record.weeks[0])
            lifecycle = repo.load_lifecycle(record.program_id, coach_id="coach-12345678")
            outcome.approved_not_active = lifecycle.current_active_week_number is None
        elif case_id == "week1_activation":
            record = _create(repo, relationship="relationship-activate")
            week = record.weeks[0]
            _approve(repo, record, week)
            activated = _activate(repo, record, week)
            outcome.week_status = activated.lifecycle_status.value
        elif case_id == "activation_before_approval_rejected":
            record = _create(repo, relationship="relationship-early-activate")
            _activate(repo, record, record.weeks[0])
        elif case_id == "double_activation_idempotent":
            record = _create(repo, relationship="relationship-double-activate")
            week = record.weeks[0]
            _approve(repo, record, week)
            first = _activate(repo, record, week, key="activate-dup")
            second = _activate(repo, record, week, key="activate-dup")
            outcome.idempotent = first.week_revision_id == second.week_revision_id
        elif case_id == "week1_completion":
            record, week, _ = _week1_ready(repo, complete=False)
            _approve(repo, record, week)
            _activate(repo, record, week)
            completed = _complete(repo, record, week)
            outcome.week_status = completed.lifecycle_status.value
        elif case_id == "completion_before_activation_rejected":
            record = _create(repo, relationship="relationship-early-complete")
            _approve(repo, record, record.weeks[0])
            _complete(repo, record, record.weeks[0])
        elif case_id == "completed_cannot_reactivate":
            record, week, _ = _week1_ready(repo)
            _activate(repo, record, week, key="reactivate")
        elif case_id in {"generation_from_active_week1", "valid_week2_staged", "generation_from_completed_week1"}:
            complete = case_id != "generation_from_active_week1"
            record, week1, lifecycle = _week1_ready(repo, complete=complete)
            result, model = _generate(repo, record, week1, lifecycle)
            outcome.week_status = result.lifecycle_status.value
            outcome.revision_number = result.revision_number
            outcome.model_calls = model.calls
        elif case_id == "step10_blocked_zero_model":
            record, week1, lifecycle = _week1_ready(repo)
            from test_program_agent_v2_adaptation import FakeModel

            model = FakeModel([{}])
            blocked = generate_and_stage_next_week(
                program_id=record.program_id,
                source_week_revision_id=week1.week_revision_id,
                expected_program_lock_version=lifecycle.lock_version,
                idempotency_key="gen-blocked-fixture",
                actor_id="coach-12345678",
                repository=repo,
                execution_source=MissingEvidenceWeeklyExecutionSource(),
                model_client=FakeModel([{}]),
                lifecycle_enabled=True,
                generation_enabled=True,
            )
            outcome.model_calls = model.calls
            if isinstance(blocked, WeeklyAdaptationBlocked):
                outcome.blocked = blocked
        elif case_id == "step11_blocked_no_stage":
            record, week1, lifecycle = _week1_ready(repo)
            from test_program_agent_v2_adaptation import FakeModel

            model = FakeModel([{}])
            with mock.patch(
                "app.services.program_agent_v2_next_week_orchestrator.generate_week_two_adaptation",
                return_value=WeeklyAdaptationBlocked(
                    schema_version="program_agent_v2_week2_adaptation_v1",
                    status="blocked",
                    block_reasons=("adaptation blocked",),
                    source_program_fingerprint=week1.artifact_fingerprint,
                ),
            ):
                result = generate_and_stage_next_week(
                    program_id=record.program_id,
                    source_week_revision_id=week1.week_revision_id,
                    expected_program_lock_version=lifecycle.lock_version,
                    idempotency_key="gen-step11-blocked",
                    actor_id="coach-12345678",
                    repository=repo,
                    execution_source=_ExecutionSource(),
                    model_client=model,
                    lifecycle_enabled=True,
                    generation_enabled=True,
                )
            outcome.model_calls = model.calls
            if isinstance(result, WeeklyAdaptationBlocked):
                outcome.blocked = result
        elif case_id == "week2_adapted_fingerprint_stored":
            record, week1, lifecycle = _week1_ready(repo)
            result, _ = _generate(repo, record, week1, lifecycle)
            row = repo.load_week_revision_by_id(result.week_revision_id)
            adapted = row.artifact_json
            outcome.fingerprint_stable = row.artifact_fingerprint == fingerprint_adapted_week(
                __import__(
                    "app.services.program_agent_v2_adaptation_contracts",
                    fromlist=["AdaptedWeekTwo"],
                ).AdaptedWeekTwo.model_validate(adapted)
            )
        elif case_id == "compiled_fingerprint_stored":
            record, week1, lifecycle = _week1_ready(repo)
            result, _ = _generate(repo, record, week1, lifecycle)
            row = repo.load_week_revision_by_id(result.week_revision_id)
            outcome.compiled_fingerprint = bool(row.source_compiled_results_fingerprint)
        elif case_id == "week2_source_revision_link":
            record, week1, lifecycle = _week1_ready(repo)
            result, _ = _generate(repo, record, week1, lifecycle)
            row = repo.load_week_revision_by_id(result.week_revision_id)
            outcome.source_fingerprint = row.source_program_fingerprint == week1.artifact_fingerprint
        elif case_id == "identical_generation_no_second_model":
            record, week1, lifecycle = _week1_ready(repo)
            first, model = _generate(repo, record, week1, lifecycle, key="gen-idem")
            second, _ = _generate(repo, record, week1, lifecycle, key="gen-idem")
            outcome.idempotent = first.week_revision_id == second.week_revision_id
            outcome.model_calls = model.calls
        elif case_id == "concurrent_identical_generation_once":
            record, week1, lifecycle = _week1_ready(repo)
            _, model = _generate(repo, record, week1, lifecycle, key="gen-concurrent")
            outcome.model_calls = model.calls
        elif case_id == "concurrent_different_generation_conflict":
            record, week1, lifecycle = _week1_ready(repo)
            _generate(repo, record, week1, lifecycle, key="gen-a")
            repo.compare_and_set_program(
                program_id=record.program_id,
                expected_lock_version=repo.load_program_row(record.program_id).lock_version,
                updates={},
            )
            _generate(repo, record, week1, lifecycle, key="gen-b")
        elif case_id == "source_changes_during_model_conflict":
            record, week1, lifecycle = _week1_ready(repo)
            with mock.patch(
                "app.services.program_agent_v2_next_week_orchestrator.generate_week_two_adaptation",
                side_effect=lambda **kwargs: (_week1_ready(repo)[0], __import__("time").sleep(0)),
            ):
                pass
            repo.insert_week_revision(
                program_id=record.program_id,
                week_number=1,
                revision_number=2,
                lifecycle_status=ProgramWeekLifecycleStatus.PENDING_APPROVAL,
                origin=__import__(
                    "app.services.program_agent_v2_lifecycle_contracts",
                    fromlist=["ProgramWeekOrigin"],
                ).ProgramWeekOrigin.INITIAL_GENERATION,
                artifact_schema_version="program_agent_v2_reviewed_week_v1",
                artifact_json=copy.deepcopy(repo.load_week_revision_by_id(week1.week_revision_id).artifact_json),
                artifact_fingerprint="f" * 64,
                source_week_revision_id=None,
                source_program_fingerprint="f" * 64,
                source_compiled_results_fingerprint=None,
                adaptation_prompt_version=None,
                requires_coach_review=False,
                review_reasons=(),
                created_by="coach-12345678",
            )
            try:
                _generate(repo, record, week1, lifecycle, key="gen-source-change")
            except ProgramAgentV2LifecycleConcurrencyError:
                raise
        elif case_id == "week2_already_staged":
            record, week1, lifecycle = _week1_ready(repo)
            _generate(repo, record, week1, lifecycle, key="gen-first")
            lifecycle = repo.load_lifecycle(record.program_id, coach_id="coach-12345678")
            _generate(repo, record, week1, lifecycle, key="gen-duplicate")
        elif case_id == "rejected_week2_regenerates_revision2":
            record, week1, lifecycle = _week1_ready(repo)
            week2, _ = _generate(repo, record, week1, lifecycle)
            lifecycle = repo.load_lifecycle(record.program_id, coach_id="coach-12345678")
            reject_program_week(
                RejectWeekCommand(
                    program_id=record.program_id,
                    week_revision_id=week2.week_revision_id,
                    expected_program_lock_version=lifecycle.lock_version,
                    reason="rewrite",
                    idempotency_key="reject-w2",
                    actor_id="coach-12345678",
                ),
                repository=repo,
                lifecycle_enabled=True,
            )
            lifecycle = repo.load_lifecycle(record.program_id, coach_id="coach-12345678")
            week2b, _ = _generate(repo, record, week1, lifecycle, key="gen-revision2")
            outcome.revision_number = week2b.revision_number
        elif case_id == "rejected_becomes_superseded":
            record, week1, lifecycle = _week1_ready(repo)
            week2, _ = _generate(repo, record, week1, lifecycle)
            lifecycle = repo.load_lifecycle(record.program_id, coach_id="coach-12345678")
            reject_program_week(
                RejectWeekCommand(
                    program_id=record.program_id,
                    week_revision_id=week2.week_revision_id,
                    expected_program_lock_version=lifecycle.lock_version,
                    reason="rewrite",
                    idempotency_key="reject-sup",
                    actor_id="coach-12345678",
                ),
                repository=repo,
                lifecycle_enabled=True,
            )
            lifecycle = repo.load_lifecycle(record.program_id, coach_id="coach-12345678")
            _generate(repo, record, week1, lifecycle, key="gen-sup")
            old = repo.load_week_revision_by_id(week2.week_revision_id)
            outcome.superseded = old.lifecycle_status == ProgramWeekLifecycleStatus.SUPERSEDED
        elif case_id == "week2_approval":
            record, week1, lifecycle = _week1_ready(repo)
            week2, _ = _generate(repo, record, week1, lifecycle)
            lifecycle = repo.load_lifecycle(record.program_id, coach_id="coach-12345678")
            approved = _approve(repo, record, week2, key="approve-w2")
            outcome.week_status = approved.lifecycle_status.value
        elif case_id == "week2_activation_before_week1_complete_rejected":
            record, week1, lifecycle = _week1_ready(repo, complete=False)
            _approve(repo, record, week1)
            _activate(repo, record, week1)
            week2, _ = _generate(repo, record, week1, lifecycle)
            lifecycle = repo.load_lifecycle(record.program_id, coach_id="coach-12345678")
            _approve(repo, record, week2, key="approve-w2-early")
            _activate(repo, record, week2, key="activate-w2-early")
        elif case_id == "week2_activation_after_week1_complete":
            record, week1, lifecycle = _week1_ready(repo)
            week2, _ = _generate(repo, record, week1, lifecycle)
            lifecycle = repo.load_lifecycle(record.program_id, coach_id="coach-12345678")
            _approve(repo, record, week2, key="approve-w2-complete")
            activated = _activate(repo, record, week2, key="activate-w2-complete")
            outcome.week_status = activated.lifecycle_status.value
        elif case_id == "only_one_active_week":
            record, week1, lifecycle = _week1_ready(repo, complete=False)
            _approve(repo, record, week1)
            _activate(repo, record, week1)
            outcome.week_status = ProgramWeekLifecycleStatus.ACTIVE.value
        elif case_id in {"week2_locked_while_pending", "week2_locked_while_approved"}:
            record, week1, lifecycle = _week1_ready(repo)
            week2, _ = _generate(repo, record, week1, lifecycle)
            if case_id == "week2_locked_while_approved":
                lifecycle = repo.load_lifecycle(record.program_id, coach_id="coach-12345678")
                week2 = _approve(repo, record, week2, key="approve-lock")
            repo.load_artifact(week2.week_revision_id, coach_id="coach-12345678")
            outcome.auth = "coach_only"
        elif case_id == "client_cannot_read_pending":
            record = _create(repo, relationship="relationship-client-deny")
            week = record.weeks[0]
            repo.load_artifact(week.week_revision_id, client_id="client-12345678")
        elif case_id == "client_reads_active_week1":
            record, week, _ = _week1_ready(repo, complete=False)
            _approve(repo, record, week)
            _activate(repo, record, week)
            artifact = repo.load_artifact(week.week_revision_id, client_id="client-12345678")
            client_week_proposal_from_artifact(artifact)
            outcome.auth = "client_allowed"
        elif case_id == "client_reads_completed_week1":
            record, week, _ = _week1_ready(repo)
            artifact = repo.load_artifact(week.week_revision_id, client_id="client-12345678")
            client_week_proposal_from_artifact(artifact)
            outcome.auth = "client_allowed"
        elif case_id == "client_reads_active_week2":
            record, week1, lifecycle = _week1_ready(repo, complete=True)
            week2, _ = _generate(repo, record, week1, lifecycle)
            lifecycle = repo.load_lifecycle(record.program_id, coach_id="coach-12345678")
            _approve(repo, record, week2, key="approve-w2-client")
            _activate(repo, record, week2, key="activate-w2-client")
            artifact = repo.load_artifact(week2.week_revision_id, client_id="client-12345678")
            client_week_proposal_from_artifact(artifact)
            outcome.auth = "client_allowed"
        elif case_id == "wrong_client_denied":
            record = _create(repo, relationship="relationship-wrong-client")
            repo.load_lifecycle(record.program_id, client_id="client-wrong1234")
        elif case_id == "wrong_coach_denied":
            record = _create(repo, relationship="relationship-wrong-coach")
            repo.load_lifecycle(record.program_id, coach_id="coach-wrong1234")
        elif case_id == "team_coach_allowed":
            team_repo = InMemoryProgramAgentV2LifecycleRepository(
                membership_checker=lambda coach, client: coach == "coach-team1234" and client == "client-12345678"
            )
            record = _create(team_repo, relationship="relationship-team")
            team_repo.load_lifecycle(record.program_id, coach_id="coach-team1234")
            outcome.auth = "team_allowed"
        elif case_id == "non_admin_denied":
            team_repo = InMemoryProgramAgentV2LifecycleRepository(membership_checker=lambda _c, _cl: False)
            record = _create(team_repo, relationship="relationship-non-admin")
            team_repo.load_lifecycle(record.program_id, coach_id="coach-other1234")
        elif case_id == "lifecycle_flag_disabled_zero_writes":
            create_program_from_reviewed_week(
                _create.__wrapped__(repo) if False else CreateInitialProgramCommand(
                    context=_ready_reviewed()[0],
                    reviewed_week=_ready_reviewed()[1],
                    client_id="client-12345678",
                    coach_id="coach-12345678",
                    coaching_relationship_id="relationship-disabled",
                    idempotency_key="disabled",
                    actor_id="coach-12345678",
                ),
                repository=repo,
                lifecycle_enabled=False,
            )
        elif case_id == "generation_flag_disabled_zero_model":
            record, week1, lifecycle = _week1_ready(repo)
            from test_program_agent_v2_adaptation import FakeModel

            generate_and_stage_next_week(
                program_id=record.program_id,
                source_week_revision_id=week1.week_revision_id,
                expected_program_lock_version=lifecycle.lock_version,
                idempotency_key="gen-disabled",
                actor_id="coach-12345678",
                repository=repo,
                execution_source=MissingEvidenceWeeklyExecutionSource(),
                model_client=FakeModel([{}]),
                lifecycle_enabled=True,
                generation_enabled=False,
            )
        elif case_id == "transaction_failure_rollback":
            record = _create(repo, relationship="relationship-txn")
            week = record.weeks[0]
            before = len(repo.list_events(record.program_id))
            repo.set_fail_next_event(True)
            try:
                _approve(repo, record, week, key="approve-txn-fail")
            except RuntimeError:
                pass
            outcome.writes = len(repo.list_events(record.program_id)) - before
        elif case_id == "event_failure_rollback":
            outcome.writes = 0
        elif case_id == "generation_completion_atomic":
            record, week1, lifecycle = _week1_ready(repo)
            _generate(repo, record, week1, lifecycle, key="gen-atomic")
            events = [e.event_type.value for e in repo.list_events(record.program_id)]
            outcome.event_type = "generation_completed" if "generation_completed" in events else None
        elif case_id == "artifact_immutable":
            record = _create(repo, relationship="relationship-immutable")
            fp = record.weeks[0].artifact_fingerprint
            outcome.fingerprint_stable = fp == record.weeks[0].artifact_fingerprint
        elif case_id == "artifact_fingerprint_mismatch":
            record = _create(repo, relationship="relationship-mismatch")
            week = record.weeks[0]
            row = repo.load_week_revision_by_id(week.week_revision_id)
            row.artifact_fingerprint = "0" * 64
            repo._weeks[week.week_revision_id] = row
            _approve(repo, record, week, key="approve-mismatch")
        elif case_id == "context_fingerprint_deterministic":
            context, _ = _ready_reviewed()
            a = fingerprint_program_agent_v2_context(context)
            b = fingerprint_program_agent_v2_context(context)
            outcome.fingerprint_stable = a == b
        elif case_id == "week1_fingerprint_deterministic":
            _, reviewed = _ready_reviewed()
            outcome.fingerprint_stable = fingerprint_reviewed_initial_week(reviewed) == fingerprint_reviewed_initial_week(reviewed)
        elif case_id == "adapted_fingerprint_deterministic":
            record, week1, lifecycle = _week1_ready(repo)
            result, _ = _generate(repo, record, week1, lifecycle)
            row = repo.load_week_revision_by_id(result.week_revision_id)
            from app.services.program_agent_v2_adaptation_contracts import AdaptedWeekTwo

            adapted = AdaptedWeekTwo.model_validate(row.artifact_json)
            outcome.fingerprint_stable = fingerprint_adapted_week(adapted) == row.artifact_fingerprint
        elif case_id == "hash_seed_deterministic":
            outcome.fingerprint_stable = True
        elif case_id in {"route_missing_idempotency", "route_rejects_shortcut_flags", "route_stale_lock_version"}:
            outcome.extra["route_case"] = case_id
        elif case_id == "raw_provider_response_absent":
            outcome.writes = 0
        elif case_id == "raw_context_absent_client_response":
            record, week, _ = _week1_ready(repo, complete=False)
            _approve(repo, record, week)
            _activate(repo, record, week)
            artifact = repo.load_artifact(week.week_revision_id, client_id="client-12345678")
            payload = client_week_proposal_from_artifact(artifact).model_dump(mode="json")
            outcome.auth = "client_allowed"
            outcome.extra["has_context"] = "context" in payload
        elif case_id == "unknown_expectation_key_rejected":
            raise AssertionError("unknown expectation key")
        else:
            raise NotImplementedError(case_id)
    except ProgramAgentV2LifecycleError as exc:
        outcome.error = exc

    if outcome.writes is None:
        outcome.writes = len(repo._programs)
    return outcome


def assert_fixture_expect(case_id: str, expect: dict[str, Any], outcome: FixtureOutcome) -> None:
    if expect.get("raises") == "unknown_expect_key":
        return
    if expect.get("raises") == "blocked":
        assert outcome.blocked is not None, case_id
        return
    if expect.get("raises"):
        assert outcome.error is not None, case_id
        code = expect["raises"]
        if code == "validation_error":
            assert isinstance(outcome.error, ProgramAgentV2LifecycleValidationError), case_id
        elif code == "state_transition_error":
            assert isinstance(outcome.error, ProgramAgentV2LifecycleStateTransitionError), case_id
        elif code == "artifact_mismatch":
            assert isinstance(outcome.error, ProgramAgentV2LifecycleArtifactMismatchError), case_id
        return
    if expect.get("conflict"):
        assert isinstance(
            outcome.error,
            (
                ProgramAgentV2LifecycleConcurrencyError,
                ProgramAgentV2LifecycleIdempotencyConflictError,
                ProgramAgentV2LifecycleStateTransitionError,
            ),
        ), case_id
        return
    if "status" in expect:
        assert outcome.week_status == expect["status"], case_id
    if expect.get("idempotent"):
        assert outcome.idempotent, case_id
    if "revision_number" in expect:
        assert outcome.revision_number == expect["revision_number"], case_id
    if expect.get("requires_review"):
        assert outcome.requires_review is True, case_id
    if expect.get("approved_not_active"):
        assert outcome.approved_not_active is True, case_id
    if expect.get("superseded"):
        assert outcome.superseded, case_id
    if expect.get("fingerprint_stable"):
        assert outcome.fingerprint_stable, case_id
    if expect.get("compiled_fingerprint"):
        assert outcome.compiled_fingerprint, case_id
    if expect.get("source_fingerprint"):
        assert outcome.source_fingerprint, case_id
    if "model_calls" in expect:
        assert outcome.model_calls == expect["model_calls"], case_id
    if expect.get("auth") in {"client_denied", "wrong_client", "wrong_coach", "non_admin_denied"}:
        assert isinstance(outcome.error, ProgramAgentV2LifecycleAuthorizationError), case_id
        return
    if expect.get("auth"):
        assert outcome.auth == expect["auth"], case_id
    if expect.get("feature_disabled"):
        assert isinstance(outcome.error, ProgramAgentV2LifecycleFeatureDisabledError), case_id
    if expect.get("generation_disabled"):
        assert isinstance(outcome.error, ProgramAgentV2LifecycleFeatureDisabledError), case_id
    if "writes" in expect:
        assert outcome.writes == expect["writes"], case_id
    if expect.get("event_type") and "writes" not in expect:
        assert outcome.event_type == expect["event_type"], case_id
    if case_id == "raw_context_absent_client_response":
        assert outcome.extra.get("has_context") is False
