"""Program Agent V2 Step 8 — deterministic quality rule helpers.

Pure finding collectors and scorers. Does not mutate proposals or call models.
"""

from __future__ import annotations

from collections import defaultdict
from typing import Iterable, Sequence

from app.services.program_agent_v2_assembler import (
    normalize_pain_trigger_token,
    validate_assembled_initial_week,
)
from app.services.program_agent_v2_assembly_contracts import AssembledInitialWeek
from app.services.program_agent_v2_candidates import (
    RankedExerciseCandidate,
    SplitCandidateBundle,
    client_equipment_tokens,
    exercise_equipment_available,
    exercise_matches_preference_token,
    is_beginner_like_client,
    preference_lists_for_context,
    priority_muscle_tags,
)
from app.services.program_agent_v2_context import ProgramAgentV2Context
from app.services.program_agent_v2_contracts import WEEKDAY_SLUG_TO_INDEX, WeekdaySlug
from app.services.program_agent_v2_exercise_catalog import (
    QualityTier,
    get_v2_exercise,
    normalize_name,
)
from app.services.program_agent_v2_planner_contracts import (
    InitialWeekPlanningDecision,
    PlannerSlotAction,
)
from app.services.program_agent_v2_priority_taxonomy import (
    client_priority_tokens,
    exercise_covers_priority,
    primary_muscles_match_any_priority,
)
from app.services.program_agent_v2_quality_contracts import (
    META_FINDING_CODES,
    MuscleExposureSummary,
    QualityDimension,
    QualityDimensionScore,
    QualityFinding,
    QualityFindingCategory,
    QualityFindingCode,
    QualityFindingSeverity,
    QualityReviewStatus,
    RoleGroupSummary,
)
from app.services.program_agent_v2_schedule import (
    InitialWeekSchedule,
    eligible_slots_for_workout,
)
from app.services.program_agent_v2_split_selection import SplitSelection
from app.services.program_agent_v2_splits import SplitSkeleton
from app.services.program_agent_v2_taxonomy import ProgramRoleId, SplitId, role_rep_range
from app.services.program_agent_v2_volume_ledger import (
    build_weekly_volume_targets,
    compute_volume_deficits,
    measure_weekly_volume,
)

PRESS_ROLES = frozenset(
    {
        ProgramRoleId.PRIMARY_HORIZONTAL_PRESS,
        ProgramRoleId.SECONDARY_HORIZONTAL_PRESS,
        ProgramRoleId.PRIMARY_VERTICAL_PRESS,
        ProgramRoleId.SECONDARY_VERTICAL_PRESS,
    }
)
PULL_ROLES = frozenset(
    {
        ProgramRoleId.PRIMARY_HORIZONTAL_PULL,
        ProgramRoleId.SECONDARY_HORIZONTAL_PULL,
        ProgramRoleId.PRIMARY_VERTICAL_PULL,
        ProgramRoleId.SECONDARY_VERTICAL_PULL,
    }
)
KNEE_ROLES = frozenset(
    {
        ProgramRoleId.PRIMARY_SQUAT,
        ProgramRoleId.SECONDARY_SQUAT,
        ProgramRoleId.SINGLE_LEG_KNEE_DOMINANT,
        ProgramRoleId.QUAD_ISOLATION,
    }
)
HIP_ROLES = frozenset(
    {
        ProgramRoleId.PRIMARY_HINGE,
        ProgramRoleId.SECONDARY_HINGE,
        ProgramRoleId.HIP_EXTENSION,
        ProgramRoleId.HAMSTRING_ISOLATION,
        ProgramRoleId.GLUTE_ISOLATION,
    }
)

ROLE_GROUP_BY_ROLE: dict[ProgramRoleId, str] = {
    ProgramRoleId.PRIMARY_HORIZONTAL_PRESS: "horizontal_press",
    ProgramRoleId.SECONDARY_HORIZONTAL_PRESS: "horizontal_press",
    ProgramRoleId.PRIMARY_VERTICAL_PRESS: "vertical_press",
    ProgramRoleId.SECONDARY_VERTICAL_PRESS: "vertical_press",
    ProgramRoleId.PRIMARY_HORIZONTAL_PULL: "horizontal_pull",
    ProgramRoleId.SECONDARY_HORIZONTAL_PULL: "horizontal_pull",
    ProgramRoleId.PRIMARY_VERTICAL_PULL: "vertical_pull",
    ProgramRoleId.SECONDARY_VERTICAL_PULL: "vertical_pull",
    ProgramRoleId.PRIMARY_SQUAT: "knee_dominant",
    ProgramRoleId.SECONDARY_SQUAT: "knee_dominant",
    ProgramRoleId.SINGLE_LEG_KNEE_DOMINANT: "knee_dominant",
    ProgramRoleId.QUAD_ISOLATION: "knee_dominant",
    ProgramRoleId.PRIMARY_HINGE: "hip_dominant",
    ProgramRoleId.SECONDARY_HINGE: "hip_dominant",
    ProgramRoleId.HIP_EXTENSION: "hip_dominant",
    ProgramRoleId.HAMSTRING_ISOLATION: "hip_dominant",
    ProgramRoleId.GLUTE_ISOLATION: "hip_dominant",
    ProgramRoleId.CHEST_ISOLATION: "chest_isolation",
    ProgramRoleId.LAT_ISOLATION: "lat_isolation",
    ProgramRoleId.BICEPS_SUPINATED_ISOLATION: "biceps",
    ProgramRoleId.BICEPS_NEUTRAL_ISOLATION: "biceps",
    ProgramRoleId.TRICEPS_PRESSDOWN_ISOLATION: "triceps",
    ProgramRoleId.TRICEPS_OVERHEAD_ISOLATION: "triceps",
    ProgramRoleId.LATERAL_DELT_ISOLATION: "delts",
    ProgramRoleId.REAR_DELT_ISOLATION: "delts",
    ProgramRoleId.CALF_ISOLATION: "calves",
    ProgramRoleId.CORE_FLEXION: "core",
    ProgramRoleId.CORE_ANTI_EXTENSION: "core",
}

ROLE_GROUP_ORDER = (
    "horizontal_press",
    "vertical_press",
    "horizontal_pull",
    "vertical_pull",
    "knee_dominant",
    "hip_dominant",
    "chest_isolation",
    "lat_isolation",
    "biceps",
    "triceps",
    "delts",
    "calves",
    "core",
)

GENERIC_REASON_PHRASES = frozenset(
    {
        "top ranked candidate",
        "best option",
        "good fit",
        "selected exercise",
        "appropriate choice",
    }
)

_NO_PAIN = frozenset({"none", "no_pain", "no pain"})

_FINDING_SORT_BUCKET = {
    QualityFindingCategory.STRUCTURE: 0,
    QualityFindingCategory.SAFETY: 1,
    QualityFindingCategory.PROTOCOL: 2,
    QualityFindingCategory.EXERCISE_SELECTION: 3,
    QualityFindingCategory.MOVEMENT_BALANCE: 4,
    QualityFindingCategory.FATIGUE: 5,
    QualityFindingCategory.SCHEDULE: 5,
    QualityFindingCategory.PERSONALIZATION: 6,
    QualityFindingCategory.EXPLAINABILITY: 7,
}


def normalize_reason_phrase(text: str) -> str:
    s = (text or "").strip().lower()
    while "  " in s:
        s = s.replace("  ", " ")
    s = s.strip(" .!?:;")
    while "  " in s:
        s = s.replace("  ", " ")
    return s


def is_generic_reason(reason: str) -> bool:
    return normalize_reason_phrase(reason) in GENERIC_REASON_PHRASES


def has_meaningful_client_signal(signals: Sequence[str]) -> bool:
    for signal in signals or ():
        if not isinstance(signal, str):
            continue
        text = signal.strip()
        if (
            text.startswith("preferred_match")
            or text.startswith("continuity:")
            or text.startswith("priority:")
        ):
            return True
    return False


def _is_noop_pain_flag(flag: str) -> bool:
    normalized = flag.strip().lower().replace("-", " ")
    while "  " in normalized:
        normalized = normalized.replace("  ", " ")
    return normalized in _NO_PAIN or normalized.replace(" ", "_") in {"none", "no_pain"}


def finding(
    *,
    code: QualityFindingCode,
    severity: QualityFindingSeverity,
    category: QualityFindingCategory,
    message: str,
    workout_id: str | None = None,
    slot_id: str | None = None,
    exercise_id: str | None = None,
    role_id: ProgramRoleId | None = None,
    evidence: Sequence[str] = (),
) -> QualityFinding:
    auto_reject = severity == QualityFindingSeverity.HARD_FAILURE
    requires_review = severity in {
        QualityFindingSeverity.HARD_FAILURE,
        QualityFindingSeverity.REVIEW,
    }
    return QualityFinding(
        code=code,
        severity=severity,
        category=category,
        message=message,
        workout_id=workout_id,
        slot_id=slot_id,
        exercise_id=exercise_id,
        role_id=role_id,
        evidence=tuple(evidence),
        requires_coach_review=requires_review,
        auto_reject=auto_reject,
    )


def _find_candidate(
    candidate_bundle: SplitCandidateBundle,
    *,
    workout_id: str,
    slot_id: str,
    role_id: ProgramRoleId,
    exercise_id: str,
) -> RankedExerciseCandidate | None:
    for workout in candidate_bundle.workouts:
        if workout.workout_id != workout_id:
            continue
        for slot in workout.slots:
            if slot.slot_id != slot_id:
                continue
            for role_set in slot.role_candidate_sets:
                if role_set.role_id != role_id:
                    continue
                for candidate in role_set.candidates:
                    if candidate.exercise_id == exercise_id:
                        return candidate
    return None


def _role_candidates(
    candidate_bundle: SplitCandidateBundle,
    *,
    workout_id: str,
    slot_id: str,
    role_id: ProgramRoleId,
) -> tuple[RankedExerciseCandidate, ...]:
    for workout in candidate_bundle.workouts:
        if workout.workout_id != workout_id:
            continue
        for slot in workout.slots:
            if slot.slot_id != slot_id:
                continue
            for role_set in slot.role_candidate_sets:
                if role_set.role_id == role_id:
                    return tuple(role_set.candidates)
    return ()


def summarize_weekly_muscle_exposure(
    assembled: AssembledInitialWeek,
) -> tuple[MuscleExposureSummary, ...]:
    primary: dict[str, int] = defaultdict(int)
    secondary: dict[str, int] = defaultdict(int)
    workouts: dict[str, list[str]] = defaultdict(list)
    for workout in assembled.proposal.week.workouts:
        for exercise in workout.exercises:
            try:
                ex = get_v2_exercise(exercise.exercise_id)
            except KeyError:
                continue
            for muscle in ex.primary_muscles:
                primary[muscle] += 2
                if workout.workout_id not in workouts[muscle]:
                    workouts[muscle].append(workout.workout_id)
            for muscle in ex.secondary_muscles:
                secondary[muscle] += 2
                if workout.workout_id not in workouts[muscle]:
                    workouts[muscle].append(workout.workout_id)
    muscles = sorted(set(primary) | set(secondary))
    return tuple(
        MuscleExposureSummary(
            muscle=m,
            primary_sets=primary.get(m, 0),
            secondary_exposures=secondary.get(m, 0),
            workout_ids=tuple(workouts.get(m, ())),
        )
        for m in muscles
    )


def summarize_role_groups(
    assembled: AssembledInitialWeek,
) -> tuple[RoleGroupSummary, ...]:
    counts: dict[str, int] = defaultdict(int)
    sets: dict[str, int] = defaultdict(int)
    workouts: dict[str, list[str]] = defaultdict(list)
    for workout in assembled.proposal.week.workouts:
        for exercise in workout.exercises:
            group = ROLE_GROUP_BY_ROLE.get(exercise.role_id)
            if not group:
                continue
            counts[group] += 1
            sets[group] += exercise.sets
            if workout.workout_id not in workouts[group]:
                workouts[group].append(workout.workout_id)
    return tuple(
        RoleGroupSummary(
            group=g,
            exercise_count=counts.get(g, 0),
            working_sets=sets.get(g, 0),
            workout_ids=tuple(workouts.get(g, ())),
        )
        for g in ROLE_GROUP_ORDER
        if counts.get(g, 0) or sets.get(g, 0)
    )


def _active_pain_triggers(context: ProgramAgentV2Context) -> frozenset[str]:
    """Movement-specific triggers that can support a hard safety finding."""
    out: set[str] = set()
    for values in (context.client.limitations.pain_triggers or {}).values():
        if not isinstance(values, (list, tuple)):
            continue
        for item in values:
            token = normalize_pain_trigger_token(item)
            # "other" is a catch-all requiring review, not evidence that every
            # catalog exercise carrying the same generic tag is unsafe.
            if token and token != "other":
                out.add(token)
    return frozenset(out)


def _active_pain_regions(context: ProgramAgentV2Context) -> frozenset[str]:
    out: set[str] = set()
    for flag in context.client.limitations.pain_flags or []:
        if not isinstance(flag, str) or _is_noop_pain_flag(flag):
            continue
        token = flag.strip().lower().replace("-", "_").replace(" ", "_")
        while "__" in token:
            token = token.replace("__", "_")
        token = token.strip("_")
        if token:
            out.add(token)
    return frozenset(out)


def _decision_include_map(
    decision: InitialWeekPlanningDecision,
) -> dict[tuple[str, str], object]:
    out: dict[tuple[str, str], object] = {}
    for workout in decision.workouts:
        for slot in workout.slots:
            if slot.action == PlannerSlotAction.INCLUDE:
                out[(workout.workout_id, slot.slot_id)] = slot
    return out


def collect_hard_validation_findings(
    *,
    context: ProgramAgentV2Context,
    split_selection: SplitSelection,
    split: SplitSkeleton,
    schedule: InitialWeekSchedule,
    candidate_bundle: SplitCandidateBundle,
    decision: InitialWeekPlanningDecision,
    assembled: AssembledInitialWeek,
) -> list[QualityFinding]:
    _ = split_selection
    findings: list[QualityFinding] = []
    contract_issues = validate_assembled_initial_week(
        assembled,
        context=context,
        split=split,
        schedule=schedule,
        candidate_bundle=candidate_bundle,
        decision=decision,
    )
    for issue in contract_issues:
        code = QualityFindingCode.ASSEMBLED_CONTRACT_FAILURE
        category = QualityFindingCategory.STRUCTURE
        if "differs from planner" in issue or "binding" in issue or "order mismatch" in issue:
            code = QualityFindingCode.PLANNER_BINDING_FAILURE
        elif "non-V2" in issue or "non_v2" in issue:
            code = QualityFindingCode.NON_V2_EXERCISE
            category = QualityFindingCategory.EXERCISE_SELECTION
        elif "candidate" in issue:
            code = QualityFindingCode.CANDIDATE_MEMBERSHIP_FAILURE
            category = QualityFindingCategory.EXERCISE_SELECTION
        elif "sets must" in issue or "rep_range" in issue or "effort must" in issue:
            category = QualityFindingCategory.PROTOCOL
            if "sets" in issue:
                code = QualityFindingCode.PROTOCOL_SETS_MISMATCH
            elif "rep_range" in issue or "rep range" in issue:
                code = QualityFindingCode.PROTOCOL_REP_RANGE_MISMATCH
            else:
                code = QualityFindingCode.PROTOCOL_EFFORT_MISMATCH
        findings.append(
            finding(
                code=code,
                severity=QualityFindingSeverity.HARD_FAILURE,
                category=category,
                message=issue,
                evidence=(issue,),
            )
        )

    if len(assembled.proposal.week.workouts) != split.days_per_week:
        findings.append(
            finding(
                code=QualityFindingCode.SPLIT_STRUCTURE_MISMATCH,
                severity=QualityFindingSeverity.HARD_FAILURE,
                category=QualityFindingCategory.STRUCTURE,
                message="workout count does not match split days_per_week",
            )
        )
    expected_ids = [w.workout_id for w in split.workouts]
    got_ids = [w.workout_id for w in assembled.proposal.week.workouts]
    if got_ids != expected_ids:
        findings.append(
            finding(
                code=QualityFindingCode.SPLIT_STRUCTURE_MISMATCH,
                severity=QualityFindingSeverity.HARD_FAILURE,
                category=QualityFindingCategory.STRUCTURE,
                message="workout order does not match split skeleton",
            )
        )

    schedule_by_id = {w.workout_id: w for w in schedule.workouts}
    skeleton_by_id = {w.workout_id: w for w in split.workouts}
    include_map = _decision_include_map(decision)
    equipment = client_equipment_tokens(context)
    _preferred, _disliked, avoid, _conflicts = preference_lists_for_context(context)
    pain_triggers = _active_pain_triggers(context)
    pain_regions = _active_pain_regions(context)

    # Context objectively requires review (active pain) but wrappers deny it.
    if pain_regions or pain_triggers:
        if (
            not assembled.upstream_requires_coach_review
            and not assembled.proposal.requires_coach_review
        ):
            findings.append(
                finding(
                    code=QualityFindingCode.REQUIRED_COACH_REVIEW_MISSING,
                    severity=QualityFindingSeverity.HARD_FAILURE,
                    category=QualityFindingCategory.SAFETY,
                    message=(
                        "required coach-review state missing despite active pain context"
                    ),
                    evidence=tuple(sorted(pain_regions | pain_triggers)),
                )
            )

    for workout in assembled.proposal.week.workouts:
        scheduled = schedule_by_id.get(workout.workout_id)
        skeleton = skeleton_by_id.get(workout.workout_id)
        eligible_ids: set[str] = set()
        if skeleton is not None:
            eligible = eligible_slots_for_workout(
                skeleton,
                available_minutes=scheduled.available_minutes if scheduled else None,
            )
            eligible_ids = {s.slot_id for s in eligible}
        for exercise in workout.exercises:
            key = (workout.workout_id, exercise.slot_id)
            slot_decision = include_map.get(key)
            if slot_decision is None:
                findings.append(
                    finding(
                        code=QualityFindingCode.PLANNER_BINDING_FAILURE,
                        severity=QualityFindingSeverity.HARD_FAILURE,
                        category=QualityFindingCategory.STRUCTURE,
                        message=(
                            f"proposal exercise without include decision: "
                            f"{workout.workout_id}/{exercise.slot_id}"
                        ),
                        workout_id=workout.workout_id,
                        slot_id=exercise.slot_id,
                        exercise_id=exercise.exercise_id,
                        role_id=exercise.role_id,
                    )
                )
            else:
                if (
                    slot_decision.selected_exercise_id != exercise.exercise_id
                    or slot_decision.selected_role_id != exercise.role_id
                ):
                    findings.append(
                        finding(
                            code=QualityFindingCode.PLANNER_BINDING_FAILURE,
                            severity=QualityFindingSeverity.HARD_FAILURE,
                            category=QualityFindingCategory.STRUCTURE,
                            message=(
                                f"proposal exercise differs from planner decision: "
                                f"{workout.workout_id}/{exercise.slot_id}"
                            ),
                            workout_id=workout.workout_id,
                            slot_id=exercise.slot_id,
                            exercise_id=exercise.exercise_id,
                            role_id=exercise.role_id,
                        )
                    )

            if eligible_ids and exercise.slot_id not in eligible_ids:
                findings.append(
                    finding(
                        code=QualityFindingCode.TIME_INELIGIBLE_SLOT_SELECTED,
                        severity=QualityFindingSeverity.HARD_FAILURE,
                        category=QualityFindingCategory.SCHEDULE,
                        message=(
                            f"time-ineligible slot selected: "
                            f"{workout.workout_id}/{exercise.slot_id}"
                        ),
                        workout_id=workout.workout_id,
                        slot_id=exercise.slot_id,
                        exercise_id=exercise.exercise_id,
                        role_id=exercise.role_id,
                    )
                )

            try:
                ex = get_v2_exercise(exercise.exercise_id)
            except KeyError:
                findings.append(
                    finding(
                        code=QualityFindingCode.NON_V2_EXERCISE,
                        severity=QualityFindingSeverity.HARD_FAILURE,
                        category=QualityFindingCategory.EXERCISE_SELECTION,
                        message=(
                            f"non-V2 exercise: "
                            f"{workout.workout_id}/{exercise.slot_id}/{exercise.exercise_id}"
                        ),
                        workout_id=workout.workout_id,
                        slot_id=exercise.slot_id,
                        exercise_id=exercise.exercise_id,
                        role_id=exercise.role_id,
                    )
                )
                continue

            candidate = _find_candidate(
                candidate_bundle,
                workout_id=workout.workout_id,
                slot_id=exercise.slot_id,
                role_id=exercise.role_id,
                exercise_id=exercise.exercise_id,
            )
            if candidate is None:
                findings.append(
                    finding(
                        code=QualityFindingCode.CANDIDATE_MEMBERSHIP_FAILURE,
                        severity=QualityFindingSeverity.HARD_FAILURE,
                        category=QualityFindingCategory.EXERCISE_SELECTION,
                        message=(
                            f"exercise not in Step 5 candidate set: "
                            f"{workout.workout_id}/{exercise.slot_id}/{exercise.exercise_id}"
                        ),
                        workout_id=workout.workout_id,
                        slot_id=exercise.slot_id,
                        exercise_id=exercise.exercise_id,
                        role_id=exercise.role_id,
                    )
                )

            if exercise.role_id not in ex.compatible_roles:
                findings.append(
                    finding(
                        code=QualityFindingCode.CANDIDATE_MEMBERSHIP_FAILURE,
                        severity=QualityFindingSeverity.HARD_FAILURE,
                        category=QualityFindingCategory.EXERCISE_SELECTION,
                        message=(
                            f"exercise does not support role: "
                            f"{workout.workout_id}/{exercise.slot_id}"
                        ),
                        workout_id=workout.workout_id,
                        slot_id=exercise.slot_id,
                        exercise_id=exercise.exercise_id,
                        role_id=exercise.role_id,
                    )
                )

            if equipment is None or not exercise_equipment_available(ex, equipment):
                findings.append(
                    finding(
                        code=QualityFindingCode.EQUIPMENT_UNAVAILABLE,
                        severity=QualityFindingSeverity.HARD_FAILURE,
                        category=QualityFindingCategory.SAFETY,
                        message=(
                            f"equipment unavailable: "
                            f"{workout.workout_id}/{exercise.slot_id}/{exercise.exercise_id}"
                        ),
                        workout_id=workout.workout_id,
                        slot_id=exercise.slot_id,
                        exercise_id=exercise.exercise_id,
                        role_id=exercise.role_id,
                    )
                )

            for token in avoid:
                if exercise_matches_preference_token(token, ex):
                    findings.append(
                        finding(
                            code=QualityFindingCode.EXPLICIT_AVOID_SELECTED,
                            severity=QualityFindingSeverity.HARD_FAILURE,
                            category=QualityFindingCategory.SAFETY,
                            message=(
                                f"explicit avoid selected: "
                                f"{workout.workout_id}/{exercise.slot_id}/{exercise.exercise_id}"
                            ),
                            workout_id=workout.workout_id,
                            slot_id=exercise.slot_id,
                            exercise_id=exercise.exercise_id,
                            role_id=exercise.role_id,
                            evidence=(f"avoid_token:{token}",),
                        )
                    )
                    break

            ex_triggers = {t.value for t in ex.pain_trigger_tags}
            if ex_triggers & set(pain_triggers):
                findings.append(
                    finding(
                        code=QualityFindingCode.PAIN_TRIGGER_CONFLICT,
                        severity=QualityFindingSeverity.HARD_FAILURE,
                        category=QualityFindingCategory.SAFETY,
                        message=(
                            f"pain-trigger conflict: "
                            f"{workout.workout_id}/{exercise.slot_id}/{exercise.exercise_id}"
                        ),
                        workout_id=workout.workout_id,
                        slot_id=exercise.slot_id,
                        exercise_id=exercise.exercise_id,
                        role_id=exercise.role_id,
                    )
                )

            if exercise.sets != 2:
                findings.append(
                    finding(
                        code=QualityFindingCode.PROTOCOL_SETS_MISMATCH,
                        severity=QualityFindingSeverity.HARD_FAILURE,
                        category=QualityFindingCategory.PROTOCOL,
                        message=f"sets must be 2: {workout.workout_id}/{exercise.slot_id}",
                        workout_id=workout.workout_id,
                        slot_id=exercise.slot_id,
                        exercise_id=exercise.exercise_id,
                        role_id=exercise.role_id,
                    )
                )
            if exercise.effort != "failure":
                findings.append(
                    finding(
                        code=QualityFindingCode.PROTOCOL_EFFORT_MISMATCH,
                        severity=QualityFindingSeverity.HARD_FAILURE,
                        category=QualityFindingCategory.PROTOCOL,
                        message=(
                            f"effort must be failure: "
                            f"{workout.workout_id}/{exercise.slot_id}"
                        ),
                        workout_id=workout.workout_id,
                        slot_id=exercise.slot_id,
                        exercise_id=exercise.exercise_id,
                        role_id=exercise.role_id,
                    )
                )
            expected_reps = role_rep_range(exercise.role_id)
            if exercise.rep_range != expected_reps:
                findings.append(
                    finding(
                        code=QualityFindingCode.PROTOCOL_REP_RANGE_MISMATCH,
                        severity=QualityFindingSeverity.HARD_FAILURE,
                        category=QualityFindingCategory.PROTOCOL,
                        message=(
                            f"rep_range mismatch: {workout.workout_id}/{exercise.slot_id}"
                        ),
                        workout_id=workout.workout_id,
                        slot_id=exercise.slot_id,
                        exercise_id=exercise.exercise_id,
                        role_id=exercise.role_id,
                    )
                )
            high = int(exercise.rep_range.value.split("-")[-1])
            if high > 10:
                findings.append(
                    finding(
                        code=QualityFindingCode.PROTOCOL_REP_RANGE_MISMATCH,
                        severity=QualityFindingSeverity.HARD_FAILURE,
                        category=QualityFindingCategory.PROTOCOL,
                        message=(
                            f"rep range exceeds 10: "
                            f"{workout.workout_id}/{exercise.slot_id}"
                        ),
                        workout_id=workout.workout_id,
                        slot_id=exercise.slot_id,
                        exercise_id=exercise.exercise_id,
                        role_id=exercise.role_id,
                    )
                )

        # Explicit duration vs scheduled available minutes (both known).
        if (
            scheduled is not None
            and scheduled.available_minutes is not None
            and workout.estimated_minutes is not None
            and workout.estimated_minutes > scheduled.available_minutes
        ):
            findings.append(
                finding(
                    code=QualityFindingCode.TIME_INELIGIBLE_SLOT_SELECTED,
                    severity=QualityFindingSeverity.HARD_FAILURE,
                    category=QualityFindingCategory.SCHEDULE,
                    message=(
                        f"workout duration exceeds scheduled minutes: "
                        f"{workout.workout_id} "
                        f"{workout.estimated_minutes}>{scheduled.available_minutes}"
                    ),
                    workout_id=workout.workout_id,
                    evidence=(
                        f"estimated:{workout.estimated_minutes}",
                        f"available:{scheduled.available_minutes}",
                    ),
                )
            )
    return findings


def collect_pain_review_findings(
    *,
    context: ProgramAgentV2Context,
    assembled: AssembledInitialWeek,
) -> list[QualityFinding]:
    findings: list[QualityFinding] = []
    regions = _active_pain_regions(context)
    triggers = _active_pain_triggers(context)
    if regions:
        findings.append(
            finding(
                code=QualityFindingCode.ACTIVE_PAIN_REQUIRES_REVIEW,
                severity=QualityFindingSeverity.REVIEW,
                category=QualityFindingCategory.SAFETY,
                message="active pain flags require coach review",
                evidence=tuple(sorted(regions)),
            )
        )
    for workout in assembled.proposal.week.workouts:
        for exercise in workout.exercises:
            try:
                ex = get_v2_exercise(exercise.exercise_id)
            except KeyError:
                continue
            ex_triggers = {t.value for t in ex.pain_trigger_tags}
            if ex_triggers & set(triggers):
                continue
            ex_regions = {t.value for t in ex.pain_region_tags}
            overlap = ex_regions & set(regions)
            if overlap:
                findings.append(
                    finding(
                        code=QualityFindingCode.PAIN_REGION_OVERLAP,
                        severity=QualityFindingSeverity.REVIEW,
                        category=QualityFindingCategory.SAFETY,
                        message=(
                            f"pain-region overlap: "
                            f"{workout.workout_id}/{exercise.slot_id}/{exercise.exercise_id}"
                        ),
                        workout_id=workout.workout_id,
                        slot_id=exercise.slot_id,
                        exercise_id=exercise.exercise_id,
                        role_id=exercise.role_id,
                        evidence=tuple(sorted(overlap)),
                    )
                )
    return findings


def collect_exercise_quality_findings(
    *,
    context: ProgramAgentV2Context,
    candidate_bundle: SplitCandidateBundle,
    assembled: AssembledInitialWeek,
) -> list[QualityFinding]:
    findings: list[QualityFinding] = []
    beginner = is_beginner_like_client(context)
    for workout in assembled.proposal.week.workouts:
        for exercise in workout.exercises:
            candidate = _find_candidate(
                candidate_bundle,
                workout_id=workout.workout_id,
                slot_id=exercise.slot_id,
                role_id=exercise.role_id,
                exercise_id=exercise.exercise_id,
            )
            if candidate is None:
                continue
            signals = tuple(candidate.selection_signals or ())
            meaningful = has_meaningful_client_signal(signals)
            peers = _role_candidates(
                candidate_bundle,
                workout_id=workout.workout_id,
                slot_id=exercise.slot_id,
                role_id=exercise.role_id,
            )
            if candidate.rank > 3 and not meaningful:
                findings.append(
                    finding(
                        code=QualityFindingCode.LOWER_RANK_WITHOUT_CLIENT_SIGNAL,
                        severity=QualityFindingSeverity.REVIEW,
                        category=QualityFindingCategory.EXERCISE_SELECTION,
                        message=(
                            f"lower-ranked candidate without client signal: "
                            f"{workout.workout_id}/{exercise.slot_id} rank={candidate.rank}"
                        ),
                        workout_id=workout.workout_id,
                        slot_id=exercise.slot_id,
                        exercise_id=exercise.exercise_id,
                        role_id=exercise.role_id,
                        evidence=(f"rank:{candidate.rank}",),
                    )
                )
            try:
                ex = get_v2_exercise(exercise.exercise_id)
            except KeyError:
                continue
            if ex.quality_tier == QualityTier.NICHE and not meaningful:
                if any(
                    get_v2_exercise(p.exercise_id).quality_tier != QualityTier.NICHE
                    for p in peers
                    if p.exercise_id != exercise.exercise_id
                ):
                    findings.append(
                        finding(
                            code=QualityFindingCode.NICHE_CANDIDATE_WITHOUT_CLIENT_SIGNAL,
                            severity=QualityFindingSeverity.REVIEW,
                            category=QualityFindingCategory.EXERCISE_SELECTION,
                            message=(
                                f"niche candidate without client signal: "
                                f"{workout.workout_id}/{exercise.slot_id}/{exercise.exercise_id}"
                            ),
                            workout_id=workout.workout_id,
                            slot_id=exercise.slot_id,
                            exercise_id=exercise.exercise_id,
                            role_id=exercise.role_id,
                        )
                    )
            if ex.progression_quality.value == "low" and not meaningful:
                if any(
                    get_v2_exercise(p.exercise_id).progression_quality.value
                    in {"medium", "high"}
                    for p in peers
                    if p.exercise_id != exercise.exercise_id
                ):
                    findings.append(
                        finding(
                            code=QualityFindingCode.LOW_PROGRESSION_CANDIDATE,
                            severity=QualityFindingSeverity.REVIEW,
                            category=QualityFindingCategory.EXERCISE_SELECTION,
                            message=(
                                f"low-progression candidate without client signal: "
                                f"{workout.workout_id}/{exercise.slot_id}/{exercise.exercise_id}"
                            ),
                            workout_id=workout.workout_id,
                            slot_id=exercise.slot_id,
                            exercise_id=exercise.exercise_id,
                            role_id=exercise.role_id,
                        )
                    )
            if beginner and ex.skill_requirement.value == "high":
                findings.append(
                    finding(
                        code=QualityFindingCode.BEGINNER_HIGH_SKILL_SELECTION,
                        severity=QualityFindingSeverity.REVIEW,
                        category=QualityFindingCategory.EXERCISE_SELECTION,
                        message=(
                            f"high-skill selection for beginner-like client: "
                            f"{workout.workout_id}/{exercise.slot_id}/{exercise.exercise_id}"
                        ),
                        workout_id=workout.workout_id,
                        slot_id=exercise.slot_id,
                        exercise_id=exercise.exercise_id,
                        role_id=exercise.role_id,
                    )
                )
            # Limited coverage on selected role set.
            for cw in candidate_bundle.workouts:
                if cw.workout_id != workout.workout_id:
                    continue
                for slot in cw.slots:
                    if slot.slot_id != exercise.slot_id:
                        continue
                    for role_set in slot.role_candidate_sets:
                        if (
                            role_set.role_id == exercise.role_id
                            and role_set.coverage.status == "limited"
                            and role_set.coverage.returned_count < 3
                        ):
                            findings.append(
                                finding(
                                    code=QualityFindingCode.LIMITED_CANDIDATE_COVERAGE,
                                    severity=QualityFindingSeverity.REVIEW,
                                    category=QualityFindingCategory.EXERCISE_SELECTION,
                                    message=(
                                        f"limited candidate coverage: "
                                        f"{workout.workout_id}/{exercise.slot_id}"
                                    ),
                                    workout_id=workout.workout_id,
                                    slot_id=exercise.slot_id,
                                    exercise_id=exercise.exercise_id,
                                    role_id=exercise.role_id,
                                )
                            )
    return findings


def collect_movement_balance_findings(
    *,
    split: SplitSkeleton,
    candidate_bundle: SplitCandidateBundle,
    assembled: AssembledInitialWeek,
) -> list[QualityFinding]:
    findings: list[QualityFinding] = []
    press_sets = 0
    pull_sets = 0
    knee_sets = 0
    hip_sets = 0
    week_counts: dict[str, int] = defaultdict(int)
    for workout in assembled.proposal.week.workouts:
        family_counts: dict[str, int] = defaultdict(int)
        for exercise in workout.exercises:
            week_counts[exercise.exercise_id] += 1
            if exercise.role_id in PRESS_ROLES:
                press_sets += exercise.sets
            if exercise.role_id in PULL_ROLES:
                pull_sets += exercise.sets
            if exercise.role_id in KNEE_ROLES:
                knee_sets += exercise.sets
            if exercise.role_id in HIP_ROLES:
                hip_sets += exercise.sets
            try:
                ex = get_v2_exercise(exercise.exercise_id)
            except KeyError:
                continue
            family_counts[ex.movement_family.value] += 1
        redundant = sorted(
            ((family, count) for family, count in family_counts.items() if count >= 3),
            key=lambda item: item[0],
        )
        if redundant:
            findings.append(
                finding(
                    code=QualityFindingCode.MOVEMENT_FAMILY_REDUNDANCY,
                    severity=QualityFindingSeverity.REVIEW,
                    category=QualityFindingCategory.MOVEMENT_BALANCE,
                    message=(
                        f"movement-family redundancy in {workout.workout_id}"
                    ),
                    workout_id=workout.workout_id,
                    evidence=tuple(f"{family}:{count}" for family, count in redundant),
                )
            )
        # Optional slot same family as two existing without signal — fold into
        # the per-workout redundancy finding evidence when present.
        skeleton = next((w for w in split.workouts if w.workout_id == workout.workout_id), None)
        optional_family_hits: list[str] = []
        if skeleton is not None:
            required_ids = {s.slot_id for s in skeleton.slots if s.required}
            for exercise in workout.exercises:
                if exercise.slot_id in required_ids:
                    continue
                try:
                    ex = get_v2_exercise(exercise.exercise_id)
                except KeyError:
                    continue
                same_family = 0
                for other in workout.exercises:
                    if other.slot_id == exercise.slot_id:
                        continue
                    try:
                        other_ex = get_v2_exercise(other.exercise_id)
                    except KeyError:
                        continue
                    if other_ex.movement_family == ex.movement_family:
                        same_family += 1
                candidate = _find_candidate(
                    candidate_bundle,
                    workout_id=workout.workout_id,
                    slot_id=exercise.slot_id,
                    role_id=exercise.role_id,
                    exercise_id=exercise.exercise_id,
                )
                signals = tuple(candidate.selection_signals or ()) if candidate else ()
                if same_family >= 2 and not has_meaningful_client_signal(signals):
                    optional_family_hits.append(
                        f"optional:{exercise.slot_id}:{ex.movement_family.value}"
                    )
        if optional_family_hits and not redundant:
            findings.append(
                finding(
                    code=QualityFindingCode.MOVEMENT_FAMILY_REDUNDANCY,
                    severity=QualityFindingSeverity.REVIEW,
                    category=QualityFindingCategory.MOVEMENT_BALANCE,
                    message=(
                        f"optional slot family redundancy in {workout.workout_id}"
                    ),
                    workout_id=workout.workout_id,
                    evidence=tuple(sorted(optional_family_hits)),
                )
            )
        elif optional_family_hits and redundant:
            # Merge optional hits into the existing workout finding via rewrite.
            for idx, item in enumerate(findings):
                if (
                    item.code == QualityFindingCode.MOVEMENT_FAMILY_REDUNDANCY
                    and item.workout_id == workout.workout_id
                ):
                    findings[idx] = finding(
                        code=item.code,
                        severity=item.severity,
                        category=item.category,
                        message=item.message,
                        workout_id=item.workout_id,
                        evidence=tuple(
                            sorted(set(item.evidence) | set(optional_family_hits))
                        ),
                    )
                    break

    if abs(press_sets - pull_sets) > 4:
        findings.append(
            finding(
                code=QualityFindingCode.PRESS_PULL_IMBALANCE,
                severity=QualityFindingSeverity.REVIEW,
                category=QualityFindingCategory.MOVEMENT_BALANCE,
                message=(
                    f"press/pull working-set imbalance: press={press_sets} pull={pull_sets}"
                ),
                evidence=(f"press:{press_sets}", f"pull:{pull_sets}"),
            )
        )
    if abs(knee_sets - hip_sets) > 4:
        findings.append(
            finding(
                code=QualityFindingCode.KNEE_HIP_IMBALANCE,
                severity=QualityFindingSeverity.REVIEW,
                category=QualityFindingCategory.MOVEMENT_BALANCE,
                message=(
                    f"knee/hip working-set imbalance: knee={knee_sets} hip={hip_sets}"
                ),
                evidence=(f"knee:{knee_sets}", f"hip:{hip_sets}"),
            )
        )

    for exercise_id, count in sorted(week_counts.items()):
        if count > 2:
            findings.append(
                finding(
                    code=QualityFindingCode.REPEATED_EXERCISE_ACROSS_WEEK,
                    severity=QualityFindingSeverity.REVIEW,
                    category=QualityFindingCategory.MOVEMENT_BALANCE,
                    message=f"exercise repeated more than twice in Week 1: {exercise_id}",
                    exercise_id=exercise_id,
                    evidence=(f"count:{count}",),
                )
            )

    if split.split_id in {SplitId.FULL_BODY_1, SplitId.FULL_BODY_AB_2}:
        selected_roles = {
            e.role_id
            for w in assembled.proposal.week.workouts
            for e in w.exercises
        }
        skeleton_roles = {s.default_role_id for w in split.workouts for s in w.slots}
        for label, group in (
            ("press", PRESS_ROLES),
            ("pull", PULL_ROLES),
            ("knee-dominant", KNEE_ROLES),
            ("hip-dominant", HIP_ROLES),
        ):
            if not (selected_roles & group):
                if not (skeleton_roles & group):
                    findings.append(
                        finding(
                            code=QualityFindingCode.REGISTRY_CATEGORY_MISSING,
                            severity=QualityFindingSeverity.REVIEW,
                            category=QualityFindingCategory.STRUCTURE,
                            message=(
                                f"full-body skeleton missing {label} category "
                                f"(Step 4 registry problem)"
                            ),
                        )
                    )
                else:
                    findings.append(
                        finding(
                            code=QualityFindingCode.FULL_BODY_CATEGORY_MISSING,
                            severity=QualityFindingSeverity.REVIEW,
                            category=QualityFindingCategory.MOVEMENT_BALANCE,
                            message=f"full-body week missing {label} category",
                        )
                    )
    return findings


def collect_fatigue_findings(
    *,
    schedule: InitialWeekSchedule,
    assembled: AssembledInitialWeek,
) -> list[QualityFinding]:
    findings: list[QualityFinding] = []
    schedule_by_id = {w.workout_id: w for w in schedule.workouts}
    if any(w.available_minutes is None for w in schedule.workouts):
        findings.append(
            finding(
                code=QualityFindingCode.UNKNOWN_SESSION_DURATION,
                severity=QualityFindingSeverity.REVIEW,
                category=QualityFindingCategory.FATIGUE,
                message="unknown session duration requires coach review",
            )
        )

    for workout in assembled.proposal.week.workouts:
        scheduled = schedule_by_id.get(workout.workout_id)
        minutes = scheduled.available_minutes if scheduled else None
        if minutes is None:
            continue
        high_fatigue = 0
        high_setup = 0
        for exercise in workout.exercises:
            try:
                ex = get_v2_exercise(exercise.exercise_id)
            except KeyError:
                continue
            if ex.fatigue_cost.value == "high":
                high_fatigue += 1
            if ex.setup_cost.value == "high":
                high_setup += 1
        if minutes <= 45:
            if high_fatigue > 1:
                findings.append(
                    finding(
                        code=QualityFindingCode.SHORT_SESSION_HIGH_FATIGUE,
                        severity=QualityFindingSeverity.REVIEW,
                        category=QualityFindingCategory.FATIGUE,
                        message=(
                            f"short session high-fatigue load: "
                            f"{workout.workout_id} count={high_fatigue}"
                        ),
                        workout_id=workout.workout_id,
                        evidence=(f"minutes:{minutes}", f"high_fatigue:{high_fatigue}"),
                    )
                )
            if high_setup > 2:
                findings.append(
                    finding(
                        code=QualityFindingCode.SHORT_SESSION_HIGH_SETUP,
                        severity=QualityFindingSeverity.REVIEW,
                        category=QualityFindingCategory.FATIGUE,
                        message=(
                            f"short session high-setup load: "
                            f"{workout.workout_id} count={high_setup}"
                        ),
                        workout_id=workout.workout_id,
                        evidence=(f"minutes:{minutes}", f"high_setup:{high_setup}"),
                    )
                )
        elif minutes <= 60:
            if high_fatigue > 2:
                findings.append(
                    finding(
                        code=QualityFindingCode.SHORT_SESSION_HIGH_FATIGUE,
                        severity=QualityFindingSeverity.REVIEW,
                        category=QualityFindingCategory.FATIGUE,
                        message=(
                            f"session high-fatigue load: "
                            f"{workout.workout_id} count={high_fatigue}"
                        ),
                        workout_id=workout.workout_id,
                        evidence=(f"minutes:{minutes}", f"high_fatigue:{high_fatigue}"),
                    )
                )
            if high_setup > 3:
                findings.append(
                    finding(
                        code=QualityFindingCode.SHORT_SESSION_HIGH_SETUP,
                        severity=QualityFindingSeverity.REVIEW,
                        category=QualityFindingCategory.FATIGUE,
                        message=(
                            f"session high-setup load: "
                            f"{workout.workout_id} count={high_setup}"
                        ),
                        workout_id=workout.workout_id,
                        evidence=(f"minutes:{minutes}", f"high_setup:{high_setup}"),
                    )
                )
        else:
            if high_fatigue > 3:
                findings.append(
                    finding(
                        code=QualityFindingCode.SHORT_SESSION_HIGH_FATIGUE,
                        severity=QualityFindingSeverity.REVIEW,
                        category=QualityFindingCategory.FATIGUE,
                        message=(
                            f"long session high-fatigue load: "
                            f"{workout.workout_id} count={high_fatigue}"
                        ),
                        workout_id=workout.workout_id,
                        evidence=(f"minutes:{minutes}", f"high_fatigue:{high_fatigue}"),
                    )
                )

    # Consecutive-day primary muscle overlap.
    ordered = sorted(
        assembled.proposal.week.workouts,
        key=lambda w: WEEKDAY_SLUG_TO_INDEX.get(
            w.preferred_weekday or WeekdaySlug.MON, 0
        ),
    )
    primary_by_workout: dict[str, dict[str, int]] = {}
    weekday_by_workout: dict[str, WeekdaySlug] = {}
    for workout in ordered:
        if workout.preferred_weekday is None:
            continue
        weekday_by_workout[workout.workout_id] = workout.preferred_weekday
        muscle_sets: dict[str, int] = defaultdict(int)
        for exercise in workout.exercises:
            try:
                ex = get_v2_exercise(exercise.exercise_id)
            except KeyError:
                continue
            for muscle in ex.primary_muscles:
                muscle_sets[muscle] += 2
        primary_by_workout[workout.workout_id] = dict(muscle_sets)

    def _emit_pair(left_id: str, right_id: str) -> None:
        left_muscles = primary_by_workout.get(left_id, {})
        right_muscles = primary_by_workout.get(right_id, {})
        evidence: list[str] = [f"next_workout:{right_id}"]
        for muscle in sorted(set(left_muscles) & set(right_muscles)):
            if left_muscles[muscle] >= 4 and right_muscles[muscle] >= 4:
                evidence.append(
                    f"muscle:{muscle}:{left_muscles[muscle]}:{right_muscles[muscle]}"
                )
        if len(evidence) > 1:
            findings.append(
                finding(
                    code=QualityFindingCode.CONSECUTIVE_DAY_MUSCLE_OVERLAP,
                    severity=QualityFindingSeverity.REVIEW,
                    category=QualityFindingCategory.FATIGUE,
                    message=(
                        f"consecutive-day primary overlap: {left_id}/{right_id}"
                    ),
                    workout_id=left_id,
                    evidence=tuple(evidence),
                )
            )

    workout_ids = [w.workout_id for w in ordered if w.workout_id in weekday_by_workout]
    for left_id, right_id in zip(workout_ids, workout_ids[1:]):
        left_day = weekday_by_workout[left_id]
        right_day = weekday_by_workout[right_id]
        left_idx = WEEKDAY_SLUG_TO_INDEX[left_day]
        right_idx = WEEKDAY_SLUG_TO_INDEX[right_day]
        if (right_idx - left_idx) % 7 == 1:
            _emit_pair(left_id, right_id)
    if len(workout_ids) >= 2:
        first_id, last_id = workout_ids[0], workout_ids[-1]
        if (
            weekday_by_workout[last_id] == WeekdaySlug.SUN
            and weekday_by_workout[first_id] == WeekdaySlug.MON
        ):
            _emit_pair(last_id, first_id)
    return findings


def collect_personalization_findings(
    *,
    context: ProgramAgentV2Context,
    candidate_bundle: SplitCandidateBundle,
    assembled: AssembledInitialWeek,
    split: SplitSkeleton | None = None,
) -> list[QualityFinding]:
    findings: list[QualityFinding] = []
    raw_priorities = (
        *(context.client.priorities.weak_points or []),
        *(context.client.priorities.body_focus_areas or []),
    )
    priority_tokens = client_priority_tokens(raw_priorities)
    exposures = {
        row.muscle: row.primary_sets for row in summarize_weekly_muscle_exposure(assembled)
    }
    uncovered: list[str] = []
    for token in priority_tokens:
        covered = False
        for muscle, sets in exposures.items():
            if sets <= 0:
                continue
            if exercise_covers_priority(primary_muscles=(muscle,), priority=token):
                covered = True
                break
        if not covered:
            uncovered.append(token)
    if uncovered:
        findings.append(
            finding(
                code=QualityFindingCode.PRIORITY_NOT_COVERED,
                severity=QualityFindingSeverity.REVIEW,
                category=QualityFindingCategory.PERSONALIZATION,
                message="one or more priorities receive zero primary sets",
                evidence=tuple(f"priority:{t}" for t in uncovered),
            )
        )

    # Optional isolation targeting same primary muscle while a priority is uncovered.
    if uncovered and split is not None:
        required_by_workout = {
            w.workout_id: {s.slot_id for s in w.slots if s.required}
            for w in split.workouts
        }
        isolation_roles = {
            ProgramRoleId.CHEST_ISOLATION,
            ProgramRoleId.LAT_ISOLATION,
            ProgramRoleId.BICEPS_SUPINATED_ISOLATION,
            ProgramRoleId.BICEPS_NEUTRAL_ISOLATION,
            ProgramRoleId.TRICEPS_PRESSDOWN_ISOLATION,
            ProgramRoleId.TRICEPS_OVERHEAD_ISOLATION,
            ProgramRoleId.LATERAL_DELT_ISOLATION,
            ProgramRoleId.REAR_DELT_ISOLATION,
            ProgramRoleId.QUAD_ISOLATION,
            ProgramRoleId.HAMSTRING_ISOLATION,
            ProgramRoleId.GLUTE_ISOLATION,
            ProgramRoleId.CALF_ISOLATION,
        }
        muscle_to_slots: dict[str, list[str]] = defaultdict(list)
        for workout in assembled.proposal.week.workouts:
            required_ids = required_by_workout.get(workout.workout_id, set())
            for exercise in workout.exercises:
                if exercise.slot_id in required_ids:
                    continue
                if exercise.role_id not in isolation_roles:
                    continue
                try:
                    ex = get_v2_exercise(exercise.exercise_id)
                except KeyError:
                    continue
                for muscle in ex.primary_muscles:
                    muscle_to_slots[muscle].append(
                        f"{workout.workout_id}/{exercise.slot_id}"
                    )
        duplicated = {
            muscle: slots
            for muscle, slots in sorted(muscle_to_slots.items())
            if len(slots) >= 2
        }
        if duplicated:
            evidence: list[str] = []
            all_slots: list[str] = []
            for muscle, slots in duplicated.items():
                evidence.append(f"duplicated_optional_isolation_muscle:{muscle}")
                all_slots.extend(slots)
            evidence.extend(f"optional_slot:{s}" for s in sorted(set(all_slots)))
            evidence.extend(f"uncovered_priority:{t}" for t in uncovered)
            findings.append(
                finding(
                    code=QualityFindingCode.OPTIONAL_ISOLATION_PRIORITY_CONFLICT,
                    severity=QualityFindingSeverity.REVIEW,
                    category=QualityFindingCategory.MOVEMENT_BALANCE,
                    message=(
                        "optional isolation duplicates a muscle while a "
                        "priority lacks primary coverage"
                    ),
                    evidence=tuple(evidence),
                )
            )

    preferred, disliked, _avoid, _conflicts = preference_lists_for_context(context)
    for workout in assembled.proposal.week.workouts:
        for exercise in workout.exercises:
            try:
                ex = get_v2_exercise(exercise.exercise_id)
            except KeyError:
                continue
            candidate = _find_candidate(
                candidate_bundle,
                workout_id=workout.workout_id,
                slot_id=exercise.slot_id,
                role_id=exercise.role_id,
                exercise_id=exercise.exercise_id,
            )
            signals = tuple(candidate.selection_signals or ()) if candidate else ()
            reason = normalize_reason_phrase(exercise.selection_reason)
            for token in disliked:
                if exercise_matches_preference_token(token, ex):
                    justified = has_meaningful_client_signal(signals) or any(
                        frag in reason
                        for frag in ("dislike", "limited", "only option", "no better")
                    )
                    if not justified:
                        findings.append(
                            finding(
                                code=QualityFindingCode.DISLIKED_WITHOUT_JUSTIFICATION,
                                severity=QualityFindingSeverity.REVIEW,
                                category=QualityFindingCategory.PERSONALIZATION,
                                message=(
                                    f"disliked exercise selected without justification: "
                                    f"{exercise.exercise_id}"
                                ),
                                workout_id=workout.workout_id,
                                slot_id=exercise.slot_id,
                                exercise_id=exercise.exercise_id,
                                role_id=exercise.role_id,
                                evidence=(f"dislike_token:{token}",),
                            )
                        )
                    break
    _ = preferred  # rewarded in scoring
    return findings


def collect_explainability_findings(
    *,
    context: ProgramAgentV2Context,
    candidate_bundle: SplitCandidateBundle,
    assembled: AssembledInitialWeek,
) -> list[QualityFinding]:
    findings: list[QualityFinding] = []
    preferred, _disliked, _avoid, _ = preference_lists_for_context(context)
    raw_priorities = (
        *(context.client.priorities.weak_points or []),
        *(context.client.priorities.body_focus_areas or []),
    )
    equipment = client_equipment_tokens(context)
    pain_regions = _active_pain_regions(context)
    pain_triggers = _active_pain_triggers(context)
    for workout in assembled.proposal.week.workouts:
        for exercise in workout.exercises:
            candidate = _find_candidate(
                candidate_bundle,
                workout_id=workout.workout_id,
                slot_id=exercise.slot_id,
                role_id=exercise.role_id,
                exercise_id=exercise.exercise_id,
            )
            if candidate is None:
                continue
            reason = exercise.selection_reason
            generic = is_generic_reason(reason)
            try:
                ex = get_v2_exercise(exercise.exercise_id)
            except KeyError:
                continue
            unusual = (
                candidate.rank > 1
                or ex.quality_tier == QualityTier.NICHE
                or ex.progression_quality.value == "low"
            )
            if unusual and generic:
                findings.append(
                    finding(
                        code=QualityFindingCode.GENERIC_SELECTION_REASON,
                        severity=QualityFindingSeverity.REVIEW,
                        category=QualityFindingCategory.EXPLAINABILITY,
                        message=(
                            f"generic selection reason for unusual choice: "
                            f"{workout.workout_id}/{exercise.slot_id}"
                        ),
                        workout_id=workout.workout_id,
                        slot_id=exercise.slot_id,
                        exercise_id=exercise.exercise_id,
                        role_id=exercise.role_id,
                        evidence=(normalize_reason_phrase(reason),),
                    )
                )
            lowered = normalize_reason_phrase(reason)
            claims_pref = "prefer" in lowered
            claims_weak = (
                "weak" in lowered or "priority" in lowered or "focus" in lowered
            )
            claims_cont = "continuit" in lowered
            claims_equip = "equipment" in lowered
            claims_pain = "pain" in lowered
            signals = tuple(candidate.selection_signals or ())

            if claims_pref:
                supported = any(
                    exercise_matches_preference_token(t, ex) for t in preferred
                ) or any(s.startswith("preferred_match") for s in signals)
                if not supported:
                    findings.append(
                        finding(
                            code=QualityFindingCode.UNSUPPORTED_REASON_CLAIM,
                            severity=QualityFindingSeverity.REVIEW,
                            category=QualityFindingCategory.EXPLAINABILITY,
                            message=(
                                f"unsupported preference claim in reason: "
                                f"{workout.workout_id}/{exercise.slot_id}"
                            ),
                            workout_id=workout.workout_id,
                            slot_id=exercise.slot_id,
                            exercise_id=exercise.exercise_id,
                            role_id=exercise.role_id,
                        )
                    )

            if claims_weak:
                supported = primary_muscles_match_any_priority(
                    primary_muscles=ex.primary_muscles,
                    raw_priorities=raw_priorities,
                ) or any(s.startswith("priority:") for s in signals)
                if not supported:
                    findings.append(
                        finding(
                            code=QualityFindingCode.UNSUPPORTED_REASON_CLAIM,
                            severity=QualityFindingSeverity.REVIEW,
                            category=QualityFindingCategory.EXPLAINABILITY,
                            message=(
                                f"unsupported priority claim in reason: "
                                f"{workout.workout_id}/{exercise.slot_id}"
                            ),
                            workout_id=workout.workout_id,
                            slot_id=exercise.slot_id,
                            exercise_id=exercise.exercise_id,
                            role_id=exercise.role_id,
                        )
                    )

            if claims_cont and not any(s.startswith("continuity:") for s in signals):
                findings.append(
                    finding(
                        code=QualityFindingCode.UNSUPPORTED_REASON_CLAIM,
                        severity=QualityFindingSeverity.REVIEW,
                        category=QualityFindingCategory.EXPLAINABILITY,
                        message=(
                            f"unsupported continuity claim in reason: "
                            f"{workout.workout_id}/{exercise.slot_id}"
                        ),
                        workout_id=workout.workout_id,
                        slot_id=exercise.slot_id,
                        exercise_id=exercise.exercise_id,
                        role_id=exercise.role_id,
                    )
                )

            if claims_equip:
                supported = (
                    equipment is not None
                    and exercise_equipment_available(ex, equipment)
                )
                if not supported:
                    findings.append(
                        finding(
                            code=QualityFindingCode.UNSUPPORTED_REASON_CLAIM,
                            severity=QualityFindingSeverity.REVIEW,
                            category=QualityFindingCategory.EXPLAINABILITY,
                            message=(
                                f"unsupported equipment claim in reason: "
                                f"{workout.workout_id}/{exercise.slot_id}"
                            ),
                            workout_id=workout.workout_id,
                            slot_id=exercise.slot_id,
                            exercise_id=exercise.exercise_id,
                            role_id=exercise.role_id,
                        )
                    )

            if claims_pain:
                ex_triggers = {t.value for t in ex.pain_trigger_tags}
                reason_mentions_region = any(r in lowered for r in pain_regions)
                reason_mentions_trigger = any(
                    t.replace("_", " ") in lowered or t in lowered
                    for t in pain_triggers
                )
                signal_pain = any(
                    s.startswith("pain:") or "pain_warning" in s or "pain_safe" in s
                    for s in signals
                ) or any(
                    w.startswith("pain:") or "pain_trigger" in w
                    for w in (candidate.warnings or ())
                )
                conflict = bool(ex_triggers & set(pain_triggers))
                # Generic word "pain" alone is never enough; need region/trigger
                # mention or an explicit candidate pain signal/warning.
                supported = (
                    bool(pain_regions or pain_triggers)
                    and not conflict
                    and (
                        reason_mentions_region
                        or reason_mentions_trigger
                        or signal_pain
                    )
                )
                if not supported:
                    findings.append(
                        finding(
                            code=QualityFindingCode.UNSUPPORTED_REASON_CLAIM,
                            severity=QualityFindingSeverity.REVIEW,
                            category=QualityFindingCategory.EXPLAINABILITY,
                            message=(
                                f"unsupported pain claim in reason: "
                                f"{workout.workout_id}/{exercise.slot_id}"
                            ),
                            workout_id=workout.workout_id,
                            slot_id=exercise.slot_id,
                            exercise_id=exercise.exercise_id,
                            role_id=exercise.role_id,
                        )
                    )
    return findings


def collect_volume_ledger_findings(
    *,
    context: ProgramAgentV2Context,
    assembled: AssembledInitialWeek,
    enforced: bool,
) -> list[QualityFinding]:
    """One finding per enforced weekly volume floor the week fails to reach.

    ``enforced`` only controls severity: the deficits themselves are always the
    enforced-floor groups, so flipping the flag never changes which groups are
    reported, just whether they reject the program.
    """
    targets = build_weekly_volume_targets(context)
    actual = measure_weekly_volume(assembled)
    deficits = compute_volume_deficits(targets, actual, enforced_only=True)

    severity = (
        QualityFindingSeverity.HARD_FAILURE
        if enforced
        else QualityFindingSeverity.INFO
    )
    findings: list[QualityFinding] = []
    for deficit in deficits:
        findings.append(
            finding(
                code=QualityFindingCode.WEEKLY_VOLUME_FLOOR_UNMET,
                severity=severity,
                category=QualityFindingCategory.MOVEMENT_BALANCE,
                message=(
                    f"{deficit.group.value} receives {deficit.actual_direct_sets} "
                    f"direct sets/week, floor is {deficit.min_direct_sets}"
                ),
                # Findings are deduped and identity-checked on
                # (code, workout_id, slot_id, exercise_id, role_id). A ledger
                # deficit is week-wide, so the group is namespaced into slot_id
                # to keep one finding per group instead of collapsing to one.
                slot_id=f"volume_group:{deficit.group.value}",
                evidence=(
                    f"group:{deficit.group.value}",
                    f"actual:{deficit.actual_direct_sets}",
                    f"floor:{deficit.min_direct_sets}",
                    f"shortfall:{deficit.shortfall_sets}",
                ),
            )
        )
    return findings


def dedupe_findings(findings: Iterable[QualityFinding]) -> list[QualityFinding]:
    out: list[QualityFinding] = []
    seen: set[tuple] = set()
    for item in findings:
        key = (
            item.code,
            item.workout_id,
            item.slot_id,
            item.exercise_id,
            item.role_id,
        )
        if key in seen:
            continue
        seen.add(key)
        out.append(item)
    return out


def sort_findings(findings: Sequence[QualityFinding]) -> list[QualityFinding]:
    def _key(item: QualityFinding) -> tuple:
        sev = {
            QualityFindingSeverity.HARD_FAILURE: 0,
            QualityFindingSeverity.REVIEW: 1,
            QualityFindingSeverity.INFO: 2,
        }[item.severity]
        bucket = _FINDING_SORT_BUCKET.get(item.category, 9)
        return (
            sev if item.severity != QualityFindingSeverity.HARD_FAILURE else 0,
            bucket if item.severity == QualityFindingSeverity.HARD_FAILURE else bucket,
            item.code.value,
            item.workout_id or "",
            item.slot_id or "",
            item.exercise_id or "",
            str(item.role_id.value if item.role_id else ""),
        )

    # Hard structural/safety/protocol first via category bucket among hard failures.
    def _sort_key(item: QualityFinding) -> tuple:
        if item.severity == QualityFindingSeverity.HARD_FAILURE:
            return (0, _FINDING_SORT_BUCKET.get(item.category, 9), item.code.value,
                    item.workout_id or "", item.slot_id or "", item.exercise_id or "")
        if item.severity == QualityFindingSeverity.REVIEW:
            return (1, _FINDING_SORT_BUCKET.get(item.category, 9), item.code.value,
                    item.workout_id or "", item.slot_id or "", item.exercise_id or "")
        return (2, _FINDING_SORT_BUCKET.get(item.category, 9), item.code.value,
                item.workout_id or "", item.slot_id or "", item.exercise_id or "")

    return sorted(findings, key=_sort_key)


def score_dimensions(
    findings: Sequence[QualityFinding],
    *,
    context: ProgramAgentV2Context,
    assembled: AssembledInitialWeek,
    candidate_bundle: SplitCandidateBundle,
) -> tuple[QualityDimensionScore, ...]:
    # Metadata findings must never affect dimension scores.
    findings = [f for f in findings if f.code not in META_FINDING_CODES]
    by_code = {f.code for f in findings}
    hard_safety = [
        f
        for f in findings
        if f.severity == QualityFindingSeverity.HARD_FAILURE
        and f.category == QualityFindingCategory.SAFETY
    ]
    hard_protocol = [
        f
        for f in findings
        if f.severity == QualityFindingSeverity.HARD_FAILURE
        and f.category == QualityFindingCategory.PROTOCOL
    ]
    hard_structure = [
        f
        for f in findings
        if f.severity == QualityFindingSeverity.HARD_FAILURE
        and f.category
        in {QualityFindingCategory.STRUCTURE, QualityFindingCategory.SCHEDULE}
    ]
    pain_review = [
        f
        for f in findings
        if f.code
        in {
            QualityFindingCode.PAIN_REGION_OVERLAP,
            QualityFindingCode.ACTIVE_PAIN_REQUIRES_REVIEW,
        }
    ]
    eq_findings = [
        f
        for f in findings
        if f.category == QualityFindingCategory.EXERCISE_SELECTION
        and f.severity != QualityFindingSeverity.INFO
    ]
    balance_findings = [
        f
        for f in findings
        if f.category == QualityFindingCategory.MOVEMENT_BALANCE
        and f.severity != QualityFindingSeverity.INFO
    ]
    fatigue_findings = [
        f
        for f in findings
        if f.category in {QualityFindingCategory.FATIGUE, QualityFindingCategory.SCHEDULE}
        and f.severity == QualityFindingSeverity.REVIEW
    ]
    personal_findings = [
        f
        for f in findings
        if f.category == QualityFindingCategory.PERSONALIZATION
        and f.severity == QualityFindingSeverity.REVIEW
    ]
    explain_findings = [
        f
        for f in findings
        if f.category == QualityFindingCategory.EXPLAINABILITY
        and f.severity == QualityFindingSeverity.REVIEW
    ]

    # 1 safety — upstream/candidate-coverage metadata must not reduce this.
    if hard_safety or QualityFindingCode.PAIN_TRIGGER_CONFLICT in by_code:
        s1, r1 = 0, "safety hard failure present"
    elif pain_review or any(
        f.category == QualityFindingCategory.SAFETY
        and f.severity == QualityFindingSeverity.REVIEW
        and f.code
        in {
            QualityFindingCode.PAIN_REGION_OVERLAP,
            QualityFindingCode.ACTIVE_PAIN_REQUIRES_REVIEW,
        }
        for f in findings
    ):
        s1, r1 = 1, "constraint or pain review present"
    else:
        s1, r1 = 2, "no safety or hard-constraint findings"

    # 2 protocol
    if hard_protocol:
        s2, r2 = 0, "protocol hard failure present"
    else:
        s2, r2 = 2, "all sets, reps, effort, and role mappings valid"

    # 3 split/role — an unmet weekly volume floor is a coverage failure of the
    # skeleton, so it scores here even though its category is movement balance.
    # Only the enforced (hard-failure) variant moves the score; the advisory
    # INFO variant is reported without penalising the program.
    volume_floor_hard = any(
        f.code == QualityFindingCode.WEEKLY_VOLUME_FLOOR_UNMET
        and f.severity == QualityFindingSeverity.HARD_FAILURE
        for f in findings
    )
    if (
        hard_structure
        or QualityFindingCode.SPLIT_STRUCTURE_MISMATCH in by_code
        or volume_floor_hard
    ):
        s3, r3 = 0, "structural hard failure present"
    elif any(
        f.code
        in {
            QualityFindingCode.PRESS_PULL_IMBALANCE,
            QualityFindingCode.KNEE_HIP_IMBALANCE,
            QualityFindingCode.FULL_BODY_CATEGORY_MISSING,
            QualityFindingCode.PRIORITY_NOT_COVERED,
        }
        for f in findings
    ):
        # one balance/coverage review → 1 if structure otherwise valid
        s3, r3 = 1, "structure valid with one coverage/balance review"
    else:
        s3, r3 = 2, "canonical structure and role coverage intact"

    # 4 exercise quality
    hard_candidate = any(
        f.code
        in {
            QualityFindingCode.CANDIDATE_MEMBERSHIP_FAILURE,
            QualityFindingCode.NON_V2_EXERCISE,
            QualityFindingCode.EQUIPMENT_UNAVAILABLE,
        }
        and f.severity == QualityFindingSeverity.HARD_FAILURE
        for f in findings
    )
    eq_review = [
        f
        for f in eq_findings
        if f.severity == QualityFindingSeverity.REVIEW
        and f.code
        in {
            QualityFindingCode.LOWER_RANK_WITHOUT_CLIENT_SIGNAL,
            QualityFindingCode.NICHE_CANDIDATE_WITHOUT_CLIENT_SIGNAL,
            QualityFindingCode.LOW_PROGRESSION_CANDIDATE,
            QualityFindingCode.BEGINNER_HIGH_SKILL_SELECTION,
            QualityFindingCode.LIMITED_CANDIDATE_COVERAGE,
        }
    ]
    if hard_candidate or len(eq_review) >= 3:
        s4, r4 = 0, "exercise-quality failures or many reviews"
    elif eq_review:
        s4, r4 = 1, "one or two exercise-quality review findings"
    else:
        s4, r4 = 2, "no exercise-quality review findings"

    # 5 movement balance
    bal_review = [f for f in balance_findings if f.severity == QualityFindingSeverity.REVIEW]
    if len(bal_review) >= 3:
        s5, r5 = 0, "three or more balance/redundancy findings"
    elif bal_review:
        s5, r5 = 1, "one or two balance/redundancy findings"
    else:
        s5, r5 = 2, "no balance or redundancy findings"

    # 6 fatigue
    if len(fatigue_findings) >= 2:
        s6, r6 = 0, "two or more fatigue/duration/recovery findings"
    elif fatigue_findings:
        s6, r6 = 1, "one fatigue/duration/recovery finding"
    else:
        s6, r6 = 2, "no fatigue, duration, or recovery findings"

    # 7 personalization
    raw_priorities = (
        *(context.client.priorities.weak_points or []),
        *(context.client.priorities.body_focus_areas or []),
    )
    priority_tokens = client_priority_tokens(raw_priorities)
    uncovered = [
        f for f in personal_findings if f.code == QualityFindingCode.PRIORITY_NOT_COVERED
    ]
    disliked = [
        f
        for f in personal_findings
        if f.code == QualityFindingCode.DISLIKED_WITHOUT_JUSTIFICATION
    ]
    preferred, _d, _a, _c = preference_lists_for_context(context)
    used_signal = False
    for workout in assembled.proposal.week.workouts:
        for exercise in workout.exercises:
            candidate = _find_candidate(
                candidate_bundle,
                workout_id=workout.workout_id,
                slot_id=exercise.slot_id,
                role_id=exercise.role_id,
                exercise_id=exercise.exercise_id,
            )
            if candidate and has_meaningful_client_signal(
                tuple(candidate.selection_signals or ())
            ):
                used_signal = True
                break
        if used_signal:
            break
    has_inputs = bool(priority_tokens or preferred)
    if uncovered or disliked:
        s7, r7 = 0, "priority uncovered or disliked selection unjustified"
    elif not has_inputs:
        s7, r7 = 1, "no personalization inputs supplied"
    elif used_signal and not uncovered:
        s7, r7 = 2, "priorities covered with meaningful personalization signals"
    else:
        s7, r7 = 1, "no explicit priority ignored; personalization otherwise neutral"

    # 8 explainability
    if explain_findings:
        s8, r8 = 0, "unsupported or generic unusual selection reasons"
    else:
        # Check rank-one generic only → 1
        rank_one_generic = False
        unusual_ok = True
        for workout in assembled.proposal.week.workouts:
            for exercise in workout.exercises:
                candidate = _find_candidate(
                    candidate_bundle,
                    workout_id=workout.workout_id,
                    slot_id=exercise.slot_id,
                    role_id=exercise.role_id,
                    exercise_id=exercise.exercise_id,
                )
                if candidate is None:
                    continue
                generic = is_generic_reason(exercise.selection_reason)
                if candidate.rank == 1 and generic:
                    rank_one_generic = True
                if candidate.rank > 1 and generic:
                    unusual_ok = False
        if not unusual_ok:
            s8, r8 = 0, "lower-ranked selections use generic reasons"
        elif rank_one_generic:
            s8, r8 = 1, "only rank-one selections use generic reasons"
        else:
            s8, r8 = 2, "selection reasons support non-rank-one and unusual choices"

    def _codes_for(*cats: QualityFindingCategory) -> tuple[QualityFindingCode, ...]:
        return tuple(
            dict.fromkeys(
                f.code for f in findings if f.category in cats
            )
        )

    return (
        QualityDimensionScore(
            dimension=QualityDimension.SAFETY_AND_CONSTRAINTS,
            score=s1,
            rationale=r1,
            finding_codes=_codes_for(QualityFindingCategory.SAFETY),
        ),
        QualityDimensionScore(
            dimension=QualityDimension.PROTOCOL_COMPLIANCE,
            score=s2,
            rationale=r2,
            finding_codes=_codes_for(QualityFindingCategory.PROTOCOL),
        ),
        QualityDimensionScore(
            dimension=QualityDimension.SPLIT_AND_ROLE_COVERAGE,
            score=s3,
            rationale=r3,
            finding_codes=tuple(
                dict.fromkeys(
                    (
                        *_codes_for(
                            QualityFindingCategory.STRUCTURE,
                            QualityFindingCategory.SCHEDULE,
                        ),
                        *(
                            (QualityFindingCode.WEEKLY_VOLUME_FLOOR_UNMET,)
                            if any(
                                f.code
                                == QualityFindingCode.WEEKLY_VOLUME_FLOOR_UNMET
                                for f in findings
                            )
                            else ()
                        ),
                    )
                )
            ),
        ),
        QualityDimensionScore(
            dimension=QualityDimension.EXERCISE_QUALITY,
            score=s4,
            rationale=r4,
            finding_codes=_codes_for(QualityFindingCategory.EXERCISE_SELECTION),
        ),
        QualityDimensionScore(
            dimension=QualityDimension.MOVEMENT_BALANCE,
            score=s5,
            rationale=r5,
            finding_codes=_codes_for(QualityFindingCategory.MOVEMENT_BALANCE),
        ),
        QualityDimensionScore(
            dimension=QualityDimension.FATIGUE_AND_RECOVERY,
            score=s6,
            rationale=r6,
            finding_codes=_codes_for(
                QualityFindingCategory.FATIGUE, QualityFindingCategory.SCHEDULE
            ),
        ),
        QualityDimensionScore(
            dimension=QualityDimension.PERSONALIZATION,
            score=s7,
            rationale=r7,
            finding_codes=_codes_for(QualityFindingCategory.PERSONALIZATION),
        ),
        QualityDimensionScore(
            dimension=QualityDimension.EXPLAINABILITY,
            score=s8,
            rationale=r8,
            finding_codes=_codes_for(QualityFindingCategory.EXPLAINABILITY),
        ),
    )


def derive_status_and_reasons(
    findings: Sequence[QualityFinding],
    *,
    total_score: int,
    assembled: AssembledInitialWeek,
) -> tuple[QualityReviewStatus, tuple[str, ...], bool]:
    """Derive status from substantive findings + upstream + total. No rescoring."""
    hard = [f for f in findings if f.severity == QualityFindingSeverity.HARD_FAILURE]
    review = [
        f
        for f in findings
        if f.severity == QualityFindingSeverity.REVIEW
        and f.code not in META_FINDING_CODES
    ]

    reasons: list[str] = []
    reasons.extend(assembled.upstream_review_reasons)
    for f in hard:
        reasons.append(f.message)
    for f in review:
        reasons.append(f.message)

    if hard:
        status = QualityReviewStatus.REJECTED
        requires = True
    elif assembled.upstream_requires_coach_review or review or total_score < 12:
        status = QualityReviewStatus.NEEDS_REVIEW
        requires = True
        if total_score < 12:
            reasons.append(f"quality score below threshold: {total_score}/16")
    else:
        status = QualityReviewStatus.PASS
        requires = False
        reasons = []

    return status, tuple(dict.fromkeys(reasons)), requires


def append_metadata_findings(
    substantive: Sequence[QualityFinding],
    *,
    assembled: AssembledInitialWeek,
    total_score: int,
    status: QualityReviewStatus,
) -> list[QualityFinding]:
    """Append upstream/threshold metadata without changing dimension scores."""
    extra: list[QualityFinding] = []
    if assembled.upstream_requires_coach_review:
        extra.append(
            finding(
                code=QualityFindingCode.UPSTREAM_REVIEW_REQUIRED,
                severity=QualityFindingSeverity.REVIEW,
                category=QualityFindingCategory.SCHEDULE,
                message="upstream assembly requires coach review",
                evidence=tuple(assembled.upstream_review_reasons),
            )
        )
    if (
        status != QualityReviewStatus.REJECTED
        and total_score < 12
    ):
        extra.append(
            finding(
                code=QualityFindingCode.QUALITY_SCORE_BELOW_THRESHOLD,
                severity=QualityFindingSeverity.REVIEW,
                category=QualityFindingCategory.EXPLAINABILITY,
                message=f"quality score below threshold: {total_score}/16",
                evidence=(f"total_score:{total_score}",),
            )
        )
    return sort_findings(dedupe_findings([*substantive, *extra]))
