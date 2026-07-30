"""Program Agent V2 Step 7 — deterministic Week 1 proposal assembly.

Converts a validated Step 6 InitialWeekPlanningDecision into WeekOnePlanProposal
with Jacob protocol prescription and provenance. Does not call models, rank
candidates, or persist programs.
"""

from __future__ import annotations

from typing import Any, Mapping, Sequence

from app.services.program_agent_v2_assembly_contracts import (
    AssembledInitialWeek,
    AssemblyProvenance,
    SelectedExerciseProvenance,
    assembled_initial_week_to_dict,
)
from app.services.program_agent_v2_candidates import (
    RankedExerciseCandidate,
    SplitCandidateBundle,
    build_split_candidate_bundle,
)
from app.services.program_agent_v2_context import (
    ProgramAgentV2Context,
    build_program_agent_v2_context,
)
from app.services.program_agent_v2_contracts import (
    ProposedExerciseSlot,
    ProposedSplit,
    ProposedWeekOne,
    ProposedWorkout,
    WeekOnePlanProposal,
)
from app.services.program_agent_v2_exercise_catalog import get_v2_exercise
from app.services.program_agent_v2_planner import (
    InitialWeekPlannerModelClient,
    ProgramAgentV2PlannerTransportError,
    ProgramAgentV2PlannerValidationError,
    generate_initial_week_planning_decision,
    validate_initial_week_planning_decision,
)
from app.services.program_agent_v2_planner_contracts import (
    InitialWeekPlanningBlocked,
    InitialWeekPlanningDecision,
    PlannerSlotAction,
)
from app.services.program_agent_v2_planner_prompt import (
    INITIAL_WEEK_PLANNER_PROMPT_VERSION,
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
from app.services.program_agent_v2_splits import (
    SplitSkeleton,
    get_split_skeleton,
)
from app.services.program_agent_v2_skeleton_builder import (
    augmented_skeleton_for_context,
)
from app.services.program_agent_v2_taxonomy import (
    PAIN_TRIGGER_TAGS,
    role_rep_range,
)

_NO_PAIN_FLAGS = frozenset({"none", "no_pain", "no pain"})


class ProgramAgentV2AssemblyError(Exception):
    def __init__(self, message: str, *, issues: Sequence[str] = ()) -> None:
        super().__init__(message)
        self.issues = tuple(issues)


class ProgramAgentV2AssemblyInputMismatchError(ProgramAgentV2AssemblyError):
    pass


class ProgramAgentV2AssemblyCandidateError(ProgramAgentV2AssemblyError):
    pass


class ProgramAgentV2AssemblyContractError(ProgramAgentV2AssemblyError):
    pass


def normalize_pain_trigger_token(raw: object) -> str | None:
    """Canonicalize a pain-trigger token to a PainTriggerTag value, or None."""
    if not isinstance(raw, str):
        return None
    text = raw.strip().lower().replace(" ", "_").replace("-", "_")
    while "__" in text:
        text = text.replace("__", "_")
    text = text.strip("_")
    if not text or text not in PAIN_TRIGGER_TAGS:
        return None
    return text


def _flatten_pain_triggers(context: ProgramAgentV2Context) -> frozenset[str]:
    """Return movement-specific triggers that justify a hard conflict.

    ``other`` is an unresolved questionnaire response. It still requires coach
    review, but it cannot prove that an exercise with the catalog's generic
    ``other`` tag conflicts with the client's pain.
    """
    out: set[str] = set()
    for values in (context.client.limitations.pain_triggers or {}).values():
        if not isinstance(values, (list, tuple)):
            continue
        for item in values:
            token = normalize_pain_trigger_token(item)
            if token and token != "other":
                out.add(token)
    return frozenset(out)


def _is_noop_pain_flag(flag: str) -> bool:
    normalized = flag.strip().lower().replace("-", " ")
    while "  " in normalized:
        normalized = normalized.replace("  ", " ")
    return normalized in _NO_PAIN_FLAGS or normalized.replace(" ", "_") in {
        "none",
        "no_pain",
    }


def _slot_key(workout_id: str, slot_id: str) -> str:
    return f"{workout_id}/{slot_id}"


def _find_candidate(
    candidate_bundle: SplitCandidateBundle,
    *,
    workout_id: str,
    slot_id: str,
    role_id,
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


def _cross_input_issues(
    *,
    context: ProgramAgentV2Context,
    split_selection: SplitSelection,
    split: SplitSkeleton,
    schedule: InitialWeekSchedule,
    candidate_bundle: SplitCandidateBundle,
    decision: InitialWeekPlanningDecision,
) -> list[str]:
    issues: list[str] = []
    if split_selection.split_id != split.split_id:
        issues.append("split_selection.split_id does not match split.split_id")
    if schedule.split_id != split.split_id:
        issues.append("schedule.split_id does not match split.split_id")
    if decision.split_id != split.split_id:
        issues.append("decision.split_id does not match split.split_id")
    if candidate_bundle.split_id != split.split_id:
        issues.append("candidate_bundle.split_id does not match split.split_id")
    if candidate_bundle.status == "blocked":
        issues.append("candidate_bundle is blocked")

    sched_by_id = {w.workout_id: w for w in schedule.workouts}
    cand_by_id = {w.workout_id: w for w in candidate_bundle.workouts}
    decided_ids = [w.workout_id for w in decision.workouts]
    expected_ids = [w.workout_id for w in split.workouts]
    if decided_ids != expected_ids:
        issues.append("decision workouts do not match split workout order")

    for skeleton in split.workouts:
        wid = skeleton.workout_id
        if wid not in sched_by_id:
            issues.append(f"schedule missing workout: {wid}")
        if wid not in cand_by_id:
            issues.append(f"candidate bundle missing workout: {wid}")

    skeleton_slots = {
        w.workout_id: {s.slot_id: s for s in w.slots} for w in split.workouts
    }
    pain_triggers = _flatten_pain_triggers(context)

    for d_workout, skeleton in zip(decision.workouts, split.workouts, strict=False):
        if d_workout.workout_id != skeleton.workout_id:
            continue
        scheduled = sched_by_id.get(d_workout.workout_id)
        if scheduled and d_workout.preferred_weekday != scheduled.preferred_weekday:
            issues.append(
                f"weekday mismatch: {d_workout.workout_id} "
                f"decision={d_workout.preferred_weekday.value} "
                f"schedule={scheduled.preferred_weekday.value}"
            )
        seen_exercises: set[str] = set()
        for slot_decision in d_workout.slots:
            slot_spec = skeleton_slots.get(d_workout.workout_id, {}).get(
                slot_decision.slot_id
            )
            if slot_spec is None:
                issues.append(
                    f"unknown slot in decision: "
                    f"{d_workout.workout_id}/{slot_decision.slot_id}"
                )
                continue
            if slot_decision.action != PlannerSlotAction.INCLUDE:
                continue
            role = slot_decision.selected_role_id
            exercise_id = slot_decision.selected_exercise_id
            if role is None or exercise_id is None:
                issues.append(
                    f"included slot missing role/exercise: "
                    f"{d_workout.workout_id}/{slot_decision.slot_id}"
                )
                continue
            if role not in slot_spec.allowed_role_ids:
                issues.append(
                    f"role not allowed for slot: "
                    f"{d_workout.workout_id}/{slot_decision.slot_id}/{role.value}"
                )
            if exercise_id in seen_exercises:
                issues.append(
                    f"duplicate exercise in workout: "
                    f"{d_workout.workout_id}/{exercise_id}"
                )
            seen_exercises.add(exercise_id)
            candidate = _find_candidate(
                candidate_bundle,
                workout_id=d_workout.workout_id,
                slot_id=slot_decision.slot_id,
                role_id=role,
                exercise_id=exercise_id,
            )
            if candidate is None:
                issues.append(
                    f"exercise not in selected-role candidate set: "
                    f"{d_workout.workout_id}/{slot_decision.slot_id}/{exercise_id}"
                )
            try:
                ex = get_v2_exercise(exercise_id)
            except KeyError:
                issues.append(
                    f"non-V2 exercise rejected: "
                    f"{d_workout.workout_id}/{slot_decision.slot_id}/{exercise_id}"
                )
                continue
            if role not in ex.compatible_roles:
                issues.append(
                    f"exercise does not support role: "
                    f"{d_workout.workout_id}/{slot_decision.slot_id}/{exercise_id}"
                )
            ex_triggers = {t.value for t in ex.pain_trigger_tags}
            if ex_triggers & set(pain_triggers):
                issues.append(
                    f"pain-trigger conflict: "
                    f"{d_workout.workout_id}/{slot_decision.slot_id}/{exercise_id}"
                )
    return list(dict.fromkeys(issues))


def _aggregate_review_reasons(
    *,
    context: ProgramAgentV2Context,
    split_selection: SplitSelection,
    schedule: InitialWeekSchedule,
    candidate_bundle: SplitCandidateBundle,
    decision: InitialWeekPlanningDecision,
    selected_candidates: Sequence[
        tuple[str, str, str, RankedExerciseCandidate]
    ],
) -> tuple[str, ...]:
    reasons: list[str] = []

    # 1. context/pain
    for flag in context.client.limitations.pain_flags or []:
        if not isinstance(flag, str) or not flag.strip():
            continue
        if _is_noop_pain_flag(flag):
            continue
        reasons.append(f"pain_flag: {flag.strip()}")
    for region, triggers in (context.client.limitations.pain_triggers or {}).items():
        if not isinstance(triggers, (list, tuple)):
            continue
        canonical = [normalize_pain_trigger_token(t) for t in triggers]
        if any(canonical):
            reasons.append(f"pain_triggers: {region}")

    # 2. split
    reasons.extend(split_selection.review_reasons)

    # 3. schedule
    reasons.extend(schedule.review_reasons)
    if any(w.available_minutes is None for w in schedule.workouts):
        if "missing: session_minutes" not in reasons:
            reasons.append("missing: session_minutes")

    # 4. selected candidates in workout/slot order
    for workout_id, slot_id, _role_id, candidate in selected_candidates:
        if candidate.requires_coach_review:
            reasons.append(
                f"candidate_review: {workout_id}/{slot_id}/{candidate.exercise_id}"
            )
        for warning in candidate.warnings:
            reasons.append(
                f"candidate_warning: {workout_id}/{slot_id}/{candidate.exercise_id}: "
                f"{warning}"
            )

    # 5. planner warnings
    reasons.extend(decision.warnings)

    # 6. other candidate-bundle review signals.
    # Drop unselected-candidate lines and omitted-optional slot noise.
    selected_ids = {c.exercise_id for _, _, _, c in selected_candidates}
    selected_slot_ids = {slot_id for _, slot_id, _, _ in selected_candidates}
    selected_role_ids = {role_id for _, _, role_id, _ in selected_candidates}
    for reason in candidate_bundle.review_reasons:
        if reason.startswith("candidate_review:"):
            token = reason.split("candidate_review:", 1)[1].strip().split()[0]
            if token not in selected_ids:
                continue
        # limited_candidates / optional_role_unavailable: <slot>/<role>
        for prefix in ("limited_candidates:", "optional_role_unavailable:"):
            if reason.startswith(prefix):
                rest = reason.split(":", 1)[1].strip()
                slot_part = rest.split("/", 1)[0]
                if slot_part not in selected_slot_ids:
                    reason = ""
                break
        # role:<role_id>: limited candidates ...
        if reason.startswith("role:") and ": limited" in reason:
            role_token = reason.split(":", 2)[1]
            if role_token not in selected_role_ids:
                continue
        if reason:
            reasons.append(reason)

    return tuple(dict.fromkeys(reasons))


def _assembly_warnings_for(
    *,
    decision: InitialWeekPlanningDecision,
    selected: Sequence[SelectedExerciseProvenance],
    schedule: InitialWeekSchedule,
) -> tuple[str, ...]:
    warnings: list[str] = []
    for workout in decision.workouts:
        for slot_decision in workout.slots:
            if slot_decision.action == PlannerSlotAction.OMIT:
                warnings.append(
                    f"optional slot omitted: "
                    f"{_slot_key(workout.workout_id, slot_decision.slot_id)}"
                )
    for item in selected:
        if item.candidate_rank > 1:
            warnings.append(
                f"lower-ranked candidate selected: "
                f"{_slot_key(item.workout_id, item.slot_id)} rank={item.candidate_rank}"
            )
    if any(w.available_minutes is None for w in schedule.workouts):
        warnings.append(
            "session duration unknown; estimated_minutes left null for "
            "affected workouts"
        )
    return tuple(dict.fromkeys(warnings))


def assemble_initial_week_proposal(
    *,
    context: ProgramAgentV2Context,
    split_selection: SplitSelection,
    split: SplitSkeleton,
    schedule: InitialWeekSchedule,
    candidate_bundle: SplitCandidateBundle,
    decision: InitialWeekPlanningDecision,
) -> AssembledInitialWeek:
    decision_issues = validate_initial_week_planning_decision(
        decision,
        context=context,
        split=split,
        schedule=schedule,
        candidate_bundle=candidate_bundle,
    )
    if decision_issues:
        raise ProgramAgentV2AssemblyInputMismatchError(
            "planner decision failed revalidation",
            issues=decision_issues,
        )

    cross_issues = _cross_input_issues(
        context=context,
        split_selection=split_selection,
        split=split,
        schedule=schedule,
        candidate_bundle=candidate_bundle,
        decision=decision,
    )
    # Separate pain-trigger conflicts as candidate errors.
    pain_issues = [i for i in cross_issues if i.startswith("pain-trigger conflict:")]
    other_issues = [i for i in cross_issues if not i.startswith("pain-trigger conflict:")]
    if pain_issues and not other_issues:
        raise ProgramAgentV2AssemblyCandidateError(
            "selected exercise conflicts with active pain trigger",
            issues=pain_issues,
        )
    if cross_issues:
        # Prefer candidate error when only candidate-shaped issues remain.
        candidate_prefixes = (
            "exercise not in selected-role candidate set:",
            "non-V2 exercise rejected:",
            "pain-trigger conflict:",
            "exercise does not support role:",
        )
        if all(any(i.startswith(p) for p in candidate_prefixes) for i in cross_issues):
            raise ProgramAgentV2AssemblyCandidateError(
                "selected exercise failed candidate assembly checks",
                issues=cross_issues,
            )
        raise ProgramAgentV2AssemblyInputMismatchError(
            "assembly inputs are inconsistent",
            issues=cross_issues,
        )

    schedule_by_id = {w.workout_id: w for w in schedule.workouts}
    skeleton_by_id = {w.workout_id: w for w in split.workouts}
    decision_by_id = {w.workout_id: w for w in decision.workouts}

    selected_provenance: list[SelectedExerciseProvenance] = []
    selected_candidate_rows: list[
        tuple[str, str, str, RankedExerciseCandidate]
    ] = []
    proposed_workouts: list[ProposedWorkout] = []
    included_slot_ids: list[str] = []
    omitted_slot_ids: list[str] = []

    for skeleton in split.workouts:
        scheduled = schedule_by_id[skeleton.workout_id]
        d_workout = decision_by_id[skeleton.workout_id]
        slot_specs = {s.slot_id: s for s in skeleton.slots}
        exercise_slots: list[ProposedExerciseSlot] = []
        order = 0

        for slot_decision in d_workout.slots:
            slot_spec = slot_specs[slot_decision.slot_id]
            key = _slot_key(skeleton.workout_id, slot_decision.slot_id)
            if slot_decision.action == PlannerSlotAction.OMIT:
                omitted_slot_ids.append(key)
                continue

            role = slot_decision.selected_role_id
            exercise_id = slot_decision.selected_exercise_id
            if role is None or exercise_id is None:
                raise ProgramAgentV2AssemblyInputMismatchError(
                    "included planner slot missing role or exercise",
                    issues=(
                        f"included slot missing role/exercise: "
                        f"{skeleton.workout_id}/{slot_decision.slot_id}",
                    ),
                )
            try:
                ex = get_v2_exercise(exercise_id)
            except KeyError as exc:
                raise ProgramAgentV2AssemblyCandidateError(
                    "selected exercise is not in the V2 catalog",
                    issues=(
                        f"non-V2 exercise rejected: "
                        f"{skeleton.workout_id}/{slot_decision.slot_id}/{exercise_id}",
                    ),
                ) from exc
            candidate = _find_candidate(
                candidate_bundle,
                workout_id=skeleton.workout_id,
                slot_id=slot_decision.slot_id,
                role_id=role,
                exercise_id=exercise_id,
            )
            if candidate is None:
                raise ProgramAgentV2AssemblyCandidateError(
                    "selected exercise is not in the exact role candidate set",
                    issues=(
                        f"exercise not in selected-role candidate set: "
                        f"{skeleton.workout_id}/{slot_decision.slot_id}/{exercise_id}",
                    ),
                )

            order += 1
            included_slot_ids.append(key)
            selected_candidate_rows.append(
                (
                    skeleton.workout_id,
                    slot_decision.slot_id,
                    role.value,
                    candidate,
                )
            )
            selected_provenance.append(
                SelectedExerciseProvenance(
                    workout_id=skeleton.workout_id,
                    day_index=skeleton.day_index,
                    preferred_weekday=scheduled.preferred_weekday,
                    slot_id=slot_decision.slot_id,
                    slot_order=slot_spec.order,
                    required=slot_spec.required,
                    role_id=role,
                    exercise_id=exercise_id,
                    resolved_exercise_name=ex.name,
                    candidate_rank=candidate.rank,
                    candidate_score=candidate.score,
                    selection_reason=slot_decision.selection_reason,
                )
            )
            exercise_slots.append(
                ProposedExerciseSlot(
                    slot_id=slot_decision.slot_id,
                    order=order,
                    role_id=role,
                    exercise_id=exercise_id,
                    sets=2,
                    rep_range=role_rep_range(role),
                    effort="failure",
                    selection_reason=slot_decision.selection_reason,
                )
            )

        estimated = scheduled.available_minutes

        proposed_workouts.append(
            ProposedWorkout(
                workout_id=skeleton.workout_id,
                day_index=skeleton.day_index,
                preferred_weekday=scheduled.preferred_weekday,
                name=skeleton.name,
                focus=tuple(skeleton.focus),
                estimated_minutes=estimated,
                rationale=(
                    f"{skeleton.name} assembled from the {split.split_id.value} "
                    "Week 1 skeleton in canonical slot order."
                ),
                exercises=tuple(exercise_slots),
            )
        )

    review_reasons = _aggregate_review_reasons(
        context=context,
        split_selection=split_selection,
        schedule=schedule,
        candidate_bundle=candidate_bundle,
        decision=decision,
        selected_candidates=selected_candidate_rows,
    )
    requires_review = bool(review_reasons)
    proposal = WeekOnePlanProposal(
        schema_version="program_agent_v2_week1_v1",
        mode="initial_week",
        status="needs_review" if requires_review else "ready",
        program_name=decision.program_name,
        summary=decision.planning_summary,
        split=ProposedSplit(
            split_id=split.split_id,
            reason=split_selection.reason,
        ),
        week=ProposedWeekOne(
            week_number=1,
            label="Week 1",
            workouts=proposed_workouts,
        ),
        assumptions=tuple(decision.assumptions),
        warnings=tuple(decision.warnings),
        requires_coach_review=requires_review,
        review_reasons=tuple(review_reasons),
    )

    provenance = AssemblyProvenance(
        split_id=split.split_id,
        planner_prompt_version=INITIAL_WEEK_PLANNER_PROMPT_VERSION,
        selected_exercises=tuple(selected_provenance),
        included_slot_ids=tuple(included_slot_ids),
        omitted_slot_ids=tuple(omitted_slot_ids),
        assumptions=tuple(decision.assumptions),
        planner_warnings=tuple(decision.warnings),
    )
    assembly_warnings = _assembly_warnings_for(
        decision=decision,
        selected=selected_provenance,
        schedule=schedule,
    )
    assembled = AssembledInitialWeek(
        proposal=proposal,
        provenance=provenance,
        upstream_requires_coach_review=requires_review,
        upstream_review_reasons=review_reasons,
        assembly_warnings=assembly_warnings,
    )

    contract_issues = validate_assembled_initial_week(
        assembled,
        context=context,
        split=split,
        schedule=schedule,
        candidate_bundle=candidate_bundle,
        decision=decision,
    )
    if contract_issues:
        raise ProgramAgentV2AssemblyContractError(
            "assembled week failed contract validation",
            issues=contract_issues,
        )
    return assembled


def validate_assembled_initial_week(
    assembled: AssembledInitialWeek,
    *,
    context: ProgramAgentV2Context,
    split: SplitSkeleton,
    schedule: InitialWeekSchedule,
    candidate_bundle: SplitCandidateBundle,
    decision: InitialWeekPlanningDecision,
) -> list[str]:
    issues: list[str] = []
    proposal = assembled.proposal
    provenance = assembled.provenance
    _ = context

    if proposal.split.split_id != split.split_id:
        issues.append("proposal split does not match canonical split")
    if len(proposal.week.workouts) != split.days_per_week:
        issues.append("workout count does not match days_per_week")
    if proposal.week.week_number != 1:
        issues.append("proposal week_number must be 1")

    expected_ids = [w.workout_id for w in split.workouts]
    got_ids = [w.workout_id for w in proposal.week.workouts]
    if got_ids != expected_ids:
        issues.append("workout order does not match split order")

    schedule_by_id = {w.workout_id: w for w in schedule.workouts}
    skeleton_by_id = {w.workout_id: w for w in split.workouts}
    skeleton_slots = {
        w.workout_id: {s.slot_id: s for s in w.slots} for w in split.workouts
    }

    included_decisions: list[tuple[Any, Any]] = [
        (w, s)
        for w in decision.workouts
        for s in w.slots
        if s.action == PlannerSlotAction.INCLUDE
    ]
    omitted_keys = {
        _slot_key(w.workout_id, s.slot_id)
        for w in decision.workouts
        for s in w.slots
        if s.action == PlannerSlotAction.OMIT
    }
    included_keys = [
        _slot_key(w.workout_id, s.slot_id) for w, s in included_decisions
    ]

    proposal_pairs: list[tuple[Any, Any]] = [
        (w, e) for w in proposal.week.workouts for e in w.exercises
    ]
    provenance_items = list(provenance.selected_exercises)

    if len(proposal_pairs) != len(included_decisions):
        issues.append("included exercise count does not match planner includes")
    if len(provenance_items) != len(included_decisions):
        issues.append("provenance count does not match planner includes")

    proposal_by_key = {
        _slot_key(w.workout_id, e.slot_id): (w, e) for w, e in proposal_pairs
    }
    provenance_by_key = {
        _slot_key(item.workout_id, item.slot_id): item for item in provenance_items
    }

    for key in proposal_by_key:
        if key not in included_keys or key not in provenance_by_key:
            issues.append(f"orphan proposal exercise: {key}")
    for key in provenance_by_key:
        if key not in included_keys or key not in proposal_by_key:
            issues.append(f"orphan provenance record: {key}")

    # Bind decision → proposal → provenance → Step 5 candidate in planner order.
    for index, (d_workout, slot_decision) in enumerate(included_decisions):
        key = _slot_key(d_workout.workout_id, slot_decision.slot_id)
        slot_spec = skeleton_slots.get(d_workout.workout_id, {}).get(
            slot_decision.slot_id
        )
        scheduled = schedule_by_id.get(d_workout.workout_id)

        if index >= len(proposal_pairs):
            continue
        p_workout, exercise = proposal_pairs[index]
        if (
            p_workout.workout_id != d_workout.workout_id
            or exercise.slot_id != slot_decision.slot_id
        ):
            issues.append(f"proposal exercise order mismatch: {key}")
        else:
            if exercise.exercise_id != slot_decision.selected_exercise_id:
                issues.append(
                    f"proposal exercise differs from planner decision: {key}"
                )
            if exercise.role_id != slot_decision.selected_role_id:
                issues.append(
                    f"proposal role differs from planner decision: {key}"
                )
            if exercise.selection_reason != slot_decision.selection_reason:
                issues.append(
                    f"proposal selection_reason differs from planner decision: {key}"
                )
            if p_workout.day_index != d_workout.day_index:
                issues.append(f"day_index mismatch: {key}")
            if p_workout.preferred_weekday != d_workout.preferred_weekday:
                issues.append(f"weekday mismatch: {key}")
            if scheduled and p_workout.preferred_weekday != scheduled.preferred_weekday:
                issues.append(f"weekday mismatch: {p_workout.workout_id}")
            if scheduled and p_workout.estimated_minutes != scheduled.available_minutes:
                issues.append(
                    f"estimated_minutes mismatch: {p_workout.workout_id}"
                )

        if index >= len(provenance_items):
            continue
        item = provenance_items[index]
        if item.workout_id != d_workout.workout_id or item.slot_id != slot_decision.slot_id:
            issues.append(f"provenance order mismatch: {key}")
            continue

        if (
            index < len(proposal_pairs)
            and proposal_pairs[index][1].slot_id == slot_decision.slot_id
            and item.exercise_id != proposal_pairs[index][1].exercise_id
        ):
            issues.append(f"provenance exercise differs from proposal: {key}")
        if item.role_id != slot_decision.selected_role_id:
            issues.append(
                f"provenance role differs from planner decision: {key}"
            )
        if item.exercise_id != slot_decision.selected_exercise_id:
            issues.append(
                f"provenance exercise differs from planner decision: {key}"
            )
        if item.selection_reason != slot_decision.selection_reason:
            issues.append(
                f"provenance selection_reason differs from planner decision: {key}"
            )
        if item.day_index != d_workout.day_index:
            issues.append(f"provenance day_index mismatch: {key}")
        if item.preferred_weekday != d_workout.preferred_weekday:
            issues.append(f"provenance weekday mismatch: {key}")
        if scheduled and item.preferred_weekday != scheduled.preferred_weekday:
            issues.append(f"provenance weekday mismatch: {key}")
        if slot_spec is not None:
            if item.slot_order != slot_spec.order:
                issues.append(f"provenance slot_order mismatch: {key}")
            if item.required != slot_spec.required:
                issues.append(f"provenance required flag mismatch: {key}")
            if item.role_id not in slot_spec.allowed_role_ids:
                issues.append(f"provenance role not allowed for slot: {key}")
        skeleton = skeleton_by_id.get(item.workout_id)
        if skeleton and item.day_index != skeleton.day_index:
            issues.append(f"provenance day_index mismatch: {key}")

        try:
            catalog_ex = get_v2_exercise(item.exercise_id)
        except KeyError:
            issues.append(
                f"provenance non-V2 exercise: {item.workout_id}/{item.exercise_id}"
            )
            catalog_ex = None
        if catalog_ex is not None and item.resolved_exercise_name != catalog_ex.name:
            issues.append(f"provenance name mismatch: {key}")

        candidate = _find_candidate(
            candidate_bundle,
            workout_id=d_workout.workout_id,
            slot_id=slot_decision.slot_id,
            role_id=slot_decision.selected_role_id,
            exercise_id=slot_decision.selected_exercise_id or "",
        )
        if candidate is None:
            issues.append(
                f"step5 candidate missing for planner decision: {key}"
            )
        else:
            if item.candidate_rank != candidate.rank:
                issues.append(f"provenance rank mismatch: {key}")
            if item.candidate_score != candidate.score:
                issues.append(f"provenance score mismatch: {key}")
            if item.exercise_id != candidate.exercise_id:
                issues.append(
                    f"provenance exercise differs from step5 candidate: {key}"
                )
            if (
                index < len(proposal_pairs)
                and proposal_pairs[index][1].exercise_id != candidate.exercise_id
                and proposal_pairs[index][1].slot_id == slot_decision.slot_id
            ):
                # Already covered by proposal≠decision when decision matches candidate.
                pass

    for workout in proposal.week.workouts:
        skeleton = skeleton_by_id.get(workout.workout_id)
        scheduled = schedule_by_id.get(workout.workout_id)
        if skeleton and workout.day_index != skeleton.day_index:
            issues.append(f"day_index mismatch: {workout.workout_id}")
        if scheduled and workout.preferred_weekday != scheduled.preferred_weekday:
            issues.append(f"weekday mismatch: {workout.workout_id}")
        exercise_ids = [e.exercise_id for e in workout.exercises]
        if len(exercise_ids) != len(set(exercise_ids)):
            issues.append(f"duplicate exercise in workout: {workout.workout_id}")
        for exercise in workout.exercises:
            key = _slot_key(workout.workout_id, exercise.slot_id)
            if key in omitted_keys:
                issues.append(f"omitted slot appears in proposal: {key}")
            try:
                ex = get_v2_exercise(exercise.exercise_id)
            except KeyError:
                issues.append(
                    f"non-V2 exercise in proposal: "
                    f"{workout.workout_id}/{exercise.exercise_id}"
                )
                continue
            if exercise.sets != 2:
                issues.append(
                    f"sets must be 2: {workout.workout_id}/{exercise.slot_id}"
                )
            if exercise.effort != "failure":
                issues.append(
                    f"effort must be failure: {workout.workout_id}/{exercise.slot_id}"
                )
            expected_reps = role_rep_range(exercise.role_id)
            if exercise.rep_range != expected_reps:
                issues.append(
                    f"rep_range mismatch: {workout.workout_id}/{exercise.slot_id}"
                )
            high = int(exercise.rep_range.value.split("-")[-1])
            if high > 10:
                issues.append(
                    f"rep range exceeds 10: {workout.workout_id}/{exercise.slot_id}"
                )
            candidate = _find_candidate(
                candidate_bundle,
                workout_id=workout.workout_id,
                slot_id=exercise.slot_id,
                role_id=exercise.role_id,
                exercise_id=exercise.exercise_id,
            )
            if candidate is None:
                issues.append(
                    f"proposal exercise not in Step 5 candidate set: "
                    f"{workout.workout_id}/{exercise.slot_id}/{exercise.exercise_id}"
                )
            if exercise.role_id not in ex.compatible_roles:
                issues.append(
                    f"proposal exercise role unsupported: "
                    f"{workout.workout_id}/{exercise.slot_id}"
                )

    expected_included = tuple(included_keys)
    expected_omitted = tuple(
        _slot_key(w.workout_id, s.slot_id)
        for w in decision.workouts
        for s in w.slots
        if s.action == PlannerSlotAction.OMIT
    )
    if provenance.included_slot_ids != expected_included:
        issues.append("included slot provenance is incomplete")
    if provenance.omitted_slot_ids != expected_omitted:
        issues.append("omitted slot provenance is incomplete")
    if set(provenance.included_slot_ids) & set(provenance.omitted_slot_ids):
        issues.append("included and omitted slot provenance overlap")

    if assembled.upstream_requires_coach_review != bool(
        assembled.upstream_review_reasons
    ):
        issues.append("review-state consistency failed")
    if proposal.requires_coach_review != assembled.upstream_requires_coach_review:
        issues.append("proposal review flag does not match upstream aggregation")
    if any(w.estimated_minutes is None for w in proposal.week.workouts):
        if "missing: session_minutes" not in assembled.upstream_review_reasons:
            issues.append("unknown duration missing session_minutes review reason")

    try:
        dumped = proposal.model_dump(mode="json")
    except Exception:
        # Malformed injected proposals (e.g. illegal rep bands) may already have
        # protocol findings above; do not lose them to a serialization crash.
        issues.append("proposal is not JSON-serializable")
        return list(dict.fromkeys(issues))

    def _walk(obj: object, path: str = "") -> None:
        if isinstance(obj, dict):
            for key, value in obj.items():
                if key in {"week_number"} and value not in (1, "1"):
                    issues.append(f"future week represented at {path}.{key}")
                if key in {"week_2", "future_weeks", "weeks"}:
                    issues.append(f"future week field present: {key}")
                _walk(value, f"{path}.{key}" if path else key)
        elif isinstance(obj, list):
            for idx, item in enumerate(obj):
                _walk(item, f"{path}[{idx}]")

    _walk(dumped)
    return list(dict.fromkeys(issues))


def preview_assembled_initial_week(
    snapshot: Mapping[str, Any],
    *,
    model_client: InitialWeekPlannerModelClient,
    limit_per_role: int = 5,
) -> dict[str, Any]:
    context = build_program_agent_v2_context(snapshot)
    blockers = initial_planning_blockers(context)
    error: dict[str, Any] | None = None
    decision = None
    assembled: AssembledInitialWeek | None = None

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
    except ProgramAgentV2AssemblyError as exc:
        error = {"type": type(exc).__name__, "issues": list(exc.issues)}
    except ValueError as exc:
        error = {"type": "ValueError", "message": str(exc)}

    return {
        "status": "assembled" if assembled is not None else "assembly_error",
        "prompt_version": INITIAL_WEEK_PLANNER_PROMPT_VERSION,
        "planning_decision": decision.model_dump(mode="json"),
        "assembled": (
            assembled_initial_week_to_dict(assembled) if assembled is not None else None
        ),
        "error": error,
        "context_blockers": list(blockers),
    }


__all__ = [
    "ProgramAgentV2AssemblyError",
    "ProgramAgentV2AssemblyInputMismatchError",
    "ProgramAgentV2AssemblyCandidateError",
    "ProgramAgentV2AssemblyContractError",
    "assemble_initial_week_proposal",
    "validate_assembled_initial_week",
    "assembled_initial_week_to_dict",
    "preview_assembled_initial_week",
    "normalize_pain_trigger_token",
]
