"""Program Agent V2 Step 6 — initial Week 1 planning engine.

Chooses split, schedule, optional slots, roles, and exercises from Step 5
candidate sets. Does not assemble WeekOnePlanProposal, persist programs, or
call production routes.
"""

from __future__ import annotations

from typing import Any, Mapping, Protocol, Sequence

from pydantic import ValidationError

from app.services.program_agent_v2_candidates import (
    SplitCandidateBundle,
    build_split_candidate_bundle,
)
from app.services.program_agent_v2_context import (
    ProgramAgentV2Context,
    build_program_agent_v2_context,
)
from app.services.program_agent_v2_exercise_catalog import get_v2_exercise
from app.services.program_agent_v2_planner_contracts import (
    MODEL_MUST_RETURN_PLANNED_ISSUE,
    InitialWeekPlanningBlocked,
    InitialWeekPlanningDecision,
    PlannerSlotAction,
    ProgramAgentV2PlanningOutput,
    format_pydantic_validation_issues,
    initial_week_planning_decision_json_schema,
    parse_initial_week_planning_decision,
)
from app.services.program_agent_v2_planner_prompt import (
    INITIAL_WEEK_PLANNER_PROMPT_VERSION,
    INITIAL_WEEK_PLANNER_SYSTEM_PROMPT,
    InitialWeekPlannerInput,
    build_initial_week_planner_input,
    initial_week_planner_input_to_prompt_dict,
)
from app.services.program_agent_v2_schedule import (
    InitialWeekSchedule,
    eligible_slots_for_workout,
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


class InitialWeekPlannerModelClient(Protocol):
    def generate_structured(
        self,
        *,
        system_prompt: str,
        input_payload: Mapping[str, Any],
        output_schema: Mapping[str, Any],
        repair_issues: Sequence[str] | None = None,
    ) -> Mapping[str, Any]:
        ...


class ProgramAgentV2PlannerError(Exception):
    def __init__(
        self,
        message: str,
        *,
        issues: Sequence[str] = (),
        first_response: Mapping[str, Any] | None = None,
        repaired_response: Mapping[str, Any] | None = None,
    ) -> None:
        super().__init__(message)
        self.issues = tuple(issues)
        self.first_response = first_response
        self.repaired_response = repaired_response


class ProgramAgentV2PlannerBlockedError(ProgramAgentV2PlannerError):
    pass


class ProgramAgentV2PlannerValidationError(ProgramAgentV2PlannerError):
    pass


class ProgramAgentV2PlannerTransportError(ProgramAgentV2PlannerError):
    pass


class ProgramAgentV2ModelUnavailableError(ProgramAgentV2PlannerError):
    """No configured model client is available for planning."""

    pass


def _safe_response_mapping(payload: Any) -> Mapping[str, Any] | None:
    if isinstance(payload, Mapping):
        return dict(payload)
    return None


def _parse_model_decision(
    payload: Any,
) -> tuple[InitialWeekPlanningDecision | None, list[str]]:
    """Parse model output as a planned decision; never return blocked status."""
    if isinstance(payload, Mapping) and payload.get("status") == "blocked":
        return None, [MODEL_MUST_RETURN_PLANNED_ISSUE]
    try:
        return parse_initial_week_planning_decision(payload), []
    except ValidationError as exc:
        return None, format_pydantic_validation_issues(exc)


def validate_initial_week_planning_decision(
    decision: InitialWeekPlanningDecision,
    *,
    context: ProgramAgentV2Context,
    split: SplitSkeleton,
    schedule: InitialWeekSchedule,
    candidate_bundle: SplitCandidateBundle,
) -> list[str]:
    issues: list[str] = []
    _ = context

    if decision.split_id != split.split_id:
        issues.append(
            f"split_id mismatch: decision={decision.split_id.value} "
            f"expected={split.split_id.value}"
        )

    if not decision.program_name.strip():
        issues.append("program_name must be non-empty")
    if not decision.planning_summary.strip():
        issues.append("planning_summary must be non-empty")

    expected_workouts = list(split.workouts)
    scheduled = {w.workout_id: w for w in schedule.workouts}
    decided = {w.workout_id: w for w in decision.workouts}
    cand_workouts = {w.workout_id: w for w in candidate_bundle.workouts}

    expected_ids = [w.workout_id for w in expected_workouts]
    decided_ids = [w.workout_id for w in decision.workouts]
    if decided_ids != expected_ids:
        for wid in expected_ids:
            if wid not in decided:
                issues.append(f"missing workout: {wid}")
        for wid in decided_ids:
            if wid not in expected_ids:
                issues.append(f"extra workout: {wid}")
        if set(decided_ids) == set(expected_ids) and decided_ids != expected_ids:
            issues.append("workouts are reordered")

    for skeleton in expected_workouts:
        wid = skeleton.workout_id
        if wid not in decided or wid not in scheduled:
            continue
        d_workout = decided[wid]
        s_workout = scheduled[wid]
        if d_workout.day_index != skeleton.day_index:
            issues.append(f"day_index mismatch: {wid}")
        if d_workout.workout_id != skeleton.workout_id:
            issues.append(f"workout_id mismatch: {wid}")
        if d_workout.preferred_weekday != s_workout.preferred_weekday:
            issues.append(
                f"preferred_weekday mismatch: {wid} "
                f"got={d_workout.preferred_weekday.value} "
                f"expected={s_workout.preferred_weekday.value}"
            )

        eligible = eligible_slots_for_workout(
            skeleton, available_minutes=s_workout.available_minutes
        )
        eligible_ids = [s.slot_id for s in eligible]
        decided_slot_ids = [s.slot_id for s in d_workout.slots]
        if decided_slot_ids != eligible_ids:
            for sid in eligible_ids:
                if sid not in decided_slot_ids:
                    issues.append(f"missing slot: {wid}/{sid}")
            for sid in decided_slot_ids:
                if sid not in eligible_ids:
                    skeleton_slot_ids = {s.slot_id for s in skeleton.slots}
                    if sid in skeleton_slot_ids:
                        issues.append(
                            f"time-ineligible optional slot included: {wid}/{sid}"
                        )
                    else:
                        issues.append(f"unknown slot: {wid}/{sid}")
            if set(decided_slot_ids) == set(eligible_ids) and (
                decided_slot_ids != eligible_ids
            ):
                issues.append(f"slots reordered: {wid}")

        cand_workout = cand_workouts.get(wid)
        cand_slots = {
            s.slot_id: s for s in (cand_workout.slots if cand_workout else ())
        }
        exercise_seen: set[str] = set()
        eligible_by_id = {s.slot_id: s for s in eligible}

        for slot_decision in d_workout.slots:
            sid = slot_decision.slot_id
            if sid not in eligible_by_id:
                continue
            slot_spec = eligible_by_id[sid]
            if slot_spec.required and slot_decision.action != PlannerSlotAction.INCLUDE:
                issues.append(f"required slot omitted: {wid}/{sid}")
                continue

            if slot_decision.action == PlannerSlotAction.OMIT:
                if not slot_decision.selection_reason.strip():
                    issues.append(f"optional omission missing reason: {wid}/{sid}")
                continue

            role = slot_decision.selected_role_id
            exercise_id = slot_decision.selected_exercise_id
            if role is None or exercise_id is None:
                continue

            if exercise_id in exercise_seen:
                issues.append(f"duplicate exercise in workout: {wid}/{exercise_id}")
            exercise_seen.add(exercise_id)

            if role not in slot_spec.allowed_role_ids:
                issues.append(f"invalid role for slot: {wid}/{sid}/{role.value}")
                continue

            if (
                slot_spec.required
                and len(slot_spec.allowed_role_ids) == 1
                and role != slot_spec.default_role_id
            ):
                issues.append(
                    f"fixed required role replaced: {wid}/{sid} "
                    f"got={role.value} expected={slot_spec.default_role_id.value}"
                )

            bundle_slot = cand_slots.get(sid)
            if bundle_slot is None:
                issues.append(f"slot missing from candidate bundle: {wid}/{sid}")
                continue
            role_sets = {rs.role_id: rs for rs in bundle_slot.role_candidate_sets}
            if role not in role_sets:
                issues.append(
                    f"role missing from Step 5 bundle: {wid}/{sid}/{role.value}"
                )
                continue
            role_set = role_sets[role]
            allowed_ids = {c.exercise_id for c in role_set.candidates}
            try:
                ex = get_v2_exercise(exercise_id)
            except KeyError:
                issues.append(
                    f"non-V2 exercise rejected: {wid}/{sid}/{exercise_id}"
                )
                continue

            if exercise_id not in allowed_ids:
                other_role_hit = None
                for other_role, other_set in role_sets.items():
                    if other_role == role:
                        continue
                    if exercise_id in {c.exercise_id for c in other_set.candidates}:
                        other_role_hit = other_role.value
                        break
                if other_role_hit:
                    issues.append(
                        f"exercise from another role: {wid}/{sid}/{exercise_id} "
                        f"(role={other_role_hit})"
                    )
                else:
                    other_slot_hit = False
                    for other_sid, other_slot in cand_slots.items():
                        if other_sid == sid:
                            continue
                        for other_set in other_slot.role_candidate_sets:
                            if exercise_id in {
                                c.exercise_id for c in other_set.candidates
                            }:
                                other_slot_hit = True
                                break
                        if other_slot_hit:
                            break
                    if other_slot_hit:
                        issues.append(
                            f"exercise from another slot: {wid}/{sid}/{exercise_id}"
                        )
                    else:
                        issues.append(
                            f"exercise not in selected role candidate set: "
                            f"{wid}/{sid}/{exercise_id}"
                        )
                continue

            if role not in ex.compatible_roles:
                issues.append(
                    f"exercise does not support role: {wid}/{sid}/{exercise_id}"
                )

    return list(dict.fromkeys(issues))


def _blocked_output(
    *,
    block_reasons: Sequence[str],
    missing_fields: Sequence[str] = (),
    conflicts: Sequence[str] = (),
) -> InitialWeekPlanningBlocked:
    return InitialWeekPlanningBlocked(
        block_reasons=tuple(block_reasons),
        missing_fields=tuple(missing_fields),
        conflicts=tuple(conflicts),
    )


def _candidate_bundle_required_blockers(
    candidate_bundle: SplitCandidateBundle,
) -> tuple[str, ...]:
    if candidate_bundle.status != "blocked":
        return ()
    return tuple(candidate_bundle.blocked_reasons)


def _call_model(
    model_client: InitialWeekPlannerModelClient,
    *,
    input_payload: Mapping[str, Any],
    output_schema: Mapping[str, Any],
    repair_issues: Sequence[str] | None,
) -> Mapping[str, Any]:
    try:
        raw = model_client.generate_structured(
            system_prompt=INITIAL_WEEK_PLANNER_SYSTEM_PROMPT,
            input_payload=input_payload,
            output_schema=output_schema,
            repair_issues=repair_issues,
        )
    except ProgramAgentV2PlannerTransportError:
        raise
    except ProgramAgentV2ModelUnavailableError:
        raise
    except Exception as exc:  # noqa: BLE001
        label = "repair" if repair_issues is not None else "model"
        raise ProgramAgentV2PlannerTransportError(
            f"planner {label} transport failed: {exc}"
        ) from exc
    if not isinstance(raw, Mapping):
        raise ProgramAgentV2PlannerTransportError(
            "planner model returned a non-mapping payload"
        )
    return raw


def generate_initial_week_planning_decision_from_artifacts(
    *,
    context: ProgramAgentV2Context,
    split_selection: SplitSelection,
    split: SplitSkeleton,
    schedule: InitialWeekSchedule,
    candidate_bundle: SplitCandidateBundle,
    model_client: InitialWeekPlannerModelClient,
) -> ProgramAgentV2PlanningOutput:
    """Plan Week 1 using already-built Step 4–5 artifacts (no recomputation)."""
    _ = split_selection
    required_blocks = _candidate_bundle_required_blockers(candidate_bundle)
    if required_blocks:
        return _blocked_output(block_reasons=required_blocks)

    planner_input = build_initial_week_planner_input(
        context,
        split_selection,
        schedule,
        split,
        candidate_bundle,
    )
    input_payload = initial_week_planner_input_to_prompt_dict(planner_input)
    output_schema = initial_week_planning_decision_json_schema()

    first_raw = _call_model(
        model_client,
        input_payload=input_payload,
        output_schema=output_schema,
        repair_issues=None,
    )
    first, parse_issues = _parse_model_decision(first_raw)
    issues: list[str] = list(parse_issues)
    if first is not None:
        issues = validate_initial_week_planning_decision(
            first,
            context=context,
            split=split,
            schedule=schedule,
            candidate_bundle=candidate_bundle,
        )
        if not issues:
            return first

    repaired_raw = _call_model(
        model_client,
        input_payload=input_payload,
        output_schema=output_schema,
        repair_issues=issues,
    )
    repaired, repaired_parse_issues = _parse_model_decision(repaired_raw)
    if repaired is None:
        raise ProgramAgentV2PlannerValidationError(
            "planning decision invalid after one repair attempt",
            issues=repaired_parse_issues or issues,
            first_response=_safe_response_mapping(first_raw),
            repaired_response=_safe_response_mapping(repaired_raw),
        )

    repaired_issues = validate_initial_week_planning_decision(
        repaired,
        context=context,
        split=split,
        schedule=schedule,
        candidate_bundle=candidate_bundle,
    )
    if repaired_issues:
        raise ProgramAgentV2PlannerValidationError(
            "planning decision invalid after one repair attempt",
            issues=repaired_issues,
            first_response=_safe_response_mapping(first_raw),
            repaired_response=_safe_response_mapping(repaired_raw),
        )
    return repaired


def generate_initial_week_planning_decision(
    context: ProgramAgentV2Context,
    *,
    model_client: InitialWeekPlannerModelClient,
    limit_per_role: int = 5,
) -> ProgramAgentV2PlanningOutput:
    blockers = list(initial_planning_blockers(context))
    if blockers:
        missing = [
            b.split("missing: ", 1)[1]
            for b in blockers
            if b.startswith("missing: ")
        ]
        return _blocked_output(
            block_reasons=blockers,
            missing_fields=missing,
            conflicts=tuple(context.data_quality.conflicts or ()),
        )

    try:
        split_selection = select_initial_split(context)
        split, _augmentation_reasons = augmented_skeleton_for_context(
            context, get_split_skeleton(split_selection.split_id)
        )
        schedule = schedule_initial_week(context, split)
    except ValueError as exc:
        return _blocked_output(block_reasons=(str(exc),))

    session_minutes_by_workout_id = {
        w.workout_id: w.available_minutes for w in schedule.workouts
    }
    candidate_bundle = build_split_candidate_bundle(
        context,
        split,
        limit_per_role=limit_per_role,
        session_minutes_by_workout_id=session_minutes_by_workout_id,
    )
    return generate_initial_week_planning_decision_from_artifacts(
        context=context,
        split_selection=split_selection,
        split=split,
        schedule=schedule,
        candidate_bundle=candidate_bundle,
        model_client=model_client,
    )


def preview_initial_week_planning(
    snapshot: Mapping[str, Any],
    *,
    model_client: InitialWeekPlannerModelClient,
    limit_per_role: int = 5,
) -> dict[str, Any]:
    context = build_program_agent_v2_context(snapshot)
    blockers = initial_planning_blockers(context)
    split_selection: SplitSelection | None = None
    schedule: InitialWeekSchedule | None = None
    candidate_bundle: SplitCandidateBundle | None = None
    decision: ProgramAgentV2PlanningOutput | None = None
    error: dict[str, Any] | None = None

    try:
        decision = generate_initial_week_planning_decision(
            context,
            model_client=model_client,
            limit_per_role=limit_per_role,
        )
    except ProgramAgentV2PlannerValidationError as exc:
        error = {
            "type": "validation_error",
            "issues": list(exc.issues),
        }
    except ProgramAgentV2PlannerTransportError as exc:
        error = {
            "type": "transport_error",
            "message": str(exc),
        }

    if not blockers:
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
        except ValueError:
            # Deterministic planning inputs unavailable; leave metadata empty.
            pass

    return {
        "prompt_version": INITIAL_WEEK_PLANNER_PROMPT_VERSION,
        "context_blockers": list(blockers),
        "selected_split": (
            split_selection.model_dump(mode="json") if split_selection else None
        ),
        "schedule": schedule.model_dump(mode="json") if schedule else None,
        "candidate_bundle_status": (
            candidate_bundle.status if candidate_bundle else None
        ),
        "candidate_review_reasons": (
            list(candidate_bundle.review_reasons) if candidate_bundle else []
        ),
        "candidate_blocked_reasons": (
            list(candidate_bundle.blocked_reasons) if candidate_bundle else []
        ),
        "planner_status": (
            decision.status if decision is not None else (error or {}).get("type")
        ),
        "planning_decision": (
            decision.model_dump(mode="json") if decision is not None else None
        ),
        "error": error,
        "review_reasons": list(
            dict.fromkeys(
                [
                    *(split_selection.review_reasons if split_selection else ()),
                    *(schedule.review_reasons if schedule else ()),
                    *(candidate_bundle.review_reasons if candidate_bundle else ()),
                ]
            )
        ),
        "block_reasons": (
            list(decision.block_reasons)
            if isinstance(decision, InitialWeekPlanningBlocked)
            else list(blockers)
        ),
    }


__all__ = [
    "InitialWeekPlannerModelClient",
    "ProgramAgentV2PlannerError",
    "ProgramAgentV2PlannerBlockedError",
    "ProgramAgentV2PlannerValidationError",
    "ProgramAgentV2PlannerTransportError",
    "ProgramAgentV2ModelUnavailableError",
    "validate_initial_week_planning_decision",
    "generate_initial_week_planning_decision",
    "generate_initial_week_planning_decision_from_artifacts",
    "preview_initial_week_planning",
    "format_pydantic_validation_issues",
    "InitialWeekPlannerInput",
    "build_initial_week_planner_input",
    "initial_week_planner_input_to_prompt_dict",
]
