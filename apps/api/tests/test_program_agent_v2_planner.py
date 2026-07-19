"""Program Agent V2 Step 6 — planner orchestration and validation tests."""

from __future__ import annotations

import json
import unittest
from pathlib import Path
from typing import Any, Mapping, Sequence
from unittest.mock import patch

from app.services.program_agent_v2_candidates import build_split_candidate_bundle
from app.services.program_agent_v2_context import build_program_agent_v2_context
from app.services.program_agent_v2_contracts import WeekdaySlug
from app.services.program_agent_v2_planner import (
    ProgramAgentV2PlannerTransportError,
    ProgramAgentV2PlannerValidationError,
    generate_initial_week_planning_decision,
    preview_initial_week_planning,
    validate_initial_week_planning_decision,
)
from app.services.program_agent_v2_planner_contracts import (
    MODEL_MUST_RETURN_PLANNED_ISSUE,
    InitialWeekPlanningDecision,
    PlannerSlotAction,
    PlannerSlotDecision,
    initial_week_planning_decision_json_schema,
    parse_program_agent_v2_planning_output,
    program_agent_v2_planning_output_json_schema,
)
from app.services.program_agent_v2_planner_prompt import (
    INITIAL_WEEK_PLANNER_PROMPT_VERSION,
    build_initial_week_planner_input,
    initial_week_planner_input_to_prompt_dict,
)
from app.services.program_agent_v2_schedule import (
    eligible_slots_for_workout,
    omitted_by_time_slots_for_workout,
    schedule_initial_week,
)
from app.services.program_agent_v2_split_selection import select_initial_split
from app.services.program_agent_v2_splits import get_split_skeleton
from app.services.program_agent_v2_taxonomy import ProgramRoleId, SplitId


def _snapshot(**overrides) -> dict:
    base = {
        "intake": {
            "primary_goal": "build_muscle",
            "experience_level": "one_to_three_years",
            "training_days": ["wed"],
            "time_per_session": 75,
            "equipment": ["full_commercial_gym"],
            "extra": {"days_per_week": "1"},
        },
        "profile": {},
        "activity": {},
        "lifts": [],
        "client_constraints": {},
    }
    intake_override = overrides.get("intake", {})
    intake = {**base["intake"], **intake_override}
    if "extra" in intake_override:
        intake["extra"] = {
            **base["intake"].get("extra", {}),
            **intake_override["extra"],
        }
    base["intake"] = intake
    return base


def _ctx(**overrides):
    return build_program_agent_v2_context(_snapshot(**overrides))


def _planning_stack(ctx=None, *, minutes: int | None = 75):
    context = ctx or _ctx(
        intake={"time_per_session": minutes} if minutes is not None else {}
    )
    if minutes is None:
        context = context.model_copy(
            update={
                "data_quality": context.data_quality.model_copy(
                    update={
                        "missing_fields": list(
                            dict.fromkeys(
                                list(context.data_quality.missing_fields or [])
                                + ["session_minutes"]
                            )
                        )
                    }
                )
            }
        )
    split_selection = select_initial_split(context)
    split = get_split_skeleton(split_selection.split_id)
    schedule = schedule_initial_week(context, split)
    if minutes is not None:
        # Force uniform minutes for slot eligibility tests when needed.
        schedule = schedule.model_copy(
            update={
                "workouts": tuple(
                    w.model_copy(update={"available_minutes": minutes})
                    for w in schedule.workouts
                )
            }
        )
    candidate_bundle = build_split_candidate_bundle(
        context,
        split,
        session_minutes_by_workout_id={
            w.workout_id: w.available_minutes for w in schedule.workouts
        },
    )
    return context, split_selection, split, schedule, candidate_bundle


def _rank1_decision_from_input(planner_input) -> dict[str, Any]:
    workouts = []
    for workout in planner_input.workouts:
        slots = []
        for slot in workout.eligible_slots:
            # Every slot is required in the current skeletons; include them all.
            role_set = next(
                rs
                for rs in slot.role_candidate_sets
                if rs.role_id == slot.default_role_id
            )
            top = role_set.candidates[0]
            slots.append(
                {
                    "slot_id": slot.slot_id,
                    "action": "include",
                    "selected_role_id": slot.default_role_id.value,
                    "selected_exercise_id": top.exercise_id,
                    "selection_reason": "Top ranked candidate for the required role.",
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
        "program_name": "Week 1 Plan",
        "planning_summary": "Deterministic fake planner chose top candidates.",
        "workouts": workouts,
        "assumptions": [],
        "warnings": [],
    }


class Rank1FakeClient:
    def __init__(self) -> None:
        self.calls = 0
        self.repair_issues: list[Sequence[str] | None] = []

    def generate_structured(
        self,
        *,
        system_prompt: str,
        input_payload: Mapping[str, Any],
        output_schema: Mapping[str, Any],
        repair_issues: Sequence[str] | None = None,
    ) -> Mapping[str, Any]:
        self.calls += 1
        self.repair_issues.append(repair_issues)
        from app.services.program_agent_v2_planner_prompt import InitialWeekPlannerInput

        planner_input = InitialWeekPlannerInput.model_validate(input_payload)
        return _rank1_decision_from_input(planner_input)


class SequenceFakeClient:
    def __init__(self, responses: list[Mapping[str, Any]]) -> None:
        self.responses = list(responses)
        self.calls = 0
        self.repair_calls = 0
        self.last_repair_issues: list[str] | None = None

    def generate_structured(
        self,
        *,
        system_prompt: str,
        input_payload: Mapping[str, Any],
        output_schema: Mapping[str, Any],
        repair_issues: Sequence[str] | None = None,
    ) -> Mapping[str, Any]:
        self.calls += 1
        if repair_issues is not None:
            self.repair_calls += 1
            self.last_repair_issues = list(repair_issues)
        if not self.responses:
            raise AssertionError("SequenceFakeClient exhausted")
        return self.responses.pop(0)


class FailingTransportClient:
    def generate_structured(self, **kwargs) -> Mapping[str, Any]:
        raise RuntimeError("network down")


class ProgramAgentV2PlannerValidationTests(unittest.TestCase):
    def setUp(self) -> None:
        (
            self.context,
            self.split_selection,
            self.split,
            self.schedule,
            self.candidate_bundle,
        ) = _planning_stack(minutes=75)
        self.planner_input = build_initial_week_planner_input(
            self.context,
            self.split_selection,
            self.schedule,
            self.split,
            self.candidate_bundle,
        )
        self.valid = parse_program_agent_v2_planning_output(
            _rank1_decision_from_input(self.planner_input)
        )

    def _validate(self, decision) -> list[str]:
        return validate_initial_week_planning_decision(
            decision,
            context=self.context,
            split=self.split,
            schedule=self.schedule,
            candidate_bundle=self.candidate_bundle,
        )

    def _mutate_first_slot(self, **updates) -> InitialWeekPlanningDecision:
        workout = self.valid.workouts[0]
        slot = workout.slots[0]
        new_slot = slot.model_copy(update=updates)
        new_workout = workout.model_copy(
            update={"slots": (new_slot, *workout.slots[1:])}
        )
        return self.valid.model_copy(update={"workouts": (new_workout,)})

    def test_split_mismatch_rejected(self):
        decision = self.valid.model_copy(update={"split_id": SplitId.PPL_6})
        issues = self._validate(decision)
        self.assertTrue(any("split_id mismatch" in i for i in issues))

    def test_missing_workout_rejected(self):
        decision = self.valid.model_copy(update={"workouts": ()})
        # empty workouts invalid at model layer; use model_construct
        decision = InitialWeekPlanningDecision.model_construct(
            schema_version=self.valid.schema_version,
            mode=self.valid.mode,
            status=self.valid.status,
            split_id=self.valid.split_id,
            program_name=self.valid.program_name,
            planning_summary=self.valid.planning_summary,
            workouts=(),
            assumptions=(),
            warnings=(),
        )
        issues = self._validate(decision)
        self.assertTrue(any("missing workout" in i for i in issues))

    def test_extra_workout_rejected(self):
        extra = self.valid.workouts[0].model_copy(update={"workout_id": "extra_day"})
        decision = self.valid.model_copy(
            update={"workouts": (*self.valid.workouts, extra)}
        )
        issues = self._validate(decision)
        self.assertTrue(any("extra workout" in i for i in issues))

    def test_reordered_workout_rejected(self):
        # Use a 2-day split for reorder.
        ctx = _ctx(
            intake={
                "training_days": ["mon", "thu"],
                "time_per_session": 60,
                "extra": {"days_per_week": "2"},
            }
        )
        context, split_selection, split, schedule, bundle = _planning_stack(
            ctx, minutes=60
        )
        planner_input = build_initial_week_planner_input(
            context, split_selection, schedule, split, bundle
        )
        valid = parse_program_agent_v2_planning_output(
            _rank1_decision_from_input(planner_input)
        )
        reordered = valid.model_copy(
            update={"workouts": tuple(reversed(valid.workouts))}
        )
        issues = validate_initial_week_planning_decision(
            reordered,
            context=context,
            split=split,
            schedule=schedule,
            candidate_bundle=bundle,
        )
        self.assertTrue(any("reordered" in i for i in issues))

    def test_workout_id_mismatch_rejected(self):
        workout = self.valid.workouts[0].model_copy(update={"workout_id": "not_real"})
        decision = self.valid.model_copy(update={"workouts": (workout,)})
        issues = self._validate(decision)
        self.assertTrue(
            any("missing workout" in i or "extra workout" in i for i in issues)
        )

    def test_day_index_mismatch_rejected(self):
        workout = self.valid.workouts[0].model_copy(update={"day_index": 2})
        decision = self.valid.model_copy(update={"workouts": (workout,)})
        issues = self._validate(decision)
        self.assertTrue(any("day_index mismatch" in i for i in issues))

    def test_weekday_mismatch_rejected(self):
        workout = self.valid.workouts[0].model_copy(
            update={"preferred_weekday": WeekdaySlug.MON}
        )
        decision = self.valid.model_copy(update={"workouts": (workout,)})
        issues = self._validate(decision)
        self.assertTrue(any("preferred_weekday mismatch" in i for i in issues))

    def test_missing_required_slot_rejected(self):
        workout = self.valid.workouts[0]
        decision = self.valid.model_copy(
            update={
                "workouts": (
                    workout.model_copy(update={"slots": workout.slots[1:]}),
                )
            }
        )
        issues = self._validate(decision)
        self.assertTrue(any("missing slot" in i for i in issues))

    def test_omitted_required_slot_rejected(self):
        decision = self._mutate_first_slot(
            action=PlannerSlotAction.OMIT,
            selected_role_id=None,
            selected_exercise_id=None,
            selection_reason="Skipping required slot incorrectly.",
        )
        issues = self._validate(decision)
        self.assertTrue(any("required slot omitted" in i for i in issues))

    def test_unknown_slot_rejected(self):
        workout = self.valid.workouts[0]
        weird = PlannerSlotDecision(
            slot_id="totally_unknown_slot",
            action=PlannerSlotAction.INCLUDE,
            selected_role_id=ProgramRoleId.PRIMARY_SQUAT,
            selected_exercise_id="hack_squat",
            selection_reason="bad",
        )
        decision = self.valid.model_copy(
            update={
                "workouts": (
                    workout.model_copy(update={"slots": (*workout.slots, weird)}),
                )
            }
        )
        issues = self._validate(decision)
        self.assertTrue(any("unknown slot" in i for i in issues))

    def test_reordered_slot_rejected(self):
        workout = self.valid.workouts[0]
        reordered_slots = tuple(reversed(workout.slots))
        decision = self.valid.model_copy(
            update={"workouts": (workout.model_copy(update={"slots": reordered_slots}),)}
        )
        issues = self._validate(decision)
        self.assertTrue(any("slots reordered" in i for i in issues))

    def test_time_never_limits_slot_eligibility_or_validation(self):
        # Session time no longer gates slot eligibility: even very short
        # sessions expose every skeleton slot, no slot is omitted by time, and
        # a decision including every slot validates cleanly.
        for minutes in (15, 45):
            context, split_selection, split, schedule, bundle = _planning_stack(
                minutes=minutes
            )
            for skeleton in split.workouts:
                self.assertEqual(
                    omitted_by_time_slots_for_workout(
                        skeleton, available_minutes=minutes
                    ),
                    (),
                )
                eligible = eligible_slots_for_workout(
                    skeleton, available_minutes=minutes
                )
                self.assertEqual(
                    [s.slot_id for s in eligible],
                    [s.slot_id for s in skeleton.slots],
                )
            planner_input = build_initial_week_planner_input(
                context, split_selection, schedule, split, bundle
            )
            valid = parse_program_agent_v2_planning_output(
                _rank1_decision_from_input(planner_input)
            )
            issues = validate_initial_week_planning_decision(
                valid,
                context=context,
                split=split,
                schedule=schedule,
                candidate_bundle=bundle,
            )
            self.assertEqual(issues, [])

    def test_invalid_role_for_slot_rejected(self):
        decision = self._mutate_first_slot(
            selected_role_id=ProgramRoleId.CHEST_ISOLATION
        )
        issues = self._validate(decision)
        self.assertTrue(any("invalid role for slot" in i for i in issues))

    def test_fixed_required_role_cannot_be_replaced(self):
        # primary squat slot is fixed single-role; replacing with another allowed
        # role is impossible when only one allowed — use a multi-role optional and
        # flip a required fixed role via model_construct with wrong role already
        # covered by invalid role. For fixed role, force same allowed list length 1.
        decision = self._mutate_first_slot(
            selected_role_id=ProgramRoleId.PRIMARY_HINGE
        )
        issues = self._validate(decision)
        self.assertTrue(
            any(
                "invalid role" in i or "fixed required role" in i
                for i in issues
            )
        )

    def test_role_missing_from_step5_bundle_rejected(self):
        # Select an allowed alternate role for a multi-role slot but strip that
        # role's candidate set from the Step 5 bundle: the decision must be
        # rejected because the role has no Step 5 backing.
        workout_view = self.planner_input.workouts[0]
        multi = next(
            s for s in workout_view.eligible_slots if len(s.allowed_role_ids) > 1
        )
        alt_role = next(
            r for r in multi.allowed_role_ids if r != multi.default_role_id
        )
        role_set = next(
            rs for rs in multi.role_candidate_sets if rs.role_id == alt_role
        )
        if not role_set.candidates:
            self.skipTest("no candidates for alternate role")
        workout = self.valid.workouts[0]
        new_slots = tuple(
            s.model_copy(
                update={
                    "action": PlannerSlotAction.INCLUDE,
                    "selected_role_id": alt_role,
                    "selected_exercise_id": role_set.candidates[0].exercise_id,
                    "selection_reason": "Alternate allowed role.",
                }
            )
            if s.slot_id == multi.slot_id
            else s
            for s in workout.slots
        )
        decision = self.valid.model_copy(
            update={"workouts": (workout.model_copy(update={"slots": new_slots}),)}
        )
        stripped_workouts = []
        for cw in self.candidate_bundle.workouts:
            cw_slots = tuple(
                cs.model_copy(
                    update={
                        "role_candidate_sets": tuple(
                            rs
                            for rs in cs.role_candidate_sets
                            if rs.role_id != alt_role
                        )
                    }
                )
                if cs.slot_id == multi.slot_id
                else cs
                for cs in cw.slots
            )
            stripped_workouts.append(cw.model_copy(update={"slots": cw_slots}))
        stripped_bundle = self.candidate_bundle.model_copy(
            update={"workouts": tuple(stripped_workouts)}
        )
        issues = validate_initial_week_planning_decision(
            decision,
            context=self.context,
            split=self.split,
            schedule=self.schedule,
            candidate_bundle=stripped_bundle,
        )
        self.assertTrue(any("role missing from Step 5" in i for i in issues))

    def test_exercise_missing_from_selected_role_set_rejected(self):
        decision = self._mutate_first_slot(selected_exercise_id="bb_bench_press")
        issues = self._validate(decision)
        self.assertTrue(
            any(
                "not in selected role candidate set" in i
                or "exercise from another" in i
                for i in issues
            )
        )

    def test_exercise_from_another_role_rejected(self):
        # Grab an exercise from a different role candidate set in the same workout.
        workout_view = self.planner_input.workouts[0]
        first_slot = workout_view.eligible_slots[0]
        other_slot = workout_view.eligible_slots[1]
        other_ex = other_slot.role_candidate_sets[0].candidates[0].exercise_id
        decision = self._mutate_first_slot(selected_exercise_id=other_ex)
        issues = self._validate(decision)
        self.assertTrue(
            any(
                "exercise from another" in i
                or "not in selected role candidate set" in i
                for i in issues
            )
        )

    def test_exercise_from_another_slot_rejected(self):
        self.test_exercise_from_another_role_rejected()

    def test_non_v2_exercise_rejected(self):
        decision = self._mutate_first_slot(
            selected_exercise_id="totally_invented_move_xyz"
        )
        issues = self._validate(decision)
        self.assertTrue(any("non-V2 exercise rejected" in i for i in issues))

    def test_legacy_only_exercise_rejected_as_non_v2(self):
        decision = self._mutate_first_slot(selected_exercise_id="push_up")
        issues = self._validate(decision)
        self.assertTrue(any("non-V2 exercise rejected" in i for i in issues))

    def test_duplicate_exercise_in_one_workout_rejected(self):
        workout = self.valid.workouts[0]
        first_ex = workout.slots[0].selected_exercise_id
        slots = list(workout.slots)
        slots[1] = slots[1].model_copy(update={"selected_exercise_id": first_ex})
        decision = self.valid.model_copy(
            update={"workouts": (workout.model_copy(update={"slots": tuple(slots)}),)}
        )
        issues = self._validate(decision)
        self.assertTrue(any("duplicate exercise" in i for i in issues))

    def test_valid_full_inclusion_accepted(self):
        issues = self._validate(self.valid)
        self.assertEqual(issues, [])

    def test_omission_of_formerly_optional_slot_rejected(self):
        # Every slot is required now, so omitting any slot — even with a
        # well-formed reason — is invalid.
        workout = self.valid.workouts[0]
        last = workout.slots[-1]
        omitted = last.model_copy(
            update={
                "action": PlannerSlotAction.OMIT,
                "selected_role_id": None,
                "selected_exercise_id": None,
                "selection_reason": "Trimming volume to fit the session.",
            }
        )
        new_slots = (*workout.slots[:-1], omitted)
        decision = self.valid.model_copy(
            update={"workouts": (workout.model_copy(update={"slots": new_slots}),)}
        )
        issues = self._validate(decision)
        self.assertTrue(
            any("required slot omitted" in i and last.slot_id in i for i in issues)
        )

    def test_valid_multi_role_alternate_choice_accepted(self):
        context, split_selection, split, schedule, bundle = _planning_stack(minutes=75)
        planner_input = build_initial_week_planner_input(
            context, split_selection, schedule, split, bundle
        )
        payload = _rank1_decision_from_input(planner_input)
        # Include a multi-role slot with a non-default allowed role.
        workout = planner_input.workouts[0]
        multi = next(
            s for s in workout.eligible_slots if len(s.allowed_role_ids) > 1
        )
        role = multi.allowed_role_ids[-1]
        role_set = next(rs for rs in multi.role_candidate_sets if rs.role_id == role)
        if not role_set.candidates:
            self.skipTest("no candidates for alternate role")
        for slot in payload["workouts"][0]["slots"]:
            if slot["slot_id"] == multi.slot_id:
                slot["action"] = "include"
                slot["selected_role_id"] = role.value
                slot["selected_exercise_id"] = role_set.candidates[0].exercise_id
                slot["selection_reason"] = "Addresses body-focus priority."
        decision = parse_program_agent_v2_planning_output(payload)
        issues = validate_initial_week_planning_decision(
            decision,
            context=context,
            split=split,
            schedule=schedule,
            candidate_bundle=bundle,
        )
        self.assertEqual(issues, [])

    def test_empty_program_name_rejected(self):
        decision = self.valid.model_copy(update={"program_name": "Week 1"})
        decision = InitialWeekPlanningDecision.model_construct(
            schema_version=decision.schema_version,
            mode=decision.mode,
            status=decision.status,
            split_id=decision.split_id,
            program_name="   ",
            planning_summary=decision.planning_summary,
            workouts=decision.workouts,
            assumptions=decision.assumptions,
            warnings=decision.warnings,
        )
        issues = self._validate(decision)
        self.assertTrue(any("program_name" in i for i in issues))

    def test_empty_planning_summary_rejected(self):
        decision = InitialWeekPlanningDecision.model_construct(
            schema_version=self.valid.schema_version,
            mode=self.valid.mode,
            status=self.valid.status,
            split_id=self.valid.split_id,
            program_name=self.valid.program_name,
            planning_summary="",
            workouts=self.valid.workouts,
            assumptions=self.valid.assumptions,
            warnings=self.valid.warnings,
        )
        issues = self._validate(decision)
        self.assertTrue(any("planning_summary" in i for i in issues))


class ProgramAgentV2PlannerE2ETests(unittest.TestCase):
    def test_model_not_called_when_context_blocked(self):
        client = Rank1FakeClient()
        ctx = _ctx(intake={"training_days": [], "equipment": [], "extra": {}})
        result = generate_initial_week_planning_decision(ctx, model_client=client)
        self.assertEqual(result.status, "blocked")
        self.assertEqual(client.calls, 0)

    def test_model_not_called_when_required_candidates_blocked(self):
        client = Rank1FakeClient()
        ctx = _ctx(
            intake={
                "training_days": ["wed"],
                "time_per_session": 60,
                "equipment": ["resistance_band"],
                "extra": {"days_per_week": "1"},
            }
        )
        result = generate_initial_week_planning_decision(ctx, model_client=client)
        self.assertEqual(result.status, "blocked")
        self.assertEqual(client.calls, 0)
        self.assertTrue(
            any("required_role_unavailable" in r for r in result.block_reasons)
        )

    def test_valid_first_response_succeeds(self):
        client = Rank1FakeClient()
        result = generate_initial_week_planning_decision(_ctx(), model_client=client)
        self.assertEqual(result.status, "planned")
        self.assertEqual(client.calls, 1)
        self.assertIsNone(client.repair_issues[0])

    def test_invalid_first_response_triggers_exactly_one_repair(self):
        context, split_selection, split, schedule, bundle = _planning_stack()
        planner_input = build_initial_week_planner_input(
            context, split_selection, schedule, split, bundle
        )
        good = _rank1_decision_from_input(planner_input)
        bad = json.loads(json.dumps(good))
        bad["workouts"][0]["slots"][0]["selected_exercise_id"] = "totally_invented_move_xyz"
        client = SequenceFakeClient([bad, good])
        result = generate_initial_week_planning_decision(context, model_client=client)
        self.assertEqual(result.status, "planned")
        self.assertEqual(client.calls, 2)
        self.assertEqual(client.repair_calls, 1)

    def test_valid_repair_succeeds(self):
        self.test_invalid_first_response_triggers_exactly_one_repair()

    def test_invalid_repair_raises_validation_error(self):
        context, split_selection, split, schedule, bundle = _planning_stack()
        planner_input = build_initial_week_planner_input(
            context, split_selection, schedule, split, bundle
        )
        bad = _rank1_decision_from_input(planner_input)
        bad = json.loads(json.dumps(bad))
        bad["workouts"][0]["slots"][0]["selected_exercise_id"] = "totally_invented_move_xyz"
        client = SequenceFakeClient([bad, bad])
        with self.assertRaises(ProgramAgentV2PlannerValidationError) as ctx:
            generate_initial_week_planning_decision(context, model_client=client)
        self.assertEqual(client.calls, 2)
        self.assertTrue(ctx.exception.issues)

    def test_transport_failure_raises_transport_error(self):
        with self.assertRaises(ProgramAgentV2PlannerTransportError):
            generate_initial_week_planning_decision(
                _ctx(), model_client=FailingTransportClient()
            )

    def test_planner_input_contains_candidate_ranks_and_scores(self):
        context, split_selection, split, schedule, bundle = _planning_stack()
        planner_input = build_initial_week_planner_input(
            context, split_selection, schedule, split, bundle
        )
        payload = initial_week_planner_input_to_prompt_dict(planner_input)
        candidate = payload["workouts"][0]["eligible_slots"][0]["role_candidate_sets"][0][
            "candidates"
        ][0]
        self.assertIn("rank", candidate)
        self.assertIn("score", candidate)

    def test_planner_input_excludes_aliases(self):
        context, split_selection, split, schedule, bundle = _planning_stack()
        payload = initial_week_planner_input_to_prompt_dict(
            build_initial_week_planner_input(
                context, split_selection, schedule, split, bundle
            )
        )
        dumped = json.dumps(payload)
        self.assertNotIn("aliases", dumped)

    def test_planner_input_excludes_raw_snapshot(self):
        context, split_selection, split, schedule, bundle = _planning_stack()
        payload = initial_week_planner_input_to_prompt_dict(
            build_initial_week_planner_input(
                context, split_selection, schedule, split, bundle
            )
        )
        self.assertNotIn("snapshot", payload)
        self.assertNotIn("raw_snapshot", payload)

    def test_planner_input_excludes_score_breakdown_details(self):
        context, split_selection, split, schedule, bundle = _planning_stack()
        payload = initial_week_planner_input_to_prompt_dict(
            build_initial_week_planner_input(
                context, split_selection, schedule, split, bundle
            )
        )
        self.assertNotIn("score_breakdown", json.dumps(payload))

    def test_planner_input_excludes_sets_reps_effort(self):
        context, split_selection, split, schedule, bundle = _planning_stack()
        payload = initial_week_planner_input_to_prompt_dict(
            build_initial_week_planner_input(
                context, split_selection, schedule, split, bundle
            )
        )
        dumped = json.dumps(payload)
        for token in ('"sets"', '"rep_range"', '"effort"', '"rir"', '"rpe"', '"tempo"'):
            self.assertNotIn(token, dumped)
        self.assertNotIn("working_sets", dumped)
        self.assertNotIn("compound_reps", dumped)

    def test_short_sessions_expose_all_slots_as_required(self):
        context, split_selection, split, schedule, bundle = _planning_stack(minutes=45)
        planner_input = build_initial_week_planner_input(
            context, split_selection, schedule, split, bundle
        )
        skeleton_by_id = {w.workout_id: w for w in split.workouts}
        for workout in planner_input.workouts:
            skeleton = skeleton_by_id[workout.workout_id]
            self.assertEqual(
                [s.slot_id for s in workout.eligible_slots],
                [s.slot_id for s in skeleton.slots],
            )
            self.assertTrue(all(s.required for s in workout.eligible_slots))

    def test_sixty_minute_sessions_expose_all_slots(self):
        context, split_selection, split, schedule, bundle = _planning_stack(minutes=60)
        planner_input = build_initial_week_planner_input(
            context, split_selection, schedule, split, bundle
        )
        skeleton = split.workouts[0]
        self.assertEqual(
            [s.slot_id for s in planner_input.workouts[0].eligible_slots],
            [s.slot_id for s in skeleton.slots],
        )
        self.assertTrue(
            all(s.required for s in planner_input.workouts[0].eligible_slots)
        )

    def test_seventy_five_minute_sessions_expose_all_slots(self):
        context, split_selection, split, schedule, bundle = _planning_stack(minutes=75)
        planner_input = build_initial_week_planner_input(
            context, split_selection, schedule, split, bundle
        )
        skeleton = split.workouts[0]
        expected = eligible_slots_for_workout(skeleton, available_minutes=75)
        self.assertEqual(
            [s.slot_id for s in expected], [s.slot_id for s in skeleton.slots]
        )
        self.assertEqual(
            [s.slot_id for s in planner_input.workouts[0].eligible_slots],
            [s.slot_id for s in expected],
        )

    def test_preview_performs_no_persistence(self):
        with patch(
            "app.services.program_agent_v2_planner.build_program_agent_v2_context",
            wraps=build_program_agent_v2_context,
        ):
            preview = preview_initial_week_planning(
                _snapshot(), model_client=Rank1FakeClient()
            )
        self.assertEqual(preview["prompt_version"], INITIAL_WEEK_PLANNER_PROMPT_VERSION)
        self.assertEqual(preview["planner_status"], "planned")
        self.assertNotIn("raw_snapshot", preview)

    def test_prompt_payload_is_deterministic(self):
        context, split_selection, split, schedule, bundle = _planning_stack()
        a = initial_week_planner_input_to_prompt_dict(
            build_initial_week_planner_input(
                context, split_selection, schedule, split, bundle
            )
        )
        b = initial_week_planner_input_to_prompt_dict(
            build_initial_week_planner_input(
                context, split_selection, schedule, split, bundle
            )
        )
        self.assertEqual(json.dumps(a, sort_keys=True), json.dumps(b, sort_keys=True))

    def test_json_schema_is_deterministic(self):
        a = program_agent_v2_planning_output_json_schema()
        b = program_agent_v2_planning_output_json_schema()
        self.assertEqual(json.dumps(a, sort_keys=True), json.dumps(b, sort_keys=True))

    def test_every_selected_exercise_from_exact_step5_set(self):
        client = Rank1FakeClient()
        context = _ctx()
        result = generate_initial_week_planning_decision(context, model_client=client)
        self.assertEqual(result.status, "planned")
        split_selection = select_initial_split(context)
        split = get_split_skeleton(split_selection.split_id)
        schedule = schedule_initial_week(context, split)
        bundle = build_split_candidate_bundle(
            context,
            split,
            session_minutes_by_workout_id={
                w.workout_id: w.available_minutes for w in schedule.workouts
            },
        )
        by_workout = {w.workout_id: w for w in bundle.workouts}
        for workout in result.workouts:
            cand = by_workout[workout.workout_id]
            slots = {s.slot_id: s for s in cand.slots}
            for slot in workout.slots:
                if slot.action != PlannerSlotAction.INCLUDE:
                    continue
                role_sets = {
                    rs.role_id: rs for rs in slots[slot.slot_id].role_candidate_sets
                }
                allowed = {
                    c.exercise_id for c in role_sets[slot.selected_role_id].candidates
                }
                self.assertIn(slot.selected_exercise_id, allowed)

    def test_no_real_model_api_call_occurs(self):
        # Guardrail: ensure openai is never imported/called by planner path.
        import sys

        before = {k for k in sys.modules if "openai" in k.lower()}
        generate_initial_week_planning_decision(_ctx(), model_client=Rank1FakeClient())
        after = {k for k in sys.modules if "openai" in k.lower()}
        self.assertEqual(before, after)

    def test_preference_lower_ranked_candidate_can_be_valid(self):
        context, split_selection, split, schedule, bundle = _planning_stack(minutes=60)
        planner_input = build_initial_week_planner_input(
            context, split_selection, schedule, split, bundle
        )
        payload = _rank1_decision_from_input(planner_input)
        slot = planner_input.workouts[0].eligible_slots[0]
        role_set = slot.role_candidate_sets[0]
        if len(role_set.candidates) < 2:
            self.skipTest("need at least two candidates")
        lower = role_set.candidates[1]
        payload["workouts"][0]["slots"][0]["selected_exercise_id"] = lower.exercise_id
        payload["workouts"][0]["slots"][0][
            "selection_reason"
        ] = "Client explicitly prefers this movement."
        decision = parse_program_agent_v2_planning_output(payload)
        issues = validate_initial_week_planning_decision(
            decision,
            context=context,
            split=split,
            schedule=schedule,
            candidate_bundle=bundle,
        )
        self.assertEqual(issues, [])

    def test_malformed_first_response_repairs_successfully(self):
        context, split_selection, split, schedule, bundle = _planning_stack()
        planner_input = build_initial_week_planner_input(
            context, split_selection, schedule, split, bundle
        )
        good = _rank1_decision_from_input(planner_input)
        client = SequenceFakeClient([{"status": "planned"}, good])
        result = generate_initial_week_planning_decision(context, model_client=client)
        self.assertEqual(result.status, "planned")
        self.assertEqual(client.calls, 2)
        self.assertEqual(client.repair_calls, 1)
        self.assertTrue(
            any("missing field" in i for i in (client.last_repair_issues or []))
        )

    def test_extra_field_first_response_repairs_successfully(self):
        context, split_selection, split, schedule, bundle = _planning_stack()
        planner_input = build_initial_week_planner_input(
            context, split_selection, schedule, split, bundle
        )
        good = _rank1_decision_from_input(planner_input)
        bad = json.loads(json.dumps(good))
        bad["sets"] = 2
        client = SequenceFakeClient([bad, good])
        result = generate_initial_week_planning_decision(context, model_client=client)
        self.assertEqual(result.status, "planned")
        self.assertEqual(client.repair_calls, 1)
        self.assertIn("extra field: sets", client.last_repair_issues or [])

    def test_malformed_repaired_response_raises_typed_validation_error(self):
        context, *_ = _planning_stack()
        client = SequenceFakeClient(
            [{"status": "planned"}, {"status": "planned", "program_name": "x"}]
        )
        with self.assertRaises(ProgramAgentV2PlannerValidationError) as ctx:
            generate_initial_week_planning_decision(context, model_client=client)
        self.assertEqual(client.calls, 2)
        self.assertTrue(ctx.exception.issues)
        from pydantic import ValidationError

        self.assertNotIsInstance(ctx.exception, ValidationError)

    def test_repaired_response_with_extra_fields_raises_typed_validation_error(self):
        context, split_selection, split, schedule, bundle = _planning_stack()
        planner_input = build_initial_week_planner_input(
            context, split_selection, schedule, split, bundle
        )
        good = _rank1_decision_from_input(planner_input)
        bad = json.loads(json.dumps(good))
        bad["sets"] = 2
        client = SequenceFakeClient([bad, bad])
        with self.assertRaises(ProgramAgentV2PlannerValidationError) as ctx:
            generate_initial_week_planning_decision(context, model_client=client)
        self.assertTrue(any("extra field: sets" in i for i in ctx.exception.issues))

    def test_first_response_blocked_triggers_repair(self):
        context, split_selection, split, schedule, bundle = _planning_stack()
        planner_input = build_initial_week_planner_input(
            context, split_selection, schedule, split, bundle
        )
        good = _rank1_decision_from_input(planner_input)
        blocked = {
            "schema_version": "program_agent_v2_plan_decision_v1",
            "mode": "initial_week",
            "status": "blocked",
            "block_reasons": ["model invented a block"],
        }
        client = SequenceFakeClient([blocked, good])
        result = generate_initial_week_planning_decision(context, model_client=client)
        self.assertEqual(result.status, "planned")
        self.assertEqual(client.repair_calls, 1)
        self.assertIn(MODEL_MUST_RETURN_PLANNED_ISSUE, client.last_repair_issues or [])

    def test_repaired_response_blocked_raises_typed_validation_error(self):
        context, *_ = _planning_stack()
        blocked = {
            "schema_version": "program_agent_v2_plan_decision_v1",
            "mode": "initial_week",
            "status": "blocked",
            "block_reasons": ["still blocked"],
        }
        client = SequenceFakeClient([blocked, blocked])
        with self.assertRaises(ProgramAgentV2PlannerValidationError) as ctx:
            generate_initial_week_planning_decision(context, model_client=client)
        self.assertIn(MODEL_MUST_RETURN_PLANNED_ISSUE, ctx.exception.issues)

    def test_preview_returns_safe_validation_error(self):
        context, split_selection, split, schedule, bundle = _planning_stack()
        planner_input = build_initial_week_planner_input(
            context, split_selection, schedule, split, bundle
        )
        bad = _rank1_decision_from_input(planner_input)
        bad = json.loads(json.dumps(bad))
        bad["workouts"][0]["slots"][0]["selected_exercise_id"] = "totally_invented_move_xyz"
        preview = preview_initial_week_planning(
            _snapshot(),
            model_client=SequenceFakeClient([bad, bad]),
        )
        self.assertEqual(preview["error"]["type"], "validation_error")
        self.assertTrue(preview["error"]["issues"])

    def test_preview_returns_safe_transport_error(self):
        preview = preview_initial_week_planning(
            _snapshot(), model_client=FailingTransportClient()
        )
        self.assertEqual(preview["error"]["type"], "transport_error")

    def test_no_legacy_catalog_import_in_planner_modules(self):
        root = Path(__file__).resolve().parents[1] / "app" / "services"
        for name in (
            "program_agent_v2_planner.py",
            "program_agent_v2_planner_contracts.py",
            "program_agent_v2_planner_prompt.py",
            "program_agent_v2_split_selection.py",
            "program_agent_v2_schedule.py",
        ):
            text = (root / name).read_text(encoding="utf-8")
            self.assertNotIn("from app.data import exercise_catalog", text)
            self.assertNotIn("legacy_exercise_catalog", text)
            self.assertNotIn("app.data.exercise_catalog", text)

    def test_decision_json_schema_is_model_facing_only(self):
        schema = initial_week_planning_decision_json_schema()
        dumped = json.dumps(schema)
        self.assertIn("planned", dumped)
        # Union blocked status must not be offered to the model schema.
        self.assertNotIn('"const": "blocked"', dumped)


_SUPPORTED_EXPECT_KEYS = frozenset(
    {
        "selected_split_id",
        "scheduled_weekdays",
        "requires_coach_review",
        "available_minutes",
        "eligible_slot_counts",
        "blocked_before_model",
        "repair_call_count",
        "expected_typed_error",
    }
)
_CASES_PATH = (
    Path(__file__).resolve().parent / "fixtures" / "program_agent_v2_planner_cases.json"
)


class CountingClient:
    def __init__(self, inner) -> None:
        self.inner = inner
        self.calls = 0
        self.repair_calls = 0

    def generate_structured(self, **kwargs):
        self.calls += 1
        if kwargs.get("repair_issues") is not None:
            self.repair_calls += 1
        return self.inner.generate_structured(**kwargs)


class ProgramAgentV2PlannerFixtureTests(unittest.TestCase):
    def test_fixture_expectations_are_executed(self):
        cases = json.loads(_CASES_PATH.read_text(encoding="utf-8"))["cases"]
        self.assertTrue(cases)
        for case in cases:
            with self.subTest(case_id=case["id"]):
                expect = case.get("expect") or {}
                unknown = set(expect) - _SUPPORTED_EXPECT_KEYS
                self.assertFalse(
                    unknown, f"unknown expectation keys in {case['id']}: {unknown}"
                )
                self._run_case(case)

    def _model_for_case(self, case, *, good_builder):
        kind = case.get("model")
        if kind == "transport_failure":
            return CountingClient(FailingTransportClient())
        if kind == "repair_invalid_exercise_then_valid":
            class _Client:
                def __init__(self):
                    self.calls = 0
                    self.repair_calls = 0
                    self._good = None

                def generate_structured(self, **kwargs):
                    self.calls += 1
                    if kwargs.get("repair_issues") is not None:
                        self.repair_calls += 1
                    if self._good is None:
                        from app.services.program_agent_v2_planner_prompt import (
                            InitialWeekPlannerInput,
                        )

                        pin = InitialWeekPlannerInput.model_validate(
                            kwargs["input_payload"]
                        )
                        self._good = _rank1_decision_from_input(pin)
                    if self.calls == 1:
                        bad = json.loads(json.dumps(self._good))
                        bad["workouts"][0]["slots"][0][
                            "selected_exercise_id"
                        ] = "totally_invented_move_xyz"
                        return bad
                    return self._good

            return _Client()
        if kind == "repair_always_invalid_exercise":
            class _Client:
                def __init__(self):
                    self.calls = 0
                    self.repair_calls = 0

                def generate_structured(self, **kwargs):
                    self.calls += 1
                    if kwargs.get("repair_issues") is not None:
                        self.repair_calls += 1
                    from app.services.program_agent_v2_planner_prompt import (
                        InitialWeekPlannerInput,
                    )

                    pin = InitialWeekPlannerInput.model_validate(kwargs["input_payload"])
                    bad = _rank1_decision_from_input(pin)
                    bad["workouts"][0]["slots"][0][
                        "selected_exercise_id"
                    ] = "totally_invented_move_xyz"
                    return bad

            return _Client()
        return CountingClient(Rank1FakeClient())

    def _run_case(self, case: dict) -> None:
        expect = case.get("expect") or {}
        snapshot = case["snapshot"]
        context = build_program_agent_v2_context(snapshot)
        client = self._model_for_case(case, good_builder=None)

        if expect.get("blocked_before_model") or expect.get("expected_typed_error"):
            if expect.get("expected_typed_error") == "transport_error":
                with self.assertRaises(ProgramAgentV2PlannerTransportError):
                    generate_initial_week_planning_decision(
                        context, model_client=client
                    )
                self.assertEqual(client.calls, 1)
                if "repair_call_count" in expect:
                    self.assertEqual(client.repair_calls, expect["repair_call_count"])
                return
            if expect.get("expected_typed_error") == "validation_error":
                with self.assertRaises(ProgramAgentV2PlannerValidationError):
                    generate_initial_week_planning_decision(
                        context, model_client=client
                    )
                if "repair_call_count" in expect:
                    self.assertEqual(client.repair_calls, expect["repair_call_count"])
                return
            result = generate_initial_week_planning_decision(
                context, model_client=client
            )
            self.assertEqual(result.status, "blocked")
            self.assertEqual(client.calls, 0)
            if "repair_call_count" in expect:
                self.assertEqual(client.repair_calls, expect["repair_call_count"])
            return

        split_selection = select_initial_split(context)
        split = get_split_skeleton(split_selection.split_id)
        schedule = schedule_initial_week(context, split)

        if "selected_split_id" in expect:
            self.assertEqual(split_selection.split_id.value, expect["selected_split_id"])
        if "scheduled_weekdays" in expect:
            self.assertEqual(
                [w.preferred_weekday.value for w in schedule.workouts],
                expect["scheduled_weekdays"],
            )
        if "requires_coach_review" in expect:
            self.assertEqual(
                bool(
                    split_selection.requires_coach_review
                    or schedule.requires_coach_review
                ),
                expect["requires_coach_review"],
            )
        if "available_minutes" in expect:
            self.assertTrue(
                all(
                    w.available_minutes == expect["available_minutes"]
                    for w in schedule.workouts
                )
            )
        if "eligible_slot_counts" in expect:
            # All skeleton slots are always eligible (time never limits them)
            # and every slot is required.
            skeleton_by_id = {w.workout_id: w for w in split.workouts}
            counts = []
            for scheduled in schedule.workouts:
                skeleton = skeleton_by_id[scheduled.workout_id]
                eligible = eligible_slots_for_workout(
                    skeleton,
                    available_minutes=scheduled.available_minutes,
                )
                self.assertEqual(
                    [s.slot_id for s in eligible],
                    [s.slot_id for s in skeleton.slots],
                )
                self.assertTrue(all(slot.required for slot in eligible))
                counts.append(len(eligible))
            self.assertEqual(counts, expect["eligible_slot_counts"])

        if "repair_call_count" in expect or case.get("model"):
            result = generate_initial_week_planning_decision(
                context, model_client=client
            )
            if expect.get("expected_typed_error"):
                self.fail("expected typed error path should have returned earlier")
            self.assertEqual(result.status, "planned")
            if "repair_call_count" in expect:
                self.assertEqual(client.repair_calls, expect["repair_call_count"])


if __name__ == "__main__":
    unittest.main()
