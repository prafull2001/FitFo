"""Program Agent V2 Step 8 — Week 1 quality validation orchestrator.

Evaluates an assembled Week 1 proposal. Does not mutate plans, call models,
or persist programs.
"""

from __future__ import annotations

from typing import Any, Mapping

from app.services.program_agent_v2_assembler import (
    ProgramAgentV2AssemblyError,
    assemble_initial_week_proposal,
    assembled_initial_week_to_dict,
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
    ProgramAgentV2PlannerTransportError,
    ProgramAgentV2PlannerValidationError,
    generate_initial_week_planning_decision,
)
from app.services.program_agent_v2_planner_contracts import (
    InitialWeekPlanningBlocked,
    InitialWeekPlanningDecision,
)
from app.services.program_agent_v2_planner_prompt import (
    INITIAL_WEEK_PLANNER_PROMPT_VERSION,
)
from app.services.program_agent_v2_quality_contracts import (
    META_FINDING_CODES,
    ProgramQualityReview,
    QualityFindingCode,
    QualityFindingSeverity,
    ReviewedInitialWeek,
    program_quality_review_to_dict,
    reviewed_initial_week_to_dict,
)
from app.services.program_agent_v2_quality_rules import (
    append_metadata_findings,
    collect_exercise_quality_findings,
    collect_explainability_findings,
    collect_fatigue_findings,
    collect_hard_validation_findings,
    collect_movement_balance_findings,
    collect_pain_review_findings,
    collect_personalization_findings,
    dedupe_findings,
    derive_status_and_reasons,
    score_dimensions,
    sort_findings,
    collect_volume_ledger_findings,
    summarize_role_groups,
    summarize_weekly_muscle_exposure,
)
from app.services.program_agent_v2_settings import (
    volume_ledger_enforced_from_settings,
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
from app.services.program_agent_v2_splits import SplitSkeleton, get_split_skeleton
from app.services.program_agent_v2_skeleton_builder import (
    augmented_skeleton_for_context,
)

GOLDEN_HARD_FAILURE_CODE_MAP: tuple[tuple[str, QualityFindingCode], ...] = (
    ("workout_count", QualityFindingCode.SPLIT_STRUCTURE_MISMATCH),
    ("forbid_bodyweight", QualityFindingCode.EQUIPMENT_UNAVAILABLE),
    ("equipment", QualityFindingCode.EQUIPMENT_UNAVAILABLE),
    ("unavailable", QualityFindingCode.EQUIPMENT_UNAVAILABLE),
    ("forbid_exercise", QualityFindingCode.EXPLICIT_AVOID_SELECTED),
    ("avoid", QualityFindingCode.EXPLICIT_AVOID_SELECTED),
    ("house_failure_protocol", QualityFindingCode.PROTOCOL_SETS_MISMATCH),
    ("sets", QualityFindingCode.PROTOCOL_SETS_MISMATCH),
    ("rep", QualityFindingCode.PROTOCOL_REP_RANGE_MISMATCH),
    ("above 10", QualityFindingCode.PROTOCOL_REP_RANGE_MISMATCH),
    ("pain", QualityFindingCode.PAIN_TRIGGER_CONFLICT),
    (
        "required_coach_review_missing",
        QualityFindingCode.REQUIRED_COACH_REVIEW_MISSING,
    ),
    ("requires_coach_review", QualityFindingCode.REQUIRED_COACH_REVIEW_MISSING),
    ("coach_review", QualityFindingCode.REQUIRED_COACH_REVIEW_MISSING),
    ("max_session", QualityFindingCode.TIME_INELIGIBLE_SLOT_SELECTED),
    ("session", QualityFindingCode.TIME_INELIGIBLE_SLOT_SELECTED),
    ("invalid exercise", QualityFindingCode.NON_V2_EXERCISE),
    ("unknown exercise", QualityFindingCode.NON_V2_EXERCISE),
    ("exercise_id", QualityFindingCode.NON_V2_EXERCISE),
)


def map_golden_failure_to_quality_code(failure: str) -> QualityFindingCode | None:
    """Map a Step 1 golden hard-failure string to a Step 8 finding code."""
    text = (failure or "").strip().lower()
    if not text:
        return None
    for needle, code in GOLDEN_HARD_FAILURE_CODE_MAP:
        if needle in text:
            return code
    return None


def validate_initial_week_quality(
    *,
    context: ProgramAgentV2Context,
    split_selection: SplitSelection,
    split: SplitSkeleton,
    schedule: InitialWeekSchedule,
    candidate_bundle: SplitCandidateBundle,
    decision: InitialWeekPlanningDecision,
    assembled: AssembledInitialWeek,
) -> ProgramQualityReview:
    findings = []
    # 1–2 hard validation + safety/protocol
    findings.extend(
        collect_hard_validation_findings(
            context=context,
            split_selection=split_selection,
            split=split,
            schedule=schedule,
            candidate_bundle=candidate_bundle,
            decision=decision,
            assembled=assembled,
        )
    )
    findings.extend(
        collect_pain_review_findings(context=context, assembled=assembled)
    )
    # 3–4 structure already in hard; exercise quality
    findings.extend(
        collect_exercise_quality_findings(
            context=context,
            candidate_bundle=candidate_bundle,
            assembled=assembled,
        )
    )
    # 5 movement balance
    findings.extend(
        collect_movement_balance_findings(
            split=split,
            candidate_bundle=candidate_bundle,
            assembled=assembled,
        )
    )
    # 5b weekly direct-volume ledger
    findings.extend(
        collect_volume_ledger_findings(
            context=context,
            assembled=assembled,
            enforced=volume_ledger_enforced_from_settings(),
        )
    )
    # 6 fatigue
    findings.extend(
        collect_fatigue_findings(schedule=schedule, assembled=assembled)
    )
    # 7 personalization
    findings.extend(
        collect_personalization_findings(
            context=context,
            candidate_bundle=candidate_bundle,
            assembled=assembled,
            split=split,
        )
    )
    # 8 explainability
    findings.extend(
        collect_explainability_findings(
            context=context,
            candidate_bundle=candidate_bundle,
            assembled=assembled,
        )
    )

    # 1–4: substantive findings only → score once → status → append metadata.
    substantive = sort_findings(dedupe_findings(findings))
    dimensions = score_dimensions(
        substantive,
        context=context,
        assembled=assembled,
        candidate_bundle=candidate_bundle,
    )
    total = sum(d.score for d in dimensions)
    status, reasons, requires = derive_status_and_reasons(
        substantive,
        total_score=total,
        assembled=assembled,
    )
    final_findings = append_metadata_findings(
        substantive,
        assembled=assembled,
        total_score=total,
        status=status,
    )
    hard_count = sum(
        1
        for f in final_findings
        if f.severity == QualityFindingSeverity.HARD_FAILURE
    )
    review_count = sum(
        1 for f in final_findings if f.severity == QualityFindingSeverity.REVIEW
    )
    _ = META_FINDING_CODES  # documented: never fed into score_dimensions
    return ProgramQualityReview(
        status=status,
        total_score=total,
        dimensions=dimensions,
        findings=tuple(final_findings),
        hard_failure_count=hard_count,
        review_finding_count=review_count,
        final_requires_coach_review=requires,
        final_review_reasons=reasons,
    )


def review_initial_week_quality(
    *,
    context: ProgramAgentV2Context,
    split_selection: SplitSelection,
    split: SplitSkeleton,
    schedule: InitialWeekSchedule,
    candidate_bundle: SplitCandidateBundle,
    decision: InitialWeekPlanningDecision,
    assembled: AssembledInitialWeek,
) -> ReviewedInitialWeek:
    quality = validate_initial_week_quality(
        context=context,
        split_selection=split_selection,
        split=split,
        schedule=schedule,
        candidate_bundle=candidate_bundle,
        decision=decision,
        assembled=assembled,
    )
    return ReviewedInitialWeek(
        status=quality.status,
        assembled=assembled,
        quality_review=quality,
        final_requires_coach_review=quality.final_requires_coach_review,
        final_review_reasons=quality.final_review_reasons,
    )


def explain_quality_findings(review: ProgramQualityReview) -> dict[str, Any]:
    return {
        "status": review.status.value,
        "total_score": review.total_score,
        "maximum_score": review.maximum_score,
        "hard_failure_count": review.hard_failure_count,
        "review_finding_count": review.review_finding_count,
        "final_requires_coach_review": review.final_requires_coach_review,
        "final_review_reasons": list(review.final_review_reasons),
        "dimensions": [
            {
                "dimension": d.dimension.value,
                "score": d.score,
                "rationale": d.rationale,
                "finding_codes": [c.value for c in d.finding_codes],
            }
            for d in review.dimensions
        ],
        "findings": [
            {
                "code": f.code.value,
                "severity": f.severity.value,
                "category": f.category.value,
                "message": f.message,
                "workout_id": f.workout_id,
                "slot_id": f.slot_id,
                "exercise_id": f.exercise_id,
                "role_id": f.role_id.value if f.role_id else None,
                "evidence": list(f.evidence),
            }
            for f in review.findings
        ],
    }


def preview_reviewed_initial_week(
    snapshot: Mapping[str, Any],
    *,
    model_client: InitialWeekPlannerModelClient,
    limit_per_role: int = 5,
) -> dict[str, Any]:
    context = build_program_agent_v2_context(snapshot)
    blockers = initial_planning_blockers(context)
    try:
        planning = generate_initial_week_planning_decision(
            context,
            model_client=model_client,
            limit_per_role=limit_per_role,
        )
    except ProgramAgentV2PlannerValidationError as exc:
        return {
            "status": "planner_error",
            "error": {"type": "validation_error", "issues": list(exc.issues)},
            "context_blockers": list(blockers),
        }
    except ProgramAgentV2PlannerTransportError as exc:
        return {
            "status": "planner_error",
            "error": {"type": "transport_error", "message": str(exc)},
            "context_blockers": list(blockers),
        }

    if isinstance(planning, InitialWeekPlanningBlocked):
        return {
            "status": "blocked",
            "planning_decision": planning.model_dump(mode="json"),
            "block_reasons": list(planning.block_reasons),
            "context_blockers": list(blockers),
            "assembled": None,
            "quality_review": None,
        }

    decision = planning
    try:
        split_selection = select_initial_split(context)
        split, _augmentation_reasons = augmented_skeleton_for_context(
            context, get_split_skeleton(split_selection.split_id)
        )
        schedule = schedule_initial_week(context, split)
        candidate_bundle = build_split_candidate_bundle(
            context,
            split,
            limit_per_role=limit_per_role,
            session_minutes_by_workout_id={
                w.workout_id: w.available_minutes for w in schedule.workouts
            },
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
    except ProgramAgentV2AssemblyError as exc:
        return {
            "status": "assembly_error",
            "error": {"type": type(exc).__name__, "issues": list(exc.issues)},
            "planning_decision": decision.model_dump(mode="json"),
            "context_blockers": list(blockers),
            "assembled": None,
            "quality_review": None,
        }
    except ValueError as exc:
        return {
            "status": "assembly_error",
            "error": {"type": "ValueError", "message": str(exc)},
            "planning_decision": decision.model_dump(mode="json"),
            "context_blockers": list(blockers),
            "assembled": None,
            "quality_review": None,
        }

    return {
        "status": reviewed.status.value,
        "prompt_version": INITIAL_WEEK_PLANNER_PROMPT_VERSION,
        "planning_decision": decision.model_dump(mode="json"),
        "assembled": assembled_initial_week_to_dict(reviewed.assembled),
        "quality_review": program_quality_review_to_dict(reviewed.quality_review),
        "reviewed": reviewed_initial_week_to_dict(reviewed),
        "muscle_exposure": [
            row.model_dump(mode="json")
            for row in summarize_weekly_muscle_exposure(reviewed.assembled)
        ],
        "role_groups": [
            row.model_dump(mode="json")
            for row in summarize_role_groups(reviewed.assembled)
        ],
        "context_blockers": list(blockers),
        "error": None,
    }


__all__ = [
    "GOLDEN_HARD_FAILURE_CODE_MAP",
    "map_golden_failure_to_quality_code",
    "review_initial_week_quality",
    "validate_initial_week_quality",
    "program_quality_review_to_dict",
    "reviewed_initial_week_to_dict",
    "summarize_weekly_muscle_exposure",
    "summarize_role_groups",
    "explain_quality_findings",
    "preview_reviewed_initial_week",
]
