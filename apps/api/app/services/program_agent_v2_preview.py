"""Program Agent V2 Step 9 — safe end-to-end preview orchestration.

Runs context → split → schedule → candidates → planning → assembly → quality
and returns a preview-only response. Never persists, activates, or mutates.

Blocked-stage convention (see preview_contracts module docstring):
- context intake blockers → blocked_stage=context, planning_decision=None
- candidate coverage blockers → blocked_stage=candidates, planning_decision=None
- Step 6 deterministic blockers → blocked_stage=planning
"""

from __future__ import annotations

import copy
import json
import logging
import time
from typing import Any, Mapping

from pydantic import ValidationError

from app.services.program_agent_v2_assembler import (
    ProgramAgentV2AssemblyCandidateError,
    ProgramAgentV2AssemblyContractError,
    ProgramAgentV2AssemblyInputMismatchError,
    assemble_initial_week_proposal,
)
from app.services.program_agent_v2_assembly_contracts import AssembledInitialWeek
from app.services.program_agent_v2_candidates import (
    SplitCandidateBundle,
    build_split_candidate_bundle,
)
from app.services.program_agent_v2_context import (
    ProgramAgentV2Context,
    build_program_agent_v2_context,
)
from app.services.program_agent_v2_planner import (
    InitialWeekPlannerModelClient,
    ProgramAgentV2ModelUnavailableError,
    ProgramAgentV2PlannerTransportError,
    ProgramAgentV2PlannerValidationError,
    generate_initial_week_planning_decision_from_artifacts,
)
from app.services.program_agent_v2_planner_contracts import (
    InitialWeekPlanningBlocked,
    InitialWeekPlanningDecision,
)
from app.services.program_agent_v2_planner_prompt import (
    INITIAL_WEEK_PLANNER_PROMPT_VERSION,
)
from app.services.program_agent_v2_preview_contracts import (
    PreviewCandidateRoleSummary,
    PreviewCandidateSlotSummary,
    PreviewCandidateSummary,
    PreviewContextSummary,
    PreviewErrorType,
    PreviewResultStatus,
    PreviewSideEffectSummary,
    PreviewStage,
    PreviewStageResult,
    PreviewStageStatus,
    ProgramAgentV2PreviewError,
    ProgramAgentV2PreviewRequest,
    ProgramAgentV2PreviewResponse,
    enforce_preview_response_size,
    sanitize_preview_text,
    sanitize_text_tuple,
)
from app.services.program_agent_v2_quality import review_initial_week_quality
from app.services.program_agent_v2_quality_contracts import (
    QualityReviewStatus,
    ReviewedInitialWeek,
)
from app.services.program_agent_v2_schedule import (
    InitialWeekSchedule,
    schedule_initial_week,
)
from app.services.program_agent_v2_split_selection import (
    SplitSelection,
    initial_planning_blockers,
    select_initial_split,
)
from app.services.program_agent_v2_skeleton_builder import (
    augmented_skeleton_for_context,
)
from app.services.program_agent_v2_splits import SplitSkeleton, get_split_skeleton

_LOG = logging.getLogger(__name__)

_STAGE_ORDER = (
    PreviewStage.CONTEXT,
    PreviewStage.SPLIT,
    PreviewStage.SCHEDULE,
    PreviewStage.CANDIDATES,
    PreviewStage.PLANNING,
    PreviewStage.ASSEMBLY,
    PreviewStage.QUALITY,
)


def _ms_since(start: float) -> int:
    return max(0, int((time.perf_counter() - start) * 1000))


def _stage(
    stage: PreviewStage,
    status: PreviewStageStatus,
    summary: str,
    *,
    issues: tuple[str, ...] = (),
    duration_ms: int | None = None,
) -> PreviewStageResult:
    return PreviewStageResult(
        stage=stage,
        status=status,
        summary=summary,
        issues=issues,
        duration_ms=duration_ms,
    )


def _empty_stages() -> list[PreviewStageResult | None]:
    return [None] * 7


def _finalize_stages(
    filled: list[PreviewStageResult | None],
) -> tuple[PreviewStageResult, ...]:
    out: list[PreviewStageResult] = []
    for i, stage in enumerate(_STAGE_ORDER):
        item = filled[i]
        if item is None:
            out.append(_stage(stage, PreviewStageStatus.NOT_RUN, f"{stage.value} not run"))
        else:
            out.append(item)
    return tuple(out)


def build_preview_context_summary(
    context: ProgramAgentV2Context,
) -> PreviewContextSummary:
    client = context.client
    schedule = client.schedule
    weekdays = tuple(
        str(n)
        for n in (schedule.available_day_names or [])
        if isinstance(n, str) and n.strip()
    )
    return PreviewContextSummary(
        primary_goal=client.goal,
        secondary_goal=client.secondary_goal,
        experience_level=client.experience_level,
        days_per_week=schedule.days_per_week,
        available_weekdays=weekdays,
        equipment=tuple(client.equipment or ()),
        weak_points=tuple(client.priorities.weak_points or ()),
        body_focus_areas=tuple(client.priorities.body_focus_areas or ()),
        active_pain_flags=tuple(
            f
            for f in (client.limitations.pain_flags or ())
            if f and f not in {"none", "no_pain", "no pain"}
        ),
        missing_fields=tuple(context.data_quality.missing_fields or ()),
        conflicts=sanitize_text_tuple(tuple(context.data_quality.conflicts or ())),
        requires_coach_review=bool(context.data_quality.requires_coach_review),
        review_reasons=sanitize_text_tuple(
            tuple(context.data_quality.review_reasons or ())
        ),
    )


def build_preview_candidate_summary(
    candidate_bundle: SplitCandidateBundle,
) -> PreviewCandidateSummary:
    slot_summaries: list[PreviewCandidateSlotSummary] = []
    for workout in candidate_bundle.workouts:
        for slot in workout.slots:
            role_summaries: list[PreviewCandidateRoleSummary] = []
            for role_set in slot.role_candidate_sets:
                top_ids = tuple(c.exercise_id for c in role_set.candidates[:3])
                role_summaries.append(
                    PreviewCandidateRoleSummary(
                        role_id=role_set.role_id.value,
                        coverage_status=(
                            role_set.coverage.status.value
                            if hasattr(role_set.coverage.status, "value")
                            else str(role_set.coverage.status)
                        ),
                        returned_count=role_set.coverage.returned_count,
                        top_candidate_ids=top_ids,
                        requires_coach_review=any(
                            c.requires_coach_review for c in role_set.candidates
                        ),
                    )
                )
            slot_summaries.append(
                PreviewCandidateSlotSummary(
                    workout_id=workout.workout_id,
                    slot_id=slot.slot_id,
                    required=bool(slot.required),
                    allowed_role_ids=tuple(r.value for r in slot.allowed_role_ids),
                    role_summaries=tuple(role_summaries),
                )
            )
    status = candidate_bundle.status
    return PreviewCandidateSummary(
        status=status.value if hasattr(status, "value") else str(status),
        slot_summaries=tuple(slot_summaries),
        review_reasons=sanitize_text_tuple(
            tuple(candidate_bundle.review_reasons or ())
        ),
        blocked_reasons=sanitize_text_tuple(
            tuple(candidate_bundle.blocked_reasons or ())
        ),
    )


def _safe_nonempty_text(value: object, *, fallback: str) -> str:
    text = sanitize_preview_text(str(value or "")).strip()
    return text if text else fallback


def _sanitize_planning_decision(
    decision: InitialWeekPlanningDecision,
) -> InitialWeekPlanningDecision:
    """Redact model-controlled free-text fields without altering IDs/protocols."""
    data = decision.model_dump(mode="python")
    data["program_name"] = _safe_nonempty_text(
        data.get("program_name"), fallback="Program"
    )
    data["planning_summary"] = _safe_nonempty_text(
        data.get("planning_summary"), fallback="Planning summary"
    )
    data["assumptions"] = list(
        sanitize_text_tuple(tuple(data.get("assumptions") or ()))
    )
    data["warnings"] = list(sanitize_text_tuple(tuple(data.get("warnings") or ())))
    for workout in data.get("workouts") or []:
        if not isinstance(workout, dict):
            continue
        for slot in workout.get("slots") or []:
            if not isinstance(slot, dict):
                continue
            if isinstance(slot.get("selection_reason"), str):
                slot["selection_reason"] = _safe_nonempty_text(
                    slot["selection_reason"], fallback="selected"
                )
    return InitialWeekPlanningDecision.model_validate(data)


def _sanitize_blocked_decision(
    blocked: InitialWeekPlanningBlocked,
) -> InitialWeekPlanningBlocked:
    return InitialWeekPlanningBlocked(
        block_reasons=sanitize_text_tuple(tuple(blocked.block_reasons)),
        missing_fields=sanitize_text_tuple(tuple(blocked.missing_fields or ())),
        conflicts=sanitize_text_tuple(tuple(blocked.conflicts or ())),
    )


def _sanitize_proposal_text_fields(data: dict[str, Any]) -> None:
    """Redact free-text on proposal-shaped dicts (in place)."""
    proposal = data.get("proposal")
    if isinstance(proposal, dict):
        if isinstance(proposal.get("program_name"), str):
            proposal["program_name"] = _safe_nonempty_text(
                proposal["program_name"], fallback="Program"
            )
        if isinstance(proposal.get("summary"), str):
            proposal["summary"] = _safe_nonempty_text(
                proposal["summary"], fallback="Summary"
            )
        for key in ("assumptions", "warnings", "review_reasons"):
            if isinstance(proposal.get(key), list):
                proposal[key] = list(sanitize_text_tuple(tuple(proposal[key])))
        week = proposal.get("week")
        if isinstance(week, dict):
            for workout in week.get("workouts") or []:
                if not isinstance(workout, dict):
                    continue
                if isinstance(workout.get("rationale"), str):
                    workout["rationale"] = _safe_nonempty_text(
                        workout["rationale"], fallback="Workout"
                    )
                for exercise in workout.get("exercises") or []:
                    if not isinstance(exercise, dict):
                        continue
                    if isinstance(exercise.get("selection_reason"), str):
                        exercise["selection_reason"] = _safe_nonempty_text(
                            exercise["selection_reason"], fallback="selected"
                        )


def _sanitize_assembled_week(assembled: AssembledInitialWeek) -> AssembledInitialWeek:
    data = assembled.model_dump(mode="python")
    _sanitize_proposal_text_fields(data)
    return AssembledInitialWeek.model_validate(data)


def _sanitize_reviewed_week(reviewed: ReviewedInitialWeek) -> ReviewedInitialWeek:
    data = reviewed.model_dump(mode="python")
    assembled = data.get("assembled")
    if isinstance(assembled, dict):
        _sanitize_proposal_text_fields(assembled)
    quality = data.get("quality_review")
    if isinstance(quality, dict):
        if isinstance(quality.get("final_review_reasons"), list):
            quality["final_review_reasons"] = list(
                sanitize_text_tuple(tuple(quality["final_review_reasons"]))
            )
        for finding in quality.get("findings") or []:
            if isinstance(finding, dict) and isinstance(finding.get("message"), str):
                finding["message"] = _safe_nonempty_text(
                    finding["message"], fallback="finding"
                )
    data["final_review_reasons"] = list(
        sanitize_text_tuple(tuple(data.get("final_review_reasons") or ()))
    )
    return ReviewedInitialWeek.model_validate(data)


def _diag(
    value: Any,
    *,
    include_diagnostics: bool,
) -> Any:
    return value if include_diagnostics else None


def _error_response(
    *,
    error_type: PreviewErrorType,
    stage: PreviewStage,
    message: str,
    issues: tuple[str, ...] = (),
    retryable: bool,
    stages: tuple[PreviewStageResult, ...],
    prompt_version: str | None,
    context_summary: PreviewContextSummary | None = None,
    split_selection: SplitSelection | None = None,
    schedule: InitialWeekSchedule | None = None,
    candidate_summary: PreviewCandidateSummary | None = None,
    planning_decision: (
        InitialWeekPlanningDecision | InitialWeekPlanningBlocked | None
    ) = None,
    assembled_week: AssembledInitialWeek | None = None,
    include_diagnostics: bool,
) -> ProgramAgentV2PreviewResponse:
    return ProgramAgentV2PreviewResponse(
        status=PreviewResultStatus.ERROR,
        prompt_version=prompt_version,
        stages=stages,
        context_summary=_diag(context_summary, include_diagnostics=include_diagnostics),
        split_selection=_diag(split_selection, include_diagnostics=include_diagnostics),
        schedule=_diag(schedule, include_diagnostics=include_diagnostics),
        candidate_summary=_diag(
            candidate_summary, include_diagnostics=include_diagnostics
        ),
        planning_decision=_diag(
            planning_decision, include_diagnostics=include_diagnostics
        ),
        assembled_week=_diag(assembled_week, include_diagnostics=include_diagnostics),
        reviewed_week=None,
        final_review_reasons=(),
        block_reasons=(),
        blocked_stage=None,
        error=ProgramAgentV2PreviewError(
            type=error_type,
            stage=stage,
            message=message,
            issues=issues,
            retryable=retryable,
        ),
        side_effects=PreviewSideEffectSummary(),
    )


def _run_program_agent_v2_preview_impl(
    request: ProgramAgentV2PreviewRequest,
    *,
    model_client: InitialWeekPlannerModelClient,
) -> ProgramAgentV2PreviewResponse:
    """Orchestrate Steps 2–8 into a safe preview-only response."""
    include_diagnostics = request.include_diagnostics
    prompt_version = INITIAL_WEEK_PLANNER_PROMPT_VERSION
    # Fingerprint before any pipeline work; verified on every exit path.
    snapshot_fingerprint = json_fingerprint(request.snapshot)
    response: ProgramAgentV2PreviewResponse | None = None

    stages: list[PreviewStageResult | None] = _empty_stages()
    context_summary: PreviewContextSummary | None = None
    split_selection: SplitSelection | None = None
    split: SplitSkeleton | None = None
    schedule: InitialWeekSchedule | None = None
    candidate_bundle: SplitCandidateBundle | None = None
    candidate_summary: PreviewCandidateSummary | None = None
    context: ProgramAgentV2Context | None = None

    try:
        # 1–2 context
        t0 = time.perf_counter()
        try:
            context = build_program_agent_v2_context(request.snapshot)
            context_summary = build_preview_context_summary(context)
        except Exception as exc:  # noqa: BLE001
            _LOG.exception("program_agent_v2 preview context failed")
            stages[0] = _stage(
                PreviewStage.CONTEXT,
                PreviewStageStatus.FAILED,
                "context compilation failed",
                issues=("context_compilation_failed",),
                duration_ms=_ms_since(t0),
            )
            response = _error_response(
                error_type=PreviewErrorType.CONTEXT_ERROR,
                stage=PreviewStage.CONTEXT,
                message="context compilation failed",
                issues=("context_compilation_failed",),
                retryable=False,
                stages=_finalize_stages(stages),
                prompt_version=prompt_version,
                include_diagnostics=include_diagnostics,
            )
            return response

        stages[0] = _stage(
            PreviewStage.CONTEXT,
            PreviewStageStatus.SUCCEEDED,
            "context compiled",
            duration_ms=_ms_since(t0),
        )

        # Context intake blockers — do not fabricate a planning blocked artifact.
        blockers = tuple(initial_planning_blockers(context))
        if blockers:
            stages[4] = _stage(
                PreviewStage.PLANNING,
                PreviewStageStatus.BLOCKED,
                "planning blocked by context requirements",
                issues=sanitize_text_tuple(blockers),
            )
            response = ProgramAgentV2PreviewResponse(
                status=PreviewResultStatus.BLOCKED,
                prompt_version=prompt_version,
                stages=_finalize_stages(stages),
                context_summary=_diag(
                    context_summary, include_diagnostics=include_diagnostics
                ),
                split_selection=None,
                schedule=None,
                candidate_summary=None,
                planning_decision=None,
                assembled_week=None,
                reviewed_week=None,
                final_review_reasons=(),
                block_reasons=sanitize_text_tuple(blockers),
                blocked_stage=PreviewStage.CONTEXT,
                error=None,
                side_effects=PreviewSideEffectSummary(),
            )
            return response

        # 5–6 split
        t1 = time.perf_counter()
        try:
            split_selection = select_initial_split(context)
            split = get_split_skeleton(split_selection.split_id)
            split, augmentation_reasons = augmented_skeleton_for_context(
                context, split
            )
        except Exception as exc:  # noqa: BLE001
            _LOG.exception("program_agent_v2 preview split failed")
            stages[1] = _stage(
                PreviewStage.SPLIT,
                PreviewStageStatus.FAILED,
                "split selection failed",
                issues=("split_selection_failed",),
                duration_ms=_ms_since(t1),
            )
            response = _error_response(
                error_type=PreviewErrorType.SPLIT_ERROR,
                stage=PreviewStage.SPLIT,
                message="split selection failed",
                issues=("split_selection_failed",),
                retryable=False,
                stages=_finalize_stages(stages),
                prompt_version=prompt_version,
                context_summary=context_summary,
                include_diagnostics=include_diagnostics,
            )
            return response
        stages[1] = _stage(
            PreviewStage.SPLIT,
            PreviewStageStatus.SUCCEEDED,
            f"selected {split_selection.split_id.value}",
            # Coaches need to see which slots the volume ledger added and why.
            issues=augmentation_reasons,
            duration_ms=_ms_since(t1),
        )

        # 7 schedule
        t2 = time.perf_counter()
        try:
            schedule = schedule_initial_week(context, split)
        except Exception as exc:  # noqa: BLE001
            _LOG.exception("program_agent_v2 preview schedule failed")
            stages[2] = _stage(
                PreviewStage.SCHEDULE,
                PreviewStageStatus.FAILED,
                "schedule failed",
                issues=("schedule_failed",),
                duration_ms=_ms_since(t2),
            )
            response = _error_response(
                error_type=PreviewErrorType.SCHEDULE_ERROR,
                stage=PreviewStage.SCHEDULE,
                message="schedule failed",
                issues=("schedule_failed",),
                retryable=False,
                stages=_finalize_stages(stages),
                prompt_version=prompt_version,
                context_summary=context_summary,
                split_selection=split_selection,
                include_diagnostics=include_diagnostics,
            )
            return response
        stages[2] = _stage(
            PreviewStage.SCHEDULE,
            PreviewStageStatus.SUCCEEDED,
            f"scheduled {len(schedule.workouts)} workouts",
            duration_ms=_ms_since(t2),
        )

        # 8–10 candidates
        t3 = time.perf_counter()
        try:
            candidate_bundle = build_split_candidate_bundle(
                context,
                split,
                limit_per_role=request.limit_per_role,
                session_minutes_by_workout_id={
                    w.workout_id: w.available_minutes for w in schedule.workouts
                },
            )
            candidate_summary = build_preview_candidate_summary(candidate_bundle)
        except Exception as exc:  # noqa: BLE001
            _LOG.exception("program_agent_v2 preview candidates failed")
            stages[3] = _stage(
                PreviewStage.CANDIDATES,
                PreviewStageStatus.FAILED,
                "candidate generation failed",
                issues=("candidate_generation_failed",),
                duration_ms=_ms_since(t3),
            )
            response = _error_response(
                error_type=PreviewErrorType.CANDIDATE_ERROR,
                stage=PreviewStage.CANDIDATES,
                message="candidate generation failed",
                issues=("candidate_generation_failed",),
                retryable=False,
                stages=_finalize_stages(stages),
                prompt_version=prompt_version,
                context_summary=context_summary,
                split_selection=split_selection,
                schedule=schedule,
                include_diagnostics=include_diagnostics,
            )
            return response

        if candidate_bundle.status == "blocked":
            reasons = sanitize_text_tuple(
                tuple(
                    candidate_bundle.blocked_reasons
                    or ("candidate coverage blocked",)
                )
            )
            stages[3] = _stage(
                PreviewStage.CANDIDATES,
                PreviewStageStatus.BLOCKED,
                "required candidate coverage blocked",
                issues=reasons,
                duration_ms=_ms_since(t3),
            )
            # Do not fabricate InitialWeekPlanningBlocked — planning never ran.
            response = ProgramAgentV2PreviewResponse(
                status=PreviewResultStatus.BLOCKED,
                prompt_version=prompt_version,
                stages=_finalize_stages(stages),
                context_summary=_diag(
                    context_summary, include_diagnostics=include_diagnostics
                ),
                split_selection=_diag(
                    split_selection, include_diagnostics=include_diagnostics
                ),
                schedule=_diag(schedule, include_diagnostics=include_diagnostics),
                candidate_summary=_diag(
                    candidate_summary, include_diagnostics=include_diagnostics
                ),
                planning_decision=None,
                assembled_week=None,
                reviewed_week=None,
                final_review_reasons=(),
                block_reasons=reasons,
                blocked_stage=PreviewStage.CANDIDATES,
                error=None,
                side_effects=PreviewSideEffectSummary(),
            )
            return response

        stages[3] = _stage(
            PreviewStage.CANDIDATES,
            PreviewStageStatus.SUCCEEDED,
            f"candidates ready ({candidate_bundle.status})",
            duration_ms=_ms_since(t3),
        )

        # 11–13 planning (exact artifacts, no recompute)
        t4 = time.perf_counter()
        try:
            planning = generate_initial_week_planning_decision_from_artifacts(
                context=context,
                split_selection=split_selection,
                split=split,
                schedule=schedule,
                candidate_bundle=candidate_bundle,
                model_client=model_client,
            )
        except ProgramAgentV2ModelUnavailableError as exc:
            stages[4] = _stage(
                PreviewStage.PLANNING,
                PreviewStageStatus.FAILED,
                "model unavailable",
                issues=("model_unavailable",),
                duration_ms=_ms_since(t4),
            )
            response = _error_response(
                error_type=PreviewErrorType.MODEL_UNAVAILABLE,
                stage=PreviewStage.PLANNING,
                message="preview model unavailable",
                issues=("model_unavailable",),
                retryable=True,
                stages=_finalize_stages(stages),
                prompt_version=prompt_version,
                context_summary=context_summary,
                split_selection=split_selection,
                schedule=schedule,
                candidate_summary=candidate_summary,
                include_diagnostics=include_diagnostics,
            )
            return response
        except ProgramAgentV2PlannerTransportError as exc:
            # Never forward provider bodies — only short safe issue codes.
            raw_issues = tuple(exc.issues) if exc.issues else ("planner_transport_failed",)
            safe_issues = tuple(
                i
                for i in raw_issues
                if isinstance(i, str)
                and 0 < len(i) < 120
                and "{" not in i
                and "<html" not in i.lower()
            ) or ("planner_transport_failed",)
            stages[4] = _stage(
                PreviewStage.PLANNING,
                PreviewStageStatus.FAILED,
                "planner transport failure",
                issues=safe_issues,
                duration_ms=_ms_since(t4),
            )
            response = _error_response(
                error_type=PreviewErrorType.PLANNER_TRANSPORT_ERROR,
                stage=PreviewStage.PLANNING,
                message="planner transport failure",
                issues=safe_issues,
                retryable=True,
                stages=_finalize_stages(stages),
                prompt_version=prompt_version,
                context_summary=context_summary,
                split_selection=split_selection,
                schedule=schedule,
                candidate_summary=candidate_summary,
                include_diagnostics=include_diagnostics,
            )
            return response
        except ProgramAgentV2PlannerValidationError as exc:
            stages[4] = _stage(
                PreviewStage.PLANNING,
                PreviewStageStatus.FAILED,
                "planner validation failure",
                issues=sanitize_text_tuple(tuple(exc.issues) or ("planner_validation_failed",)),
                duration_ms=_ms_since(t4),
            )
            response = _error_response(
                error_type=PreviewErrorType.PLANNER_VALIDATION_ERROR,
                stage=PreviewStage.PLANNING,
                message="planner validation failure",
                issues=sanitize_text_tuple(
                    tuple(exc.issues) or ("planner_validation_failed",)
                ),
                retryable=False,
                stages=_finalize_stages(stages),
                prompt_version=prompt_version,
                context_summary=context_summary,
                split_selection=split_selection,
                schedule=schedule,
                candidate_summary=candidate_summary,
                include_diagnostics=include_diagnostics,
            )
            return response
        except Exception as exc:  # noqa: BLE001
            _LOG.exception("program_agent_v2 preview planning unexpected failure")
            stages[4] = _stage(
                PreviewStage.PLANNING,
                PreviewStageStatus.FAILED,
                "planning failed",
                issues=("internal_planning_error",),
                duration_ms=_ms_since(t4),
            )
            response = _error_response(
                error_type=PreviewErrorType.INTERNAL_ERROR,
                stage=PreviewStage.PLANNING,
                message="internal planning error",
                issues=("internal_planning_error",),
                retryable=False,
                stages=_finalize_stages(stages),
                prompt_version=prompt_version,
                context_summary=context_summary,
                split_selection=split_selection,
                schedule=schedule,
                candidate_summary=candidate_summary,
                include_diagnostics=include_diagnostics,
            )
            return response

        if isinstance(planning, InitialWeekPlanningBlocked):
            blocked = _sanitize_blocked_decision(planning)
            reasons = tuple(blocked.block_reasons)
            stages[4] = _stage(
                PreviewStage.PLANNING,
                PreviewStageStatus.BLOCKED,
                "planning blocked",
                issues=reasons,
                duration_ms=_ms_since(t4),
            )
            response = ProgramAgentV2PreviewResponse(
                status=PreviewResultStatus.BLOCKED,
                prompt_version=prompt_version,
                stages=_finalize_stages(stages),
                context_summary=_diag(
                    context_summary, include_diagnostics=include_diagnostics
                ),
                split_selection=_diag(
                    split_selection, include_diagnostics=include_diagnostics
                ),
                schedule=_diag(schedule, include_diagnostics=include_diagnostics),
                candidate_summary=_diag(
                    candidate_summary, include_diagnostics=include_diagnostics
                ),
                planning_decision=_diag(blocked, include_diagnostics=include_diagnostics),
                assembled_week=None,
                reviewed_week=None,
                final_review_reasons=(),
                block_reasons=reasons,
                blocked_stage=PreviewStage.PLANNING,
                error=None,
                side_effects=PreviewSideEffectSummary(),
            )
            return response

        decision: InitialWeekPlanningDecision = planning
        decision_for_response = _sanitize_planning_decision(decision)
        stages[4] = _stage(
            PreviewStage.PLANNING,
            PreviewStageStatus.SUCCEEDED,
            "planning decision ready",
            duration_ms=_ms_since(t4),
        )

        # 14–15 assembly — exact same objects (unsanitized decision identity)
        t5 = time.perf_counter()
        try:
            assembled: AssembledInitialWeek = assemble_initial_week_proposal(
                context=context,
                split_selection=split_selection,
                split=split,
                schedule=schedule,
                candidate_bundle=candidate_bundle,
                decision=decision,
            )
        except ProgramAgentV2AssemblyInputMismatchError as exc:
            stages[5] = _stage(
                PreviewStage.ASSEMBLY,
                PreviewStageStatus.FAILED,
                "assembly input mismatch",
                issues=sanitize_text_tuple(tuple(exc.issues) or ("assembly_input_mismatch",)),
                duration_ms=_ms_since(t5),
            )
            response = _error_response(
                error_type=PreviewErrorType.ASSEMBLY_INPUT_ERROR,
                stage=PreviewStage.ASSEMBLY,
                message="assembly input mismatch",
                issues=sanitize_text_tuple(
                    tuple(exc.issues) or ("assembly_input_mismatch",)
                ),
                retryable=False,
                stages=_finalize_stages(stages),
                prompt_version=prompt_version,
                context_summary=context_summary,
                split_selection=split_selection,
                schedule=schedule,
                candidate_summary=candidate_summary,
                planning_decision=decision_for_response,
                include_diagnostics=include_diagnostics,
            )
            return response
        except ProgramAgentV2AssemblyCandidateError as exc:
            stages[5] = _stage(
                PreviewStage.ASSEMBLY,
                PreviewStageStatus.FAILED,
                "assembly candidate error",
                issues=sanitize_text_tuple(
                    tuple(exc.issues) or ("assembly_candidate_error",)
                ),
                duration_ms=_ms_since(t5),
            )
            response = _error_response(
                error_type=PreviewErrorType.ASSEMBLY_CANDIDATE_ERROR,
                stage=PreviewStage.ASSEMBLY,
                message="assembly candidate error",
                issues=sanitize_text_tuple(
                    tuple(exc.issues) or ("assembly_candidate_error",)
                ),
                retryable=False,
                stages=_finalize_stages(stages),
                prompt_version=prompt_version,
                context_summary=context_summary,
                split_selection=split_selection,
                schedule=schedule,
                candidate_summary=candidate_summary,
                planning_decision=decision_for_response,
                include_diagnostics=include_diagnostics,
            )
            return response
        except ProgramAgentV2AssemblyContractError as exc:
            stages[5] = _stage(
                PreviewStage.ASSEMBLY,
                PreviewStageStatus.FAILED,
                "assembly contract error",
                issues=sanitize_text_tuple(
                    tuple(exc.issues) or ("assembly_contract_error",)
                ),
                duration_ms=_ms_since(t5),
            )
            response = _error_response(
                error_type=PreviewErrorType.ASSEMBLY_CONTRACT_ERROR,
                stage=PreviewStage.ASSEMBLY,
                message="assembly contract error",
                issues=sanitize_text_tuple(
                    tuple(exc.issues) or ("assembly_contract_error",)
                ),
                retryable=False,
                stages=_finalize_stages(stages),
                prompt_version=prompt_version,
                context_summary=context_summary,
                split_selection=split_selection,
                schedule=schedule,
                candidate_summary=candidate_summary,
                planning_decision=decision_for_response,
                include_diagnostics=include_diagnostics,
            )
            return response
        except Exception as exc:  # noqa: BLE001
            _LOG.exception("program_agent_v2 preview assembly unexpected failure")
            stages[5] = _stage(
                PreviewStage.ASSEMBLY,
                PreviewStageStatus.FAILED,
                "assembly failed",
                issues=("internal_assembly_error",),
                duration_ms=_ms_since(t5),
            )
            response = _error_response(
                error_type=PreviewErrorType.INTERNAL_ERROR,
                stage=PreviewStage.ASSEMBLY,
                message="internal assembly error",
                issues=("internal_assembly_error",),
                retryable=False,
                stages=_finalize_stages(stages),
                prompt_version=prompt_version,
                context_summary=context_summary,
                split_selection=split_selection,
                schedule=schedule,
                candidate_summary=candidate_summary,
                planning_decision=decision_for_response,
                include_diagnostics=include_diagnostics,
            )
            return response

        stages[5] = _stage(
            PreviewStage.ASSEMBLY,
            PreviewStageStatus.SUCCEEDED,
            "week assembled",
            duration_ms=_ms_since(t5),
        )

        # 16–17 quality — exact same objects
        t6 = time.perf_counter()
        try:
            reviewed: ReviewedInitialWeek = review_initial_week_quality(
                context=context,
                split_selection=split_selection,
                split=split,
                schedule=schedule,
                candidate_bundle=candidate_bundle,
                decision=decision,
                assembled=assembled,
            )
        except (ValidationError, ValueError) as exc:
            stages[6] = _stage(
                PreviewStage.QUALITY,
                PreviewStageStatus.FAILED,
                "quality review failed",
                issues=("quality_review_failed",),
                duration_ms=_ms_since(t6),
            )
            response = _error_response(
                error_type=PreviewErrorType.QUALITY_ERROR,
                stage=PreviewStage.QUALITY,
                message="quality review failed",
                issues=("quality_review_failed",),
                retryable=False,
                stages=_finalize_stages(stages),
                prompt_version=prompt_version,
                context_summary=context_summary,
                split_selection=split_selection,
                schedule=schedule,
                candidate_summary=candidate_summary,
                planning_decision=decision_for_response,
                assembled_week=_sanitize_assembled_week(assembled),
                include_diagnostics=include_diagnostics,
            )
            return response
        except Exception as exc:  # noqa: BLE001
            _LOG.exception("program_agent_v2 preview quality unexpected failure")
            stages[6] = _stage(
                PreviewStage.QUALITY,
                PreviewStageStatus.FAILED,
                "quality review failed",
                issues=("internal_quality_error",),
                duration_ms=_ms_since(t6),
            )
            response = _error_response(
                error_type=PreviewErrorType.INTERNAL_ERROR,
                stage=PreviewStage.QUALITY,
                message="internal quality error",
                issues=("internal_quality_error",),
                retryable=False,
                stages=_finalize_stages(stages),
                prompt_version=prompt_version,
                context_summary=context_summary,
                split_selection=split_selection,
                schedule=schedule,
                candidate_summary=candidate_summary,
                planning_decision=decision_for_response,
                assembled_week=_sanitize_assembled_week(assembled),
                include_diagnostics=include_diagnostics,
            )
            return response

        stages[6] = _stage(
            PreviewStage.QUALITY,
            PreviewStageStatus.SUCCEEDED,
            f"quality status {reviewed.status.value}",
            duration_ms=_ms_since(t6),
        )

        if reviewed.status == QualityReviewStatus.PASS:
            status = PreviewResultStatus.READY
        elif reviewed.status == QualityReviewStatus.NEEDS_REVIEW:
            status = PreviewResultStatus.NEEDS_REVIEW
        else:
            status = PreviewResultStatus.REJECTED

        reviewed_for_response = _sanitize_reviewed_week(reviewed)
        assembled_for_response = _sanitize_assembled_week(assembled)
        final_reasons = sanitize_text_tuple(
            tuple(reviewed_for_response.final_review_reasons)
        )
        response = ProgramAgentV2PreviewResponse(
            status=status,
            prompt_version=prompt_version,
            stages=_finalize_stages(stages),
            context_summary=_diag(
                context_summary, include_diagnostics=include_diagnostics
            ),
            split_selection=_diag(
                split_selection, include_diagnostics=include_diagnostics
            ),
            schedule=_diag(schedule, include_diagnostics=include_diagnostics),
            candidate_summary=_diag(
                candidate_summary, include_diagnostics=include_diagnostics
            ),
            planning_decision=_diag(
                decision_for_response, include_diagnostics=include_diagnostics
            ),
            assembled_week=_diag(
                assembled_for_response, include_diagnostics=include_diagnostics
            ),
            reviewed_week=reviewed_for_response,
            final_review_reasons=final_reasons,
            block_reasons=(),
            blocked_stage=None,
            error=None,
            side_effects=PreviewSideEffectSummary(),
        )
        return response
    finally:
        if json_fingerprint(request.snapshot) != snapshot_fingerprint:
            raise RuntimeError("preview mutated request snapshot")



def run_program_agent_v2_preview(
    request: ProgramAgentV2PreviewRequest,
    *,
    model_client: InitialWeekPlannerModelClient,
) -> ProgramAgentV2PreviewResponse:
    """Orchestrate Steps 2–8 and enforce the response size ceiling."""
    response = _run_program_agent_v2_preview_impl(
        request, model_client=model_client
    )
    return enforce_preview_response_size(response)


def json_fingerprint(value: Mapping[str, Any]) -> str:
    """Strict JSON fingerprint — never coerce non-JSON values with default=str."""
    return json.dumps(value, sort_keys=True, separators=(",", ":"))


def clone_snapshot(snapshot: Mapping[str, Any]) -> dict[str, Any]:
    return copy.deepcopy(dict(snapshot))


__all__ = [
    "ProgramAgentV2ModelUnavailableError",
    "build_preview_candidate_summary",
    "build_preview_context_summary",
    "clone_snapshot",
    "json_fingerprint",
    "run_program_agent_v2_preview",
]
