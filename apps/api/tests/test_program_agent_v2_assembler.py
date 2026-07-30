"""Program Agent V2 Step 7 — deterministic Week 1 assembly tests."""

from __future__ import annotations

import inspect
import json
import os
import subprocess
import sys
import unittest
from pathlib import Path
from typing import Any

from pydantic import ValidationError

from app.services.program_agent_v2_assembler import (
    ProgramAgentV2AssemblyCandidateError,
    ProgramAgentV2AssemblyContractError,
    ProgramAgentV2AssemblyInputMismatchError,
    assemble_initial_week_proposal,
    assembled_initial_week_to_dict,
    normalize_pain_trigger_token,
    preview_assembled_initial_week,
    validate_assembled_initial_week,
)
from app.services.program_agent_v2_assembly_contracts import (
    AssembledInitialWeek,
    SelectedExerciseProvenance,
)
from app.services.program_agent_v2_candidates import build_split_candidate_bundle
from app.services.program_agent_v2_context import build_program_agent_v2_context
from app.services.program_agent_v2_contracts import ProposedExerciseSlot
from app.services.program_agent_v2_exercise_catalog import get_v2_exercise
from app.services.program_agent_v2_planner_contracts import (
    InitialWeekPlanningDecision,
    PlannerSlotAction,
    parse_program_agent_v2_planning_output,
)
from app.services.program_agent_v2_planner_prompt import (
    build_initial_week_planner_input,
)
from app.services.program_agent_v2_schedule import schedule_initial_week
from app.services.program_agent_v2_split_selection import select_initial_split
from app.services.program_agent_v2_splits import get_split_skeleton
from app.services.program_agent_v2_taxonomy import (
    JacobRepRange,
    PainTriggerTag,
    ProgramRoleId,
    SplitId,
    role_rep_range,
)

_CASES = (
    Path(__file__).resolve().parent
    / "fixtures"
    / "program_agent_v2_assembly_cases.json"
)
_SUPPORTED_EXPECT = frozenset(
    {
        "selected_split_id",
        "workout_count",
        "week_number",
        "all_sets",
        "all_effort",
        "no_omitted_slots",
        "slot_counts",
        "multi_role_uses_alternate_role",
        "has_lower_rank_warning",
        "raises",
        "tamper",
        "validation_issue_contains",
        "unknown_duration",
        "estimated_minutes",
        "pain_trigger_format",
        "aggregates_selected_candidate_warning",
        "excludes_unselected_candidate_warning",
        "weekday_minutes",
    }
)

_DAY_MAP = {
    1: ["wed"],
    2: ["mon", "thu"],
    3: ["mon", "wed", "fri"],
    4: ["mon", "tue", "thu", "fri"],
    5: ["mon", "tue", "wed", "fri", "sat"],
    6: ["mon", "tue", "wed", "thu", "fri", "sat"],
}


def _snapshot(
    *,
    days: int = 1,
    training_days: list[str] | None = None,
    session_minutes: int | None = 60,
    extra: dict | None = None,
) -> dict:
    days_list = training_days or _DAY_MAP[days]
    intake: dict[str, Any] = {
        "primary_goal": "build_muscle",
        "experience_level": "one_to_three_years",
        "training_days": days_list,
        "equipment": ["full_commercial_gym"],
        "extra": {"days_per_week": str(days), **(extra or {})},
    }
    if session_minutes is not None:
        intake["time_per_session"] = session_minutes
    else:
        intake["time_per_session"] = None
    return {
        "intake": intake,
        "profile": {},
        "activity": {},
        "lifts": [],
        "client_constraints": {},
    }


def _stack(
    *,
    days: int = 1,
    training_days: list[str] | None = None,
    session_minutes: int | None = 60,
    extra: dict | None = None,
    preserve_schedule_minutes: bool = False,
):
    context = build_program_agent_v2_context(
        _snapshot(
            days=days,
            training_days=training_days,
            session_minutes=session_minutes,
            extra=extra,
        )
    )
    if session_minutes is None:
        context = context.model_copy(
            update={
                "data_quality": context.data_quality.model_copy(
                    update={
                        "missing_fields": tuple(
                            dict.fromkeys(
                                list(context.data_quality.missing_fields or [])
                                + ["session_minutes"]
                            )
                        ),
                        "defaulted_fields": tuple(
                            f
                            for f in (context.data_quality.defaulted_fields or [])
                            if f not in {"session_minutes", "session_length"}
                        ),
                    }
                )
            }
        )
    split_selection = select_initial_split(context)
    split = get_split_skeleton(split_selection.split_id)
    schedule = schedule_initial_week(context, split)
    if session_minutes is not None and not preserve_schedule_minutes:
        schedule = schedule.model_copy(
            update={
                "workouts": tuple(
                    w.model_copy(update={"available_minutes": session_minutes})
                    for w in schedule.workouts
                ),
                "requires_coach_review": False,
                "review_reasons": (),
            }
        )
    candidate_bundle = build_split_candidate_bundle(
        context,
        split,
        session_minutes_by_workout_id={
            w.workout_id: w.available_minutes for w in schedule.workouts
        },
    )
    planner_input = build_initial_week_planner_input(
        context, split_selection, schedule, split, candidate_bundle
    )
    return context, split_selection, split, schedule, candidate_bundle, planner_input


def _alt_candidate(planner_input, workout_idx: int = 0, slot_idx: int = 0):
    slot = planner_input.workouts[workout_idx].eligible_slots[slot_idx]
    role_set = next(
        rs for rs in slot.role_candidate_sets if rs.role_id == slot.default_role_id
    )
    if len(role_set.candidates) < 2:
        raise unittest.SkipTest("need >=2 candidates for substitution")
    return role_set.candidates[0], role_set.candidates[1]


def _tamper_assembled(assembled, *, tamper: str, stack, decision):
    """Return a mutated AssembledInitialWeek for validation failure tests."""
    context, _sel, split, schedule, candidate_bundle, planner_input = stack
    first_workout = assembled.proposal.week.workouts[0]
    first_ex = first_workout.exercises[0]
    first_prov = assembled.provenance.selected_exercises[0]
    top, second = _alt_candidate(planner_input)

    if tamper == "proposal_substitute_candidate":
        alt_id = second.exercise_id if first_ex.exercise_id == top.exercise_id else top.exercise_id
        bad_ex = first_ex.model_copy(update={"exercise_id": alt_id})
        bad_workout = first_workout.model_copy(
            update={"exercises": (bad_ex, *first_workout.exercises[1:])}
        )
        bad_week = assembled.proposal.week.model_copy(
            update={"workouts": (bad_workout, *assembled.proposal.week.workouts[1:])}
        )
        bad_proposal = assembled.proposal.model_copy(update={"week": bad_week})
        return AssembledInitialWeek.model_construct(
            schema_version=assembled.schema_version,
            status=assembled.status,
            proposal=bad_proposal,
            provenance=assembled.provenance,
            upstream_requires_coach_review=assembled.upstream_requires_coach_review,
            upstream_review_reasons=assembled.upstream_review_reasons,
            assembly_warnings=assembled.assembly_warnings,
        )

    if tamper == "provenance_substitute_candidate":
        alt_id = second.exercise_id if first_prov.exercise_id == top.exercise_id else top.exercise_id
        alt_ex = get_v2_exercise(alt_id)
        alt_cand = second if alt_id == second.exercise_id else top
        bad_prov = first_prov.model_copy(
            update={
                "exercise_id": alt_id,
                "resolved_exercise_name": alt_ex.name,
                "candidate_rank": alt_cand.rank,
                "candidate_score": alt_cand.score,
            }
        )
        provenance = assembled.provenance.model_copy(
            update={
                "selected_exercises": (bad_prov, *assembled.provenance.selected_exercises[1:])
            }
        )
        return AssembledInitialWeek.model_construct(
            schema_version=assembled.schema_version,
            status=assembled.status,
            proposal=assembled.proposal,
            provenance=provenance,
            upstream_requires_coach_review=assembled.upstream_requires_coach_review,
            upstream_review_reasons=assembled.upstream_review_reasons,
            assembly_warnings=assembled.assembly_warnings,
        )

    if tamper == "provenance_role_mismatch":
        other_role = (
            ProgramRoleId.SECONDARY_HORIZONTAL_PRESS
            if first_prov.role_id != ProgramRoleId.SECONDARY_HORIZONTAL_PRESS
            else ProgramRoleId.PRIMARY_HORIZONTAL_PRESS
        )
        bad_prov = first_prov.model_copy(update={"role_id": other_role})
        provenance = assembled.provenance.model_copy(
            update={
                "selected_exercises": (bad_prov, *assembled.provenance.selected_exercises[1:])
            }
        )
        return AssembledInitialWeek.model_construct(
            schema_version=assembled.schema_version,
            status=assembled.status,
            proposal=assembled.proposal,
            provenance=provenance,
            upstream_requires_coach_review=assembled.upstream_requires_coach_review,
            upstream_review_reasons=assembled.upstream_review_reasons,
            assembly_warnings=assembled.assembly_warnings,
        )

    if tamper == "provenance_slot_order_mismatch":
        bad_prov = first_prov.model_copy(update={"slot_order": first_prov.slot_order + 3})
        provenance = assembled.provenance.model_copy(
            update={
                "selected_exercises": (bad_prov, *assembled.provenance.selected_exercises[1:])
            }
        )
        return AssembledInitialWeek.model_construct(
            schema_version=assembled.schema_version,
            status=assembled.status,
            proposal=assembled.proposal,
            provenance=provenance,
            upstream_requires_coach_review=assembled.upstream_requires_coach_review,
            upstream_review_reasons=assembled.upstream_review_reasons,
            assembly_warnings=assembled.assembly_warnings,
        )

    if tamper == "provenance_required_mismatch":
        bad_prov = first_prov.model_copy(update={"required": not first_prov.required})
        provenance = assembled.provenance.model_copy(
            update={
                "selected_exercises": (bad_prov, *assembled.provenance.selected_exercises[1:])
            }
        )
        return AssembledInitialWeek.model_construct(
            schema_version=assembled.schema_version,
            status=assembled.status,
            proposal=assembled.proposal,
            provenance=provenance,
            upstream_requires_coach_review=assembled.upstream_requires_coach_review,
            upstream_review_reasons=assembled.upstream_review_reasons,
            assembly_warnings=assembled.assembly_warnings,
        )

    if tamper == "provenance_weekday_mismatch":
        from app.services.program_agent_v2_contracts import WeekdaySlug

        other = (
            WeekdaySlug.FRI
            if first_prov.preferred_weekday != WeekdaySlug.FRI
            else WeekdaySlug.MON
        )
        bad_prov = first_prov.model_copy(update={"preferred_weekday": other})
        provenance = assembled.provenance.model_copy(
            update={
                "selected_exercises": (bad_prov, *assembled.provenance.selected_exercises[1:])
            }
        )
        return AssembledInitialWeek.model_construct(
            schema_version=assembled.schema_version,
            status=assembled.status,
            proposal=assembled.proposal,
            provenance=provenance,
            upstream_requires_coach_review=assembled.upstream_requires_coach_review,
            upstream_review_reasons=assembled.upstream_review_reasons,
            assembly_warnings=assembled.assembly_warnings,
        )

    if tamper == "orphan_proposal_exercise":
        # Drop matching provenance for first exercise.
        provenance = assembled.provenance.model_copy(
            update={
                "selected_exercises": assembled.provenance.selected_exercises[1:],
                "included_slot_ids": assembled.provenance.included_slot_ids[1:],
            }
        )
        return AssembledInitialWeek.model_construct(
            schema_version=assembled.schema_version,
            status=assembled.status,
            proposal=assembled.proposal,
            provenance=provenance,
            upstream_requires_coach_review=assembled.upstream_requires_coach_review,
            upstream_review_reasons=assembled.upstream_review_reasons,
            assembly_warnings=assembled.assembly_warnings,
        )

    if tamper == "orphan_provenance_record":
        bad_workout = first_workout.model_copy(
            update={"exercises": first_workout.exercises[1:]}
        )
        # Keep at least one exercise for ProposedWorkout min_length.
        if not bad_workout.exercises:
            raise unittest.SkipTest("need multiple exercises for orphan provenance")
        # Renumber orders
        renumbered = tuple(
            e.model_copy(update={"order": i + 1})
            for i, e in enumerate(bad_workout.exercises)
        )
        bad_workout = bad_workout.model_copy(update={"exercises": renumbered})
        bad_week = assembled.proposal.week.model_copy(
            update={"workouts": (bad_workout, *assembled.proposal.week.workouts[1:])}
        )
        bad_proposal = assembled.proposal.model_copy(update={"week": bad_week})
        return AssembledInitialWeek.model_construct(
            schema_version=assembled.schema_version,
            status=assembled.status,
            proposal=bad_proposal,
            provenance=assembled.provenance,
            upstream_requires_coach_review=assembled.upstream_requires_coach_review,
            upstream_review_reasons=assembled.upstream_review_reasons,
            assembly_warnings=assembled.assembly_warnings,
        )

    if tamper == "candidate_rank_mismatch":
        bad_prov = first_prov.model_copy(update={"candidate_rank": first_prov.candidate_rank + 7})
        provenance = assembled.provenance.model_copy(
            update={
                "selected_exercises": (bad_prov, *assembled.provenance.selected_exercises[1:])
            }
        )
        return AssembledInitialWeek.model_construct(
            schema_version=assembled.schema_version,
            status=assembled.status,
            proposal=assembled.proposal,
            provenance=provenance,
            upstream_requires_coach_review=assembled.upstream_requires_coach_review,
            upstream_review_reasons=assembled.upstream_review_reasons,
            assembly_warnings=assembled.assembly_warnings,
        )

    if tamper == "candidate_score_mismatch":
        bad_prov = first_prov.model_copy(update={"candidate_score": first_prov.candidate_score - 11})
        provenance = assembled.provenance.model_copy(
            update={
                "selected_exercises": (bad_prov, *assembled.provenance.selected_exercises[1:])
            }
        )
        return AssembledInitialWeek.model_construct(
            schema_version=assembled.schema_version,
            status=assembled.status,
            proposal=assembled.proposal,
            provenance=provenance,
            upstream_requires_coach_review=assembled.upstream_requires_coach_review,
            assembly_warnings=assembled.assembly_warnings,
            upstream_review_reasons=assembled.upstream_review_reasons,
        )

    if tamper == "proposal_exercise_order_mismatch":
        if len(first_workout.exercises) < 2:
            raise unittest.SkipTest("need >=2 exercises for order swap")
        swapped = (first_workout.exercises[1], first_workout.exercises[0], *first_workout.exercises[2:])
        renumbered = tuple(e.model_copy(update={"order": i + 1}) for i, e in enumerate(swapped))
        bad_workout = first_workout.model_copy(update={"exercises": renumbered})
        bad_week = assembled.proposal.week.model_copy(
            update={"workouts": (bad_workout, *assembled.proposal.week.workouts[1:])}
        )
        bad_proposal = assembled.proposal.model_copy(update={"week": bad_week})
        return AssembledInitialWeek.model_construct(
            schema_version=assembled.schema_version,
            status=assembled.status,
            proposal=bad_proposal,
            provenance=assembled.provenance,
            upstream_requires_coach_review=assembled.upstream_requires_coach_review,
            upstream_review_reasons=assembled.upstream_review_reasons,
            assembly_warnings=assembled.assembly_warnings,
        )

    raise AssertionError(f"unknown tamper: {tamper}")


def _rank1_decision(planner_input) -> dict[str, Any]:
    """Include every slot (all slots are required) at its default role, rank 1."""
    workouts = []
    for workout in planner_input.workouts:
        slots = []
        for slot in workout.eligible_slots:
            role_set = next(
                rs for rs in slot.role_candidate_sets if rs.role_id == slot.default_role_id
            )
            top = role_set.candidates[0]
            slots.append(
                {
                    "slot_id": slot.slot_id,
                    "action": "include",
                    "selected_role_id": slot.default_role_id.value,
                    "selected_exercise_id": top.exercise_id,
                    "selection_reason": "Top ranked candidate.",
                }
            )
        workouts.append(
            {
                "workout_id": workout.workout_id,
                "day_index": workout.day_index,
                "preferred_weekday": workout.preferred_weekday.value,
                "slots": slots,
            }
        )
    return {
        "schema_version": "program_agent_v2_plan_decision_v1",
        "mode": "initial_week",
        "status": "planned",
        "split_id": planner_input.split_selection.split_id.value,
        "program_name": "Week 1 Assembly Plan",
        "planning_summary": "Deterministic assembly test decision.",
        "workouts": workouts,
        "assumptions": ["Assembled under Jacob protocol."],
        "warnings": [],
    }


def _decision_from_kind(kind: str | None, planner_input) -> InitialWeekPlanningDecision:
    if kind in (None, "rank1"):
        payload = _rank1_decision(planner_input)
    elif kind == "multi_role_alternate":
        # Select a non-default allowed role on a multi-role (required) slot.
        payload = _rank1_decision(planner_input)
        workout = planner_input.workouts[0]
        multi = next(
            s for s in workout.eligible_slots if len(s.allowed_role_ids) > 1
        )
        role = multi.allowed_role_ids[-1]
        role_set = next(rs for rs in multi.role_candidate_sets if rs.role_id == role)
        if not role_set.candidates:
            raise unittest.SkipTest("no candidates for alternate role")
        for slot in payload["workouts"][0]["slots"]:
            if slot["slot_id"] == multi.slot_id:
                slot["action"] = "include"
                slot["selected_role_id"] = role.value
                slot["selected_exercise_id"] = role_set.candidates[0].exercise_id
                slot["selection_reason"] = "Alternate allowed role for priority."
    elif kind == "omit_any_slot":
        # Invalid under the current skeletons: every slot is required.
        payload = _rank1_decision(planner_input)
        slot = payload["workouts"][0]["slots"][-1]
        slot["action"] = "omit"
        slot["selected_role_id"] = None
        slot["selected_exercise_id"] = None
        slot["selection_reason"] = "Attempted omission (invalid: slot is required)."
    elif kind == "lower_ranked_first_slot":
        payload = _rank1_decision(planner_input)
        slot = planner_input.workouts[0].eligible_slots[0]
        role_set = slot.role_candidate_sets[0]
        if len(role_set.candidates) < 2:
            raise unittest.SkipTest("need >=2 candidates")
        payload["workouts"][0]["slots"][0]["selected_exercise_id"] = (
            role_set.candidates[1].exercise_id
        )
        payload["workouts"][0]["slots"][0][
            "selection_reason"
        ] = "Client-specific lower-ranked choice."
    elif kind == "invented_exercise":
        payload = _rank1_decision(planner_input)
        payload["workouts"][0]["slots"][0][
            "selected_exercise_id"
        ] = "totally_invented_move_xyz"
    else:
        raise AssertionError(f"unknown decision kind: {kind}")
    return parse_program_agent_v2_planning_output(payload)


def _assemble_from_stack(stack, decision: InitialWeekPlanningDecision):
    context, split_selection, split, schedule, candidate_bundle, _ = stack
    return assemble_initial_week_proposal(
        context=context,
        split_selection=split_selection,
        split=split,
        schedule=schedule,
        candidate_bundle=candidate_bundle,
        decision=decision,
    )


class ProgramAgentV2AssemblerTests(unittest.TestCase):
    def test_valid_five_day_assembles(self):
        stack = _stack(days=5, session_minutes=60)
        decision = _decision_from_kind("rank1", stack[-1])
        assembled = _assemble_from_stack(stack, decision)
        self.assertEqual(assembled.status, "assembled")
        self.assertEqual(assembled.proposal.split.split_id, SplitId.PPL_UPPER_LOWER_5)
        self.assertEqual(len(assembled.proposal.week.workouts), 5)

    def test_default_splits_1_through_6_assemble(self):
        for days in range(1, 7):
            with self.subTest(days=days):
                stack = _stack(days=days, session_minutes=75 if days == 1 else 60)
                decision = _decision_from_kind("rank1", stack[-1])
                assembled = _assemble_from_stack(stack, decision)
                self.assertEqual(len(assembled.proposal.week.workouts), days)

    def test_arnold_six_day_assembles(self):
        stack = _stack(
            days=6,
            extra={
                "current_split": "arnold",
                "split_change_preference": "keep_exactly",
            },
        )
        decision = _decision_from_kind("rank1", stack[-1])
        assembled = _assemble_from_stack(stack, decision)
        self.assertEqual(assembled.proposal.split.split_id, SplitId.ARNOLD_6)

    def test_program_name_and_summary_from_decision(self):
        stack = _stack(days=1)
        decision = _decision_from_kind(None, stack[-1])
        assembled = _assemble_from_stack(stack, decision)
        self.assertEqual(assembled.proposal.program_name, decision.program_name)
        self.assertEqual(assembled.proposal.summary, decision.planning_summary)

    def test_workout_order_and_weekdays_match(self):
        stack = _stack(days=3)
        _, _, split, schedule, _, planner_input = stack
        decision = _decision_from_kind(None, planner_input)
        assembled = _assemble_from_stack(stack, decision)
        for workout, skeleton, scheduled in zip(
            assembled.proposal.week.workouts,
            split.workouts,
            schedule.workouts,
            strict=True,
        ):
            self.assertEqual(workout.workout_id, skeleton.workout_id)
            self.assertEqual(workout.day_index, skeleton.day_index)
            self.assertEqual(workout.preferred_weekday, scheduled.preferred_weekday)

    def test_all_slots_included_no_omissions(self):
        stack = _stack(days=1, session_minutes=75)
        decision = _decision_from_kind("rank1", stack[-1])
        assembled = _assemble_from_stack(stack, decision)
        self.assertEqual(assembled.provenance.omitted_slot_ids, ())
        for workout, skeleton in zip(
            assembled.proposal.week.workouts, stack[2].workouts, strict=True
        ):
            self.assertEqual(
                [e.slot_id for e in workout.exercises],
                [s.slot_id for s in skeleton.slots],
            )

    def test_omitting_any_slot_rejected(self):
        stack = _stack(days=1, session_minutes=75)
        decision = _decision_from_kind("omit_any_slot", stack[-1])
        with self.assertRaises(ProgramAgentV2AssemblyInputMismatchError) as ctx:
            _assemble_from_stack(stack, decision)
        self.assertTrue(
            any("required slot omitted" in i for i in ctx.exception.issues)
        )

    def test_multi_role_slot_uses_selected_role(self):
        stack = _stack(days=1, session_minutes=75)
        decision = _decision_from_kind("multi_role_alternate", stack[-1])
        assembled = _assemble_from_stack(stack, decision)
        multi_slot = next(
            s for s in stack[2].workouts[0].slots if len(s.allowed_role_ids) > 1
        )
        prov = next(
            e
            for e in assembled.provenance.selected_exercises
            if e.workout_id == stack[2].workouts[0].workout_id
            and e.slot_id == multi_slot.slot_id
        )
        self.assertTrue(prov.required)
        self.assertNotEqual(prov.role_id, multi_slot.default_role_id)
        self.assertIn(prov.role_id, multi_slot.allowed_role_ids)

    def test_exercise_ids_resolve_and_names_match_catalog(self):
        stack = _stack(days=1)
        decision = _decision_from_kind(None, stack[-1])
        assembled = _assemble_from_stack(stack, decision)
        for item in assembled.provenance.selected_exercises:
            ex = get_v2_exercise(item.exercise_id)
            self.assertEqual(item.resolved_exercise_name, ex.name)

    def test_jacob_protocol_sets_reps_effort(self):
        stack = _stack(days=1, session_minutes=60)
        decision = _decision_from_kind(None, stack[-1])
        assembled = _assemble_from_stack(stack, decision)
        for workout in assembled.proposal.week.workouts:
            for exercise in workout.exercises:
                self.assertEqual(exercise.sets, 2)
                self.assertEqual(exercise.effort, "failure")
                self.assertEqual(exercise.rep_range, role_rep_range(exercise.role_id))
                high = int(exercise.rep_range.value.split("-")[-1])
                self.assertLessEqual(high, 10)

    def test_primary_secondary_accessory_small_muscle_ranges(self):
        stack = _stack(days=5, session_minutes=60)
        decision = _decision_from_kind(None, stack[-1])
        assembled = _assemble_from_stack(stack, decision)
        seen = {e.role_id: e.rep_range for w in assembled.proposal.week.workouts for e in w.exercises}
        # Spot-check known role classes present in 5-day split.
        if ProgramRoleId.PRIMARY_HORIZONTAL_PRESS in seen:
            self.assertEqual(seen[ProgramRoleId.PRIMARY_HORIZONTAL_PRESS], JacobRepRange.COMPOUND)
        if ProgramRoleId.SECONDARY_VERTICAL_PRESS in seen:
            self.assertEqual(seen[ProgramRoleId.SECONDARY_VERTICAL_PRESS], JacobRepRange.ACCESSORY)
        if ProgramRoleId.LATERAL_DELT_ISOLATION in seen:
            self.assertEqual(
                seen[ProgramRoleId.LATERAL_DELT_ISOLATION], JacobRepRange.SMALL_MUSCLE
            )

    def test_invalid_decision_raises_input_mismatch(self):
        stack = _stack(days=1)
        decision = _decision_from_kind("invented_exercise", stack[-1])
        with self.assertRaises(ProgramAgentV2AssemblyInputMismatchError) as ctx:
            _assemble_from_stack(stack, decision)
        self.assertTrue(ctx.exception.issues)

    def test_wrong_split_selection_raises(self):
        stack = _stack(days=3)
        decision = _decision_from_kind(None, stack[-1])
        context, split_selection, split, schedule, candidate_bundle, _ = stack
        bad_selection = split_selection.model_copy(update={"split_id": SplitId.PPL_6})
        with self.assertRaises(ProgramAgentV2AssemblyInputMismatchError):
            assemble_initial_week_proposal(
                context=context,
                split_selection=bad_selection,
                split=split,
                schedule=schedule,
                candidate_bundle=candidate_bundle,
                decision=decision,
            )

    def test_blocked_candidate_bundle_cannot_assemble(self):
        context = build_program_agent_v2_context(
            _snapshot(days=1, extra={}, session_minutes=60)
        )
        # Rebuild with resistance bands to force blocked bundle while keeping a
        # decision from a full-gym stack.
        good = _stack(days=1)
        decision = _decision_from_kind(None, good[-1])
        weak = build_program_agent_v2_context(
            {
                "intake": {
                    "primary_goal": "build_muscle",
                    "experience_level": "one_to_three_years",
                    "training_days": ["wed"],
                    "time_per_session": 60,
                    "equipment": ["resistance_band"],
                    "extra": {"days_per_week": "1"},
                },
                "profile": {},
                "activity": {},
                "lifts": [],
                "client_constraints": {},
            }
        )
        split_selection = select_initial_split(weak)
        split = get_split_skeleton(split_selection.split_id)
        schedule = schedule_initial_week(weak, split)
        bundle = build_split_candidate_bundle(
            weak,
            split,
            session_minutes_by_workout_id={
                w.workout_id: w.available_minutes for w in schedule.workouts
            },
        )
        self.assertEqual(bundle.status, "blocked")
        with self.assertRaises(ProgramAgentV2AssemblyInputMismatchError):
            assemble_initial_week_proposal(
                context=weak,
                split_selection=split_selection,
                split=split,
                schedule=schedule,
                candidate_bundle=bundle,
                decision=decision,
            )

    def test_exercise_outside_candidate_set_rejected(self):
        stack = _stack(days=1)
        decision = _decision_from_kind(None, stack[-1])
        # Swap first exercise to a valid V2 id unlikely in squat candidates.
        workout = decision.workouts[0]
        bad_slot = workout.slots[0].model_copy(
            update={"selected_exercise_id": "cable_lateral_raise"}
        )
        decision = decision.model_copy(
            update={
                "workouts": (
                    workout.model_copy(
                        update={"slots": (bad_slot, *workout.slots[1:])}
                    ),
                )
            }
        )
        with self.assertRaises(
            (ProgramAgentV2AssemblyInputMismatchError, ProgramAgentV2AssemblyCandidateError)
        ):
            _assemble_from_stack(stack, decision)

    def test_pain_trigger_conflict_rejected(self):
        stack = _stack(days=1, session_minutes=60)
        decision = _decision_from_kind(None, stack[-1])
        context, split_selection, split, schedule, candidate_bundle, _ = stack
        first = decision.workouts[0].slots[0]
        ex = get_v2_exercise(first.selected_exercise_id)
        if not ex.pain_trigger_tags:
            self.skipTest("selected exercise has no pain trigger tags")
        trigger = next(iter(ex.pain_trigger_tags)).value
        limitations = context.client.limitations.model_copy(
            update={
                "pain_flags": ["knee"],
                "pain_triggers": {"knee": [trigger]},
            }
        )
        context = context.model_copy(
            update={
                "client": context.client.model_copy(update={"limitations": limitations})
            }
        )
        with self.assertRaises(ProgramAgentV2AssemblyCandidateError) as ctx:
            assemble_initial_week_proposal(
                context=context,
                split_selection=split_selection,
                split=split,
                schedule=schedule,
                candidate_bundle=candidate_bundle,
                decision=decision,
            )
        self.assertTrue(any("pain-trigger conflict" in i for i in ctx.exception.issues))

    def test_generic_other_pain_trigger_assembles_with_slot_review_flags(self):
        stack = _stack(
            days=6,
            session_minutes=60,
            extra={
                "current_split": "arnold",
                "pain_flags": ["shoulder"],
                "pain_triggers": {"shoulder": ["other"]},
            },
        )
        decision = _decision_from_kind(None, stack[-1])

        assembled = _assemble_from_stack(stack, decision)

        self.assertTrue(assembled.proposal.requires_coach_review)
        self.assertIn(
            "pain: missing movement-trigger detail",
            assembled.proposal.review_reasons,
        )
        self.assertTrue(
            any(
                reason.startswith("candidate_warning: ")
                and "/saa_lateral_delt/" in reason
                and "pain_region_overlap: shoulder" in reason
                for reason in assembled.proposal.review_reasons
            )
        )
        self.assertTrue(
            any(
                reason.startswith("candidate_warning: ")
                and "/sab_lateral_delt/" in reason
                and "pain_region_overlap: shoulder" in reason
                for reason in assembled.proposal.review_reasons
            )
        )

    def test_lower_ranked_generates_assembly_warning(self):
        stack = _stack(days=1, session_minutes=60)
        decision = _decision_from_kind("lower_ranked_first_slot", stack[-1])
        assembled = _assemble_from_stack(stack, decision)
        self.assertTrue(
            any("lower-ranked candidate selected" in w for w in assembled.assembly_warnings)
        )

    def test_rank_one_no_lower_rank_warning(self):
        stack = _stack(days=1, session_minutes=60)
        decision = _decision_from_kind(None, stack[-1])
        assembled = _assemble_from_stack(stack, decision)
        self.assertFalse(
            any("lower-ranked candidate selected" in w for w in assembled.assembly_warnings)
        )

    def test_provenance_rank_and_score_match_step5(self):
        stack = _stack(days=1)
        decision = _decision_from_kind(None, stack[-1])
        assembled = _assemble_from_stack(stack, decision)
        issues = validate_assembled_initial_week(
            assembled,
            context=stack[0],
            split=stack[2],
            schedule=stack[3],
            candidate_bundle=stack[4],
            decision=decision,
        )
        self.assertEqual(issues, [])

    def test_assumptions_separate_from_review_reasons(self):
        stack = _stack(days=1)
        decision = _decision_from_kind(None, stack[-1])
        assembled = _assemble_from_stack(stack, decision)
        self.assertEqual(
            assembled.provenance.assumptions, tuple(decision.assumptions)
        )
        for assumption in decision.assumptions:
            self.assertNotIn(assumption, assembled.upstream_review_reasons)

    def test_split_and_schedule_review_aggregated(self):
        stack = _stack(days=1)
        decision = _decision_from_kind(None, stack[-1])
        context, split_selection, split, schedule, candidate_bundle, _ = stack
        split_selection = split_selection.model_copy(
            update={
                "requires_coach_review": True,
                "review_reasons": ("split: test review",),
            }
        )
        schedule = schedule.model_copy(
            update={
                "requires_coach_review": True,
                "review_reasons": ("schedule: test review",),
            }
        )
        assembled = assemble_initial_week_proposal(
            context=context,
            split_selection=split_selection,
            split=split,
            schedule=schedule,
            candidate_bundle=candidate_bundle,
            decision=decision,
        )
        self.assertIn("split: test review", assembled.upstream_review_reasons)
        self.assertIn("schedule: test review", assembled.upstream_review_reasons)
        self.assertTrue(assembled.upstream_requires_coach_review)

    def test_json_dumps_and_determinism(self):
        stack = _stack(days=3)
        decision = _decision_from_kind(None, stack[-1])
        a = assembled_initial_week_to_dict(_assemble_from_stack(stack, decision))
        b = assembled_initial_week_to_dict(_assemble_from_stack(stack, decision))
        json.dumps(a)
        self.assertEqual(json.dumps(a, sort_keys=True), json.dumps(b, sort_keys=True))

    def test_hashseed_determinism(self):
        script = (
            "import json,sys;"
            "from app.services.program_agent_v2_context import build_program_agent_v2_context;"
            "sys.path.insert(0,'apps/api');"
        )
        # Run via module path already on PYTHONPATH in subprocess env.
        code = r"""
import json
from tests.test_program_agent_v2_assembler import _stack, _decision_from_kind, _assemble_from_stack, assembled_initial_week_to_dict
stack=_stack(days=2)
decision=_decision_from_kind(None, stack[-1])
print(json.dumps(assembled_initial_week_to_dict(_assemble_from_stack(stack, decision)), sort_keys=True))
"""
        env_base = {
            **os.environ,
            "PYTHONPATH": str(Path(__file__).resolve().parents[1]),
        }
        outs = []
        for seed in ("0", "1"):
            env = {**env_base, "PYTHONHASHSEED": seed}
            proc = subprocess.run(
                [sys.executable, "-c", code],
                check=True,
                capture_output=True,
                text=True,
                env=env,
                cwd=str(Path(__file__).resolve().parents[2].parent),
            )
            outs.append(proc.stdout.strip())
        self.assertEqual(outs[0], outs[1])

    def test_core_assembler_has_no_model_client_param(self):
        params = inspect.signature(assemble_initial_week_proposal).parameters
        self.assertNotIn("model_client", params)

    def test_no_forbidden_imports(self):
        root = Path(__file__).resolve().parents[1] / "app" / "services"
        for name in (
            "program_agent_v2_assembler.py",
            "program_agent_v2_assembly_contracts.py",
        ):
            text = (root / name).read_text(encoding="utf-8")
            for needle in (
                "openai",
                "generate_structured",
                "from app.data import exercise_catalog",
                "supabase",
                "APIRouter",
                "coaching_programs",
            ):
                self.assertNotIn(needle, text)

    def test_preview_no_persistence_and_blocked_path(self):
        class Rank1:
            def generate_structured(self, **kwargs):
                from app.services.program_agent_v2_planner_prompt import (
                    InitialWeekPlannerInput,
                )

                pin = InitialWeekPlannerInput.model_validate(kwargs["input_payload"])
                return _rank1_decision(pin)

        preview = preview_assembled_initial_week(
            _snapshot(days=1, session_minutes=60), model_client=Rank1()
        )
        self.assertEqual(preview["status"], "assembled")
        self.assertIsNotNone(preview["assembled"])
        self.assertNotIn("raw_snapshot", preview)

        blocked = preview_assembled_initial_week(
            {
                "intake": {
                    "primary_goal": "build_muscle",
                    "experience_level": "one_to_three_years",
                    "training_days": ["wed"],
                    "time_per_session": 60,
                    "equipment": ["resistance_band"],
                    "extra": {"days_per_week": "1"},
                },
                "profile": {},
                "activity": {},
                "lifts": [],
                "client_constraints": {},
            },
            model_client=Rank1(),
        )
        self.assertEqual(blocked["status"], "blocked")
        self.assertIsNone(blocked["assembled"])

    def test_wrong_sets_effort_rep_range_fail_validation(self):
        stack = _stack(days=1)
        decision = _decision_from_kind(None, stack[-1])
        assembled = _assemble_from_stack(stack, decision)
        workout = assembled.proposal.week.workouts[0]
        bad_ex = workout.exercises[0]
        # Bypass ProposedExerciseSlot validators via model_construct.
        from app.services.program_agent_v2_contracts import ProposedExerciseSlot

        constructed = ProposedExerciseSlot.model_construct(
            slot_id=bad_ex.slot_id,
            order=bad_ex.order,
            role_id=bad_ex.role_id,
            exercise_id=bad_ex.exercise_id,
            sets=3,
            rep_range=JacobRepRange.SMALL_MUSCLE,
            effort="failure",
            selection_reason=bad_ex.selection_reason,
        )
        bad_workout = workout.model_copy(
            update={"exercises": (constructed, *workout.exercises[1:])}
        )
        bad_week = assembled.proposal.week.model_copy(
            update={"workouts": (bad_workout,)}
        )
        bad_proposal = assembled.proposal.model_copy(update={"week": bad_week})
        bad = AssembledInitialWeek.model_construct(
            schema_version=assembled.schema_version,
            status=assembled.status,
            proposal=bad_proposal,
            provenance=assembled.provenance,
            upstream_requires_coach_review=assembled.upstream_requires_coach_review,
            upstream_review_reasons=assembled.upstream_review_reasons,
            assembly_warnings=assembled.assembly_warnings,
        )
        issues = validate_assembled_initial_week(
            bad,
            context=stack[0],
            split=stack[2],
            schedule=stack[3],
            candidate_bundle=stack[4],
            decision=decision,
        )
        self.assertTrue(any("sets must be 2" in i for i in issues))
        self.assertTrue(any("rep_range mismatch" in i for i in issues))

    def test_week_one_only(self):
        stack = _stack(days=2)
        decision = _decision_from_kind(None, stack[-1])
        assembled = _assemble_from_stack(stack, decision)
        self.assertEqual(assembled.proposal.week.week_number, 1)
        dumped = assembled_initial_week_to_dict(assembled)
        self.assertNotIn("week_2", json.dumps(dumped))
        self.assertNotIn("future_weeks", json.dumps(dumped))

    def test_decision_proposal_provenance_binding(self):
        stack = _stack(days=1, session_minutes=60)
        decision = _decision_from_kind(None, stack[-1])
        assembled = _assemble_from_stack(stack, decision)
        included = [
            (w, s)
            for w in decision.workouts
            for s in w.slots
            if s.action == PlannerSlotAction.INCLUDE
        ]
        proposal_pairs = [
            (w, e) for w in assembled.proposal.week.workouts for e in w.exercises
        ]
        self.assertEqual(len(included), len(proposal_pairs))
        self.assertEqual(len(included), len(assembled.provenance.selected_exercises))
        for (d_w, d_s), (p_w, p_e), prov in zip(
            included, proposal_pairs, assembled.provenance.selected_exercises, strict=True
        ):
            self.assertEqual(p_w.workout_id, d_w.workout_id)
            self.assertEqual(p_e.slot_id, d_s.slot_id)
            self.assertEqual(p_e.exercise_id, d_s.selected_exercise_id)
            self.assertEqual(p_e.role_id, d_s.selected_role_id)
            self.assertEqual(prov.exercise_id, p_e.exercise_id)
            self.assertEqual(prov.role_id, d_s.selected_role_id)
            self.assertEqual(prov.selection_reason, d_s.selection_reason)

    def test_proposal_candidate_substitution_rejected(self):
        stack = _stack(days=1)
        decision = _decision_from_kind(None, stack[-1])
        assembled = _assemble_from_stack(stack, decision)
        bad = _tamper_assembled(
            assembled, tamper="proposal_substitute_candidate", stack=stack, decision=decision
        )
        issues = validate_assembled_initial_week(
            bad,
            context=stack[0],
            split=stack[2],
            schedule=stack[3],
            candidate_bundle=stack[4],
            decision=decision,
        )
        self.assertTrue(
            any("proposal exercise differs from planner decision" in i for i in issues)
        )

    def test_provenance_candidate_substitution_rejected(self):
        stack = _stack(days=1)
        decision = _decision_from_kind(None, stack[-1])
        assembled = _assemble_from_stack(stack, decision)
        bad = _tamper_assembled(
            assembled,
            tamper="provenance_substitute_candidate",
            stack=stack,
            decision=decision,
        )
        issues = validate_assembled_initial_week(
            bad,
            context=stack[0],
            split=stack[2],
            schedule=stack[3],
            candidate_bundle=stack[4],
            decision=decision,
        )
        self.assertTrue(
            any("provenance exercise differs from proposal" in i for i in issues)
        )

    def test_binding_tampers_each_relationship(self):
        stack = _stack(days=1, session_minutes=75)
        decision = _decision_from_kind(None, stack[-1])
        assembled = _assemble_from_stack(stack, decision)
        expected = {
            "proposal_substitute_candidate": "proposal exercise differs from planner decision",
            "provenance_substitute_candidate": "provenance exercise differs from proposal",
            "provenance_role_mismatch": "provenance role differs from planner decision",
            "provenance_slot_order_mismatch": "provenance slot_order mismatch",
            "provenance_required_mismatch": "provenance required flag mismatch",
            "provenance_weekday_mismatch": "provenance weekday mismatch",
            "orphan_proposal_exercise": "orphan proposal exercise",
            "orphan_provenance_record": "orphan provenance record",
            "candidate_rank_mismatch": "provenance rank mismatch",
            "candidate_score_mismatch": "provenance score mismatch",
            "proposal_exercise_order_mismatch": "proposal exercise order mismatch",
        }
        for tamper, needle in expected.items():
            with self.subTest(tamper=tamper):
                bad = _tamper_assembled(
                    assembled, tamper=tamper, stack=stack, decision=decision
                )
                issues = validate_assembled_initial_week(
                    bad,
                    context=stack[0],
                    split=stack[2],
                    schedule=stack[3],
                    candidate_bundle=stack[4],
                    decision=decision,
                )
                self.assertTrue(any(needle in i for i in issues), issues)

    def test_unknown_duration_remains_null(self):
        stack = _stack(days=1, session_minutes=None)
        decision = _decision_from_kind(None, stack[-1])
        assembled = _assemble_from_stack(stack, decision)
        for workout in assembled.proposal.week.workouts:
            self.assertIsNone(workout.estimated_minutes)
            self.assertNotEqual(workout.estimated_minutes, 15)
        self.assertIn("missing: session_minutes", assembled.upstream_review_reasons)
        self.assertTrue(
            any("session duration unknown" in w for w in assembled.assembly_warnings)
        )
        self.assertTrue(assembled.upstream_requires_coach_review)

    def test_known_and_weekday_specific_duration(self):
        stack = _stack(days=1, session_minutes=60)
        decision = _decision_from_kind(None, stack[-1])
        assembled = _assemble_from_stack(stack, decision)
        self.assertEqual(assembled.proposal.week.workouts[0].estimated_minutes, 60)

        stack2 = _stack(
            days=1,
            session_minutes=None,
            extra={"day_time_limits": {"wed": 75}},
            preserve_schedule_minutes=True,
        )
        # Ensure wed gets 75 from day limit.
        decision2 = _decision_from_kind(None, stack2[-1])
        assembled2 = _assemble_from_stack(stack2, decision2)
        self.assertEqual(assembled2.proposal.week.workouts[0].estimated_minutes, 75)

    def test_pain_trigger_formats_normalize(self):
        stack = _stack(days=1, session_minutes=60)
        decision = _decision_from_kind(None, stack[-1])
        context, split_selection, split, schedule, candidate_bundle, _ = stack
        # Find an exercise with overhead_pressing when possible; else use its first tag.
        first = next(
            s
            for w in decision.workouts
            for s in w.slots
            if s.action == PlannerSlotAction.INCLUDE
        )
        ex = get_v2_exercise(first.selected_exercise_id)
        if not ex.pain_trigger_tags or not ex.pain_region_tags:
            self.skipTest("no pain trigger/region tags")
        tag = next(iter(ex.pain_trigger_tags))
        region = next(iter(ex.pain_region_tags)).value
        formats = [
            tag.value,
            tag.value.replace("_", " ").title(),
            tag.value.replace("_", "-"),
            f" {tag.value} ",
        ]
        for raw in formats:
            with self.subTest(raw=raw):
                self.assertEqual(
                    normalize_pain_trigger_token(raw), tag.value
                )
                limitations = context.client.limitations.model_copy(
                    update={
                        "pain_flags": [region],
                        "pain_triggers": {region: [raw]},
                    }
                )
                ctx = context.model_copy(
                    update={
                        "client": context.client.model_copy(
                            update={"limitations": limitations}
                        )
                    }
                )
                with self.assertRaises(ProgramAgentV2AssemblyCandidateError) as err:
                    assemble_initial_week_proposal(
                        context=ctx,
                        split_selection=split_selection,
                        split=split,
                        schedule=schedule,
                        candidate_bundle=candidate_bundle,
                        decision=decision,
                    )
                self.assertTrue(
                    any("pain-trigger conflict" in i for i in err.exception.issues)
                )

    def test_noop_pain_flags_not_aggregated(self):
        stack = _stack(days=1)
        decision = _decision_from_kind(None, stack[-1])
        context, split_selection, split, schedule, candidate_bundle, _ = stack
        limitations = context.client.limitations.model_copy(
            update={"pain_flags": ["none", "no_pain", "no pain"], "pain_triggers": {}}
        )
        context = context.model_copy(
            update={
                "client": context.client.model_copy(update={"limitations": limitations})
            }
        )
        assembled = assemble_initial_week_proposal(
            context=context,
            split_selection=split_selection,
            split=split,
            schedule=schedule,
            candidate_bundle=candidate_bundle,
            decision=decision,
        )
        self.assertFalse(
            any(r.startswith("pain_flag:") for r in assembled.upstream_review_reasons)
        )

    def test_unselected_candidate_warnings_not_aggregated(self):
        stack = _stack(days=1, session_minutes=60)
        decision = _decision_from_kind(None, stack[-1])
        context, split_selection, split, schedule, candidate_bundle, planner_input = stack
        top, second = _alt_candidate(planner_input)
        # Inject review for unselected second candidate only.
        candidate_bundle = candidate_bundle.model_copy(
            update={
                "review_reasons": (
                    f"candidate_review: {second.exercise_id} unselected noise",
                    *candidate_bundle.review_reasons,
                )
            }
        )
        assembled = assemble_initial_week_proposal(
            context=context,
            split_selection=split_selection,
            split=split,
            schedule=schedule,
            candidate_bundle=candidate_bundle,
            decision=decision,
        )
        self.assertFalse(
            any(second.exercise_id in r for r in assembled.upstream_review_reasons)
        )
        self.assertEqual(top.exercise_id, decision.workouts[0].slots[0].selected_exercise_id)

    def test_selected_candidate_warning_aggregated(self):
        stack = _stack(days=1, session_minutes=60)
        decision = _decision_from_kind(None, stack[-1])
        context, split_selection, split, schedule, candidate_bundle, _ = stack
        first = decision.workouts[0].slots[0]
        # Mutate the selected RankedExerciseCandidate warnings via reconstruct of bundle
        # by assembling then checking injected candidate warning through review_reasons
        # on a copied candidate in the bundle is hard; instead inject selected warning
        # via requires_coach_review on the found candidate by rebuilding decision path.
        # Simpler: inject candidate_warning via post-check of aggregation using a
        # candidate that already has warnings, or patch selected candidate warnings.
        from app.services.program_agent_v2_candidates import RankedExerciseCandidate

        workouts = []
        for w in candidate_bundle.workouts:
            slots = []
            for s in w.slots:
                role_sets = []
                for rs in s.role_candidate_sets:
                    cands = []
                    for c in rs.candidates:
                        if c.exercise_id == first.selected_exercise_id:
                            cands.append(
                                c.model_copy(
                                    update={
                                        "warnings": ("selected candidate review note",),
                                        "requires_coach_review": True,
                                    }
                                )
                            )
                        else:
                            cands.append(c)
                    role_sets.append(rs.model_copy(update={"candidates": tuple(cands)}))
                slots.append(s.model_copy(update={"role_candidate_sets": tuple(role_sets)}))
            workouts.append(w.model_copy(update={"slots": tuple(slots)}))
        candidate_bundle = candidate_bundle.model_copy(update={"workouts": tuple(workouts)})
        assembled = assemble_initial_week_proposal(
            context=context,
            split_selection=split_selection,
            split=split,
            schedule=schedule,
            candidate_bundle=candidate_bundle,
            decision=decision,
        )
        self.assertTrue(
            any(
                "selected candidate review note" in r
                for r in assembled.upstream_review_reasons
            )
        )

    def test_frozen_proposal_mutation_defense(self):
        stack = _stack(days=1)
        decision = _decision_from_kind(None, stack[-1])
        assembled = _assemble_from_stack(stack, decision)
        with self.assertRaises((TypeError, ValidationError)):
            assembled.proposal.program_name = "mutated"
        with self.assertRaises(AttributeError):
            assembled.proposal.week.workouts[0].exercises.append(  # type: ignore[attr-defined]
                assembled.proposal.week.workouts[0].exercises[0]
            )
        # Even model_construct mutation is caught by validate.
        bad = _tamper_assembled(
            assembled, tamper="proposal_substitute_candidate", stack=stack, decision=decision
        )
        issues = validate_assembled_initial_week(
            bad,
            context=stack[0],
            split=stack[2],
            schedule=stack[3],
            candidate_bundle=stack[4],
            decision=decision,
        )
        self.assertTrue(issues)

    def test_no_assert_statements_for_assembly_correctness(self):
        text = (
            Path(__file__).resolve().parents[1]
            / "app"
            / "services"
            / "program_agent_v2_assembler.py"
        ).read_text(encoding="utf-8")
        for line in text.splitlines():
            stripped = line.strip()
            if stripped.startswith("assert "):
                self.fail(f"assert still used for assembly correctness: {stripped}")

    def test_optimized_python_subprocess_assembly(self):
        code = r"""
from tests.test_program_agent_v2_assembler import _stack, _decision_from_kind, _assemble_from_stack
stack=_stack(days=1, session_minutes=60)
decision=_decision_from_kind(None, stack[-1])
assembled=_assemble_from_stack(stack, decision)
assert assembled.status == "assembled"
assert assembled.proposal.week.workouts[0].exercises[0].sets == 2
print("ok")
"""
        env = {
            **os.environ,
            "PYTHONPATH": str(Path(__file__).resolve().parents[1]),
        }
        proc = subprocess.run(
            [sys.executable, "-O", "-c", code],
            check=False,
            capture_output=True,
            text=True,
            env=env,
            cwd=str(Path(__file__).resolve().parents[2].parent),
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertIn("ok", proc.stdout)


class ProgramAgentV2AssemblerFixtureTests(unittest.TestCase):
    def test_fixture_cases(self):
        cases = json.loads(_CASES.read_text(encoding="utf-8"))["cases"]
        self.assertTrue(cases)
        for case in cases:
            with self.subTest(case_id=case["id"]):
                expect = case.get("expect") or {}
                unknown = set(expect) - _SUPPORTED_EXPECT
                self.assertFalse(unknown, f"unknown keys: {unknown}")
                session_minutes = case.get("session_minutes", 60)
                if case.get("unknown_duration") or expect.get("unknown_duration"):
                    session_minutes = None
                stack = _stack(
                    days=case["days"],
                    training_days=case.get("training_days"),
                    session_minutes=session_minutes,
                    extra=case.get("extra"),
                    preserve_schedule_minutes=bool(case.get("preserve_schedule_minutes")),
                )
                if expect.get("pain_trigger_format"):
                    decision = _decision_from_kind(case.get("decision"), stack[-1])
                    context, split_selection, split, schedule, candidate_bundle, _ = stack
                    first = next(
                        s
                        for w in decision.workouts
                        for s in w.slots
                        if s.action == PlannerSlotAction.INCLUDE
                    )
                    ex = get_v2_exercise(first.selected_exercise_id)
                    if not ex.pain_trigger_tags or not ex.pain_region_tags:
                        self.skipTest("no pain trigger/region tags")
                    # Force tag to overhead_pressing when exercise has it; else use first.
                    tag = next(iter(ex.pain_trigger_tags))
                    raw = expect["pain_trigger_format"]
                    # Map fixture formats onto the exercise's actual tag formatting style.
                    if "overhead" in raw.lower():
                        if PainTriggerTag.OVERHEAD_PRESSING not in ex.pain_trigger_tags:
                            raw = {
                                "Overhead Pressing": tag.value.replace("_", " ").title(),
                                "overhead-pressing": tag.value.replace("_", "-"),
                                " overhead_pressing ": f" {tag.value} ",
                            }.get(raw, tag.value)
                    limitations = context.client.limitations.model_copy(
                        update={
                            "pain_flags": [
                                next(iter(ex.pain_region_tags)).value
                            ],
                            "pain_triggers": {
                                next(iter(ex.pain_region_tags)).value: [raw]
                            },
                        }
                    )
                    context = context.model_copy(
                        update={
                            "client": context.client.model_copy(
                                update={"limitations": limitations}
                            )
                        }
                    )
                    with self.assertRaises(ProgramAgentV2AssemblyCandidateError):
                        assemble_initial_week_proposal(
                            context=context,
                            split_selection=split_selection,
                            split=split,
                            schedule=schedule,
                            candidate_bundle=candidate_bundle,
                            decision=decision,
                        )
                    continue

                decision = _decision_from_kind(case.get("decision"), stack[-1])
                if "raises" in expect:
                    with self.assertRaises(Exception) as ctx:
                        _assemble_from_stack(stack, decision)
                    self.assertEqual(type(ctx.exception).__name__, expect["raises"])
                    continue
                assembled = _assemble_from_stack(stack, decision)
                if expect.get("tamper"):
                    bad = _tamper_assembled(
                        assembled,
                        tamper=expect["tamper"],
                        stack=stack,
                        decision=decision,
                    )
                    issues = validate_assembled_initial_week(
                        bad,
                        context=stack[0],
                        split=stack[2],
                        schedule=stack[3],
                        candidate_bundle=stack[4],
                        decision=decision,
                    )
                    needle = expect.get("validation_issue_contains")
                    self.assertTrue(needle)
                    self.assertTrue(any(needle in i for i in issues), issues)
                    continue
                if "selected_split_id" in expect:
                    self.assertEqual(
                        assembled.proposal.split.split_id.value,
                        expect["selected_split_id"],
                    )
                if "workout_count" in expect:
                    self.assertEqual(
                        len(assembled.proposal.week.workouts),
                        expect["workout_count"],
                    )
                if "week_number" in expect:
                    self.assertEqual(
                        assembled.proposal.week.week_number, expect["week_number"]
                    )
                if expect.get("all_sets") is not None:
                    for w in assembled.proposal.week.workouts:
                        for e in w.exercises:
                            self.assertEqual(e.sets, expect["all_sets"])
                if expect.get("all_effort"):
                    for w in assembled.proposal.week.workouts:
                        for e in w.exercises:
                            self.assertEqual(e.effort, expect["all_effort"])
                if expect.get("no_omitted_slots"):
                    self.assertEqual(assembled.provenance.omitted_slot_ids, ())
                    for workout, skeleton in zip(
                        assembled.proposal.week.workouts,
                        stack[2].workouts,
                        strict=True,
                    ):
                        self.assertEqual(
                            [e.slot_id for e in workout.exercises],
                            [s.slot_id for s in skeleton.slots],
                        )
                if "slot_counts" in expect:
                    self.assertEqual(
                        [len(w.exercises) for w in assembled.proposal.week.workouts],
                        expect["slot_counts"],
                    )
                if expect.get("multi_role_uses_alternate_role"):
                    multi_slot = next(
                        s
                        for s in stack[2].workouts[0].slots
                        if len(s.allowed_role_ids) > 1
                    )
                    prov = next(
                        e
                        for e in assembled.provenance.selected_exercises
                        if e.workout_id == stack[2].workouts[0].workout_id
                        and e.slot_id == multi_slot.slot_id
                    )
                    self.assertNotEqual(prov.role_id, multi_slot.default_role_id)
                    self.assertIn(prov.role_id, multi_slot.allowed_role_ids)
                if expect.get("has_lower_rank_warning"):
                    self.assertTrue(
                        any(
                            "lower-ranked" in w
                            for w in assembled.assembly_warnings
                        )
                    )
                if expect.get("unknown_duration"):
                    for w in assembled.proposal.week.workouts:
                        self.assertIsNone(w.estimated_minutes)
                    self.assertIn(
                        "missing: session_minutes", assembled.upstream_review_reasons
                    )
                if "estimated_minutes" in expect:
                    self.assertEqual(
                        assembled.proposal.week.workouts[0].estimated_minutes,
                        expect["estimated_minutes"],
                    )
                if expect.get("weekday_minutes"):
                    self.assertEqual(
                        assembled.proposal.week.workouts[0].estimated_minutes,
                        expect["weekday_minutes"],
                    )
                if expect.get("excludes_unselected_candidate_warning"):
                    context, split_selection, split, schedule, candidate_bundle, planner_input = stack
                    _top, second = _alt_candidate(planner_input)
                    candidate_bundle = candidate_bundle.model_copy(
                        update={
                            "review_reasons": (
                                f"candidate_review: {second.exercise_id} unselected noise",
                                *candidate_bundle.review_reasons,
                            )
                        }
                    )
                    assembled = assemble_initial_week_proposal(
                        context=context,
                        split_selection=split_selection,
                        split=split,
                        schedule=schedule,
                        candidate_bundle=candidate_bundle,
                        decision=decision,
                    )
                    self.assertFalse(
                        any(
                            second.exercise_id in r
                            for r in assembled.upstream_review_reasons
                        )
                    )
                if expect.get("aggregates_selected_candidate_warning"):
                    context, split_selection, split, schedule, candidate_bundle, _ = stack
                    first = next(
                        s
                        for w in decision.workouts
                        for s in w.slots
                        if s.action == PlannerSlotAction.INCLUDE
                    )
                    workouts = []
                    for w in candidate_bundle.workouts:
                        slots = []
                        for s in w.slots:
                            role_sets = []
                            for rs in s.role_candidate_sets:
                                cands = []
                                for c in rs.candidates:
                                    if c.exercise_id == first.selected_exercise_id:
                                        cands.append(
                                            c.model_copy(
                                                update={
                                                    "warnings": (
                                                        "selected candidate review note",
                                                    ),
                                                    "requires_coach_review": True,
                                                }
                                            )
                                        )
                                    else:
                                        cands.append(c)
                                role_sets.append(
                                    rs.model_copy(update={"candidates": tuple(cands)})
                                )
                            slots.append(
                                s.model_copy(
                                    update={"role_candidate_sets": tuple(role_sets)}
                                )
                            )
                        workouts.append(w.model_copy(update={"slots": tuple(slots)}))
                    candidate_bundle = candidate_bundle.model_copy(
                        update={"workouts": tuple(workouts)}
                    )
                    assembled = assemble_initial_week_proposal(
                        context=context,
                        split_selection=split_selection,
                        split=split,
                        schedule=schedule,
                        candidate_bundle=candidate_bundle,
                        decision=decision,
                    )
                    self.assertTrue(
                        any(
                            "selected candidate review note" in r
                            for r in assembled.upstream_review_reasons
                        )
                    )


if __name__ == "__main__":
    unittest.main()
