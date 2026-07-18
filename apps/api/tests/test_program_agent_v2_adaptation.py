"""Program Agent V2 Step 11 — weekly adaptation engine tests."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import unittest
from pathlib import Path
from typing import Any

import app.services.program_agent_v2_adaptation as adaptation_mod
from app.services.program_agent_v2_adaptation import (
    ProgramAgentV2AdaptationValidationError,
    _build_slot_contexts,
    _progression_policies_by_slot,
    assemble_week_two_adaptation,
    fingerprint_compiled_weekly_results,
    generate_week_two_adaptation,
    validate_adapted_week_two,
)
from app.services.program_agent_v2_adaptation_contracts import (
    AdaptationFindingCode,
    SlotAdaptationAction,
    WeeklyAdaptationBlocked,
    WeeklyAdaptationStatus,
    parse_week_two_adaptation_decision,
    week_two_adaptation_decision_json_schema,
)
from app.services.program_agent_v2_quality_contracts import QualityReviewStatus
from app.services.program_agent_v2_weekly_results import (
    compile_weekly_results,
    fingerprint_reviewed_week,
)
from app.services.program_agent_v2_weekly_results_contracts import (
    WeeklyResultsStatus,
    compiled_weekly_results_to_dict,
)

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_program_agent_v2_assembler import _decision_from_kind, _stack  # noqa: E402
from test_program_agent_v2_quality import _review_stack  # noqa: E402
from test_program_agent_v2_weekly_results import (  # noqa: E402
    _build_case,
    _complete_execution_for,
    _default_sets,
    _good_checkin,
)

_CASES = (
    Path(__file__).resolve().parent / "fixtures" / "program_agent_v2_adaptation_cases.json"
)

_SUPPORTED_EXPECT = frozenset(
    {
        "status",
        "model_calls",
        "raises",
        "has_code",
        "missing_code",
        "has_finding",
        "remain_omitted",
        "keep_exercise",
        "sets_all_two",
        "effort_all_failure",
        "week_number",
        "fingerprint_stable",
        "deterministic_repeat",
        "inputs_unchanged",
        "blocked",
        "ready",
        "needs_review",
        "inject",
        "check_in",
        "days",
        "directives_include",
        "model_response",
    }
)


class FakeModel:
    def __init__(self, responses: list[dict[str, Any]]):
        self.responses = list(responses)
        self.calls = 0

    def generate_structured(self, **kwargs):
        self.calls += 1
        return self.responses[min(self.calls - 1, len(self.responses) - 1)]


def _assert_expect_keys(expect: dict[str, Any]) -> None:
    unknown = set(expect) - _SUPPORTED_EXPECT
    if unknown:
        raise AssertionError(f"unknown expectation keys: {sorted(unknown)}")


def _clean_stack(*, days: int = 1, session_minutes: int = 75):
    stack = _stack(days=days, session_minutes=session_minutes)
    context, split_selection, split, schedule, candidate_bundle, _ = stack
    split_selection = split_selection.model_copy(
        update={"requires_coach_review": False, "review_reasons": ()}
    )
    schedule = schedule.model_copy(
        update={"requires_coach_review": False, "review_reasons": ()}
    )
    candidate_bundle = candidate_bundle.model_copy(
        update={
            "requires_coach_review": False,
            "review_reasons": (),
            "status": "ready",
        }
    )
    return context, split_selection, split, schedule, candidate_bundle, stack


def _reviewed_stack(*, days: int = 1, session_minutes: int = 75):
    context, split_selection, split, schedule, candidate_bundle, stack = _clean_stack(
        days=days, session_minutes=session_minutes
    )
    reviewed = _review_stack(
        stack, _decision_from_kind(None, stack[-1]), clear_upstream=True
    )
    reviewed = reviewed.model_copy(
        update={
            "final_requires_coach_review": False,
            "final_review_reasons": (),
        }
    )
    return context, split_selection, split, schedule, candidate_bundle, reviewed


def _adaptation_execution(reviewed, *, inject: str | None, check_in: dict):
    if inject in {
        "bodyweight_load",
        "bodyweight_upper",
        "mixed_units",
        "one_completed_set",
    }:
        return _adaptation_only_inject(reviewed, inject=inject, check_in=check_in)
    if inject:
        return _build_case(reviewed, inject=inject, check_in=check_in)
    return reviewed, _complete_execution_for(reviewed, check_in=check_in)


def _adaptation_only_inject(reviewed, *, inject: str, check_in: dict):
    if inject == "bodyweight_load":

        def mut(rec, ex, w):
            if ex.order == 1:
                return {
                    **rec,
                    "working_sets": _default_sets(ex, load=0, load_unit="bodyweight"),
                }
            return rec

        return reviewed, _complete_execution_for(
            reviewed, check_in=check_in, mutate_exercise=mut
        )

    if inject == "bodyweight_upper":

        def mut(rec, ex, w):
            if ex.order == 1:
                _, hi = (int(x) for x in ex.rep_range.value.split("-"))
                return {
                    **rec,
                    "working_sets": _default_sets(
                        ex, reps=hi, load=0, load_unit="bodyweight"
                    ),
                }
            return rec

        return reviewed, _complete_execution_for(
            reviewed, check_in=check_in, mutate_exercise=mut
        )

    if inject == "mixed_units":

        def mut(rec, ex, w):
            if ex.order == 1:
                return {
                    **rec,
                    "working_sets": _default_sets(
                        ex, load=(100, 50), load_unit=("lb", "kg")
                    ),
                }
            return rec

        return reviewed, _complete_execution_for(
            reviewed, check_in=check_in, mutate_exercise=mut
        )

    if inject == "one_completed_set":

        def mut(rec, ex, w):
            if ex.order == 1:
                return {**rec, "working_sets": rec["working_sets"][:1]}
            return rec

        return reviewed, _complete_execution_for(
            reviewed, check_in=check_in, mutate_exercise=mut
        )

    raise AssertionError(f"unknown adaptation-only inject: {inject}")


def _keep_all_payload(
    *,
    reviewed,
    split,
    schedule,
    contexts,
    policies,
    replace_first: bool = False,
    replacement_id: str | None = None,
    ignore_policy_first: bool = False,
    omit_first_optional: bool = False,
    replace_previous_mismatch: bool = False,
    reintroduce_omitted: bool = False,
    remain_role_change: bool = False,
    invent_load_fields: bool = False,
    target_week_three: bool = False,
    model_status_blocked: bool = False,
):
    fp = fingerprint_reviewed_week(reviewed)
    schedule_by_id = {w.workout_id: w for w in schedule.workouts}
    workouts = []
    replaced = False
    ignored = False
    omitted = False
    for skeleton in split.workouts:
        scheduled = schedule_by_id[skeleton.workout_id]
        slots = []
        for row in contexts[skeleton.workout_id]:
            if row.week1_status == "omitted_optional":
                role_id = row.role_id.value
                if remain_role_change and not replaced:
                    # flip to a different role when possible
                    role_id = (
                        row.spec.allowed_role_ids[-1].value
                        if getattr(row.spec, "allowed_role_ids", None)
                        else row.role_id.value
                    )
                    if role_id == row.role_id.value:
                        role_id = "primary_squat"
                    replaced = True
                if reintroduce_omitted:
                    slots.append(
                        {
                            "slot_id": row.spec.slot_id,
                            "action": "keep",
                            "role_id": row.role_id.value,
                            "previous_exercise_id": "pendulum_squat",
                            "selected_exercise_id": "pendulum_squat",
                            "progression_directive": "repeat_same_load",
                            "adaptation_reason": "Reintroduce optional slot incorrectly.",
                        }
                    )
                else:
                    slots.append(
                        {
                            "slot_id": row.spec.slot_id,
                            "action": "remain_omitted",
                            "role_id": role_id,
                            "adaptation_reason": "Optional slot omitted in Week 1.",
                        }
                    )
                continue
            policy = policies.get((skeleton.workout_id, row.spec.slot_id))
            if (
                omit_first_optional
                and not omitted
                and not row.spec.required
                and row.week1_status == "included"
            ):
                slots.append(
                    {
                        "slot_id": row.spec.slot_id,
                        "action": "omit_optional",
                        "role_id": row.role_id.value,
                        "previous_exercise_id": row.previous_exercise_id,
                        "adaptation_reason": "Optional slot omitted due to poor adherence.",
                    }
                )
                omitted = True
                continue
            if (
                replace_first
                and not replaced
                and row.replacement_candidates
                and row.week1_status == "included"
            ):
                selected = replacement_id or row.replacement_candidates[0].exercise_id
                if selected == row.previous_exercise_id and len(row.replacement_candidates) > 1:
                    selected = row.replacement_candidates[1].exercise_id
                previous_id = row.previous_exercise_id
                if replace_previous_mismatch:
                    previous_id = "totally_wrong_previous_id"
                slots.append(
                    {
                        "slot_id": row.spec.slot_id,
                        "action": "replace",
                        "role_id": row.role_id.value,
                        "previous_exercise_id": previous_id,
                        "selected_exercise_id": selected,
                        "progression_directive": "reestablish_baseline",
                        "adaptation_reason": "Client requested replacement with continuity signal.",
                    }
                )
                replaced = True
                continue
            directive = (
                policy.recommended_directive.value
                if policy is not None
                else "no_progression_due_to_low_confidence"
            )
            if (
                ignore_policy_first
                and not ignored
                and policy is not None
                and len(policy.allowed_directives) > 1
            ):
                for allowed in policy.allowed_directives:
                    if allowed != policy.recommended_directive:
                        directive = allowed.value
                        ignored = True
                        break
            slot_payload = {
                "slot_id": row.spec.slot_id,
                "action": "keep",
                "role_id": row.role_id.value,
                "previous_exercise_id": row.previous_exercise_id,
                "selected_exercise_id": row.previous_exercise_id,
                "progression_directive": directive,
                "adaptation_reason": "Week 1 execution supports progression.",
            }
            if invent_load_fields and not replaced:
                slot_payload["sets"] = 3
                slot_payload["effort"] = "rpe8"
                slot_payload["load"] = 135
                slot_payload["rep_range"] = "8-12"
                replaced = True
            slots.append(slot_payload)
        workouts.append(
            {
                "workout_id": skeleton.workout_id,
                "day_index": skeleton.day_index,
                "preferred_weekday": scheduled.preferred_weekday.value,
                "slots": slots,
            }
        )
    payload = {
        "source_program_fingerprint": fp,
        "split_id": split.split_id.value,
        "program_name": reviewed.assembled.proposal.program_name,
        "adaptation_summary": "Keep Week 1 exercises with policy-aligned progression.",
        "workouts": workouts,
    }
    if target_week_three:
        payload["target_week_number"] = 3
        payload["source_week_number"] = 1
    if model_status_blocked:
        payload["status"] = "blocked"
        payload["block_reasons"] = ["model attempted to block"]
    return payload


def _build_adaptation_inputs(
    *,
    days: int = 1,
    inject: str | None = None,
    check_in: dict | None = None,
):
    context, split_selection, split, schedule, candidate_bundle, reviewed = (
        _reviewed_stack(days=days)
    )
    ci = check_in if check_in is not None else _good_checkin()
    execution_inject = inject
    if inject == "mandatory_no_safe_candidate":
        execution_inject = "pain_set"
    reviewed, execution = _adaptation_execution(
        reviewed, inject=execution_inject, check_in=ci
    )

    if inject == "source_week_needs_review":
        qr = reviewed.quality_review.model_copy(
            update={
                "status": QualityReviewStatus.NEEDS_REVIEW,
                "final_requires_coach_review": True,
                "final_review_reasons": ("soft preference",),
            }
        )
        reviewed = reviewed.model_copy(
            update={
                "status": QualityReviewStatus.NEEDS_REVIEW,
                "quality_review": qr,
                "final_requires_coach_review": True,
                "final_review_reasons": ("soft preference",),
            }
        )

    compiled = compile_weekly_results(reviewed_week=reviewed, execution=execution)

    if inject == "fingerprint_mismatch":
        compiled = compiled.model_copy(
            update={"source_program_fingerprint": "b" * 64}
        )
    elif inject == "completed_week_mismatch":
        compiled = compiled.model_copy(update={"completed_week_number": 2})
    elif inject == "blocked_compiled_status":
        compiled = compiled.model_copy(
            update={
                "status": WeeklyResultsStatus.BLOCKED,
                "ready_for_adaptation": False,
                "block_reasons": ("forced blocked",),
            }
        )
    elif inject == "blocked_candidate_bundle":
        candidate_bundle = candidate_bundle.model_copy(
            update={
                "status": "blocked",
                "blocked_reasons": ("required role blocked",),
            }
        )
    elif inject == "schedule_mismatch":
        from app.services.program_agent_v2_contracts import WeekdaySlug

        first = schedule.workouts[0]
        alt = (
            WeekdaySlug.MON
            if first.preferred_weekday != WeekdaySlug.MON
            else WeekdaySlug.TUE
        )
        schedule = schedule.model_copy(
            update={
                "workouts": (
                    first.model_copy(update={"preferred_weekday": alt}),
                    *schedule.workouts[1:],
                )
            }
        )
    elif inject == "split_mismatch":
        from app.services.program_agent_v2_taxonomy import SplitId

        alt = (
            SplitId.UPPER_LOWER_4
            if split_selection.split_id != SplitId.UPPER_LOWER_4
            else SplitId.FULL_BODY_1
        )
        split_selection = split_selection.model_copy(update={"split_id": alt})
    elif inject == "candidate_bundle_structure_mismatch":
        from app.services.program_agent_v2_taxonomy import SplitId

        alt = (
            SplitId.UPPER_LOWER_4
            if candidate_bundle.split_id != SplitId.UPPER_LOWER_4
            else SplitId.FULL_BODY_1
        )
        candidate_bundle = candidate_bundle.model_copy(update={"split_id": alt})
    elif inject == "avoid_current_exercise":
        first_ex = reviewed.assembled.proposal.week.workouts[0].exercises[0].exercise_id
        prefs = context.client.preferences.model_copy(
            update={
                "avoid_exercises": tuple(
                    dict.fromkeys(
                        [
                            *(context.client.preferences.avoid_exercises or ()),
                            first_ex,
                        ]
                    )
                )
            }
        )
        client = context.client.model_copy(update={"preferences": prefs})
        context = context.model_copy(update={"client": client})
    elif inject == "equipment_unavailable_current":
        client = context.client.model_copy(update={"equipment": ("resistance_bands",)})
        context = context.model_copy(update={"client": client})
    elif inject == "mandatory_no_safe_candidate":
        emptied = []
        for workout in candidate_bundle.workouts:
            slots = []
            for slot in workout.slots:
                role_sets = []
                for role_set in slot.role_candidate_sets:
                    role_sets.append(
                        role_set.model_copy(
                            update={
                                "candidates": (),
                                "coverage": role_set.coverage.model_copy(
                                    update={
                                        "status": "unavailable",
                                        "returned_count": 0,
                                        "eligible_count": 0,
                                    }
                                ),
                            }
                        )
                    )
                slots.append(
                    slot.model_copy(update={"role_candidate_sets": tuple(role_sets)})
                )
            emptied.append(workout.model_copy(update={"slots": tuple(slots)}))
        candidate_bundle = candidate_bundle.model_copy(update={"workouts": tuple(emptied)})

    contexts = _build_slot_contexts(
        context=context,
        previous_week=reviewed,
        weekly_results=compiled,
        split=split,
        schedule=schedule,
        candidate_bundle=candidate_bundle,
    )
    policies = _progression_policies_by_slot(contexts)
    return (
        context,
        split_selection,
        split,
        schedule,
        candidate_bundle,
        reviewed,
        compiled,
        contexts,
        policies,
    )


def _run_adaptation(
    *,
    days: int = 1,
    inject: str | None = None,
    check_in: dict | None = None,
    model_responses: list[dict[str, Any]] | None = None,
):
    (
        context,
        split_selection,
        split,
        schedule,
        candidate_bundle,
        reviewed,
        compiled,
        contexts,
        policies,
    ) = _build_adaptation_inputs(days=days, inject=inject, check_in=check_in)
    responses = model_responses or [
        _keep_all_payload(
            reviewed=reviewed,
            split=split,
            schedule=schedule,
            contexts=contexts,
            policies=policies,
        )
    ]
    model = FakeModel(responses)
    result = generate_week_two_adaptation(
        context=context,
        previous_week=reviewed,
        weekly_results=compiled,
        split_selection=split_selection,
        split=split,
        schedule=schedule,
        candidate_bundle=candidate_bundle,
        model_client=model,
    )
    return result, model


class AdaptationEngineTests(unittest.TestCase):
    def test_clean_keep_all_ready_one_model_call(self):
        result, model = _run_adaptation()
        self.assertEqual(result.status, WeeklyAdaptationStatus.READY)
        self.assertEqual(model.calls, 1)
        self.assertFalse(result.requires_coach_review)

    def test_blocked_compiled_results_zero_model_calls(self):
        result, model = _run_adaptation(inject="blocked_compiled_status")
        self.assertIsInstance(result, WeeklyAdaptationBlocked)
        self.assertEqual(model.calls, 0)

    def test_fingerprint_mismatch_blocked(self):
        result, model = _run_adaptation(inject="fingerprint_mismatch")
        self.assertIsInstance(result, WeeklyAdaptationBlocked)
        self.assertEqual(model.calls, 0)
        self.assertTrue(
            any("fingerprint" in reason for reason in result.block_reasons)
            or any("fingerprint" in conflict for conflict in result.conflicts)
        )

    def test_repair_path_second_response_valid(self):
        (
            context,
            split_selection,
            split,
            schedule,
            candidate_bundle,
            reviewed,
            compiled,
            contexts,
            policies,
        ) = _build_adaptation_inputs()
        valid = _keep_all_payload(
            reviewed=reviewed,
            split=split,
            schedule=schedule,
            contexts=contexts,
            policies=policies,
        )
        invalid = dict(valid)
        invalid["workouts"] = list(valid["workouts"])
        invalid["workouts"][0] = dict(valid["workouts"][0])
        invalid["workouts"][0]["slots"] = list(valid["workouts"][0]["slots"])
        invalid["workouts"][0]["slots"][0] = dict(
            valid["workouts"][0]["slots"][0],
            selected_exercise_id="totally_invented_move_xyz",
        )
        model = FakeModel([invalid, valid])
        result = generate_week_two_adaptation(
            context=context,
            previous_week=reviewed,
            weekly_results=compiled,
            split_selection=split_selection,
            split=split,
            schedule=schedule,
            candidate_bundle=candidate_bundle,
            model_client=model,
        )
        self.assertEqual(result.status, WeeklyAdaptationStatus.READY)
        self.assertEqual(model.calls, 2)

    def test_repair_fails_raises_validation_error(self):
        (
            context,
            split_selection,
            split,
            schedule,
            candidate_bundle,
            reviewed,
            compiled,
            contexts,
            policies,
        ) = _build_adaptation_inputs()
        valid = _keep_all_payload(
            reviewed=reviewed,
            split=split,
            schedule=schedule,
            contexts=contexts,
            policies=policies,
        )
        invalid = dict(valid)
        invalid["workouts"] = list(valid["workouts"])
        invalid["workouts"][0] = dict(valid["workouts"][0])
        invalid["workouts"][0]["slots"] = list(valid["workouts"][0]["slots"])
        invalid["workouts"][0]["slots"][0] = dict(
            valid["workouts"][0]["slots"][0],
            selected_exercise_id="totally_invented_move_xyz",
        )
        model = FakeModel([invalid, invalid])
        with self.assertRaises(ProgramAgentV2AdaptationValidationError):
            generate_week_two_adaptation(
                context=context,
                previous_week=reviewed,
                weekly_results=compiled,
                split_selection=split_selection,
                split=split,
                schedule=schedule,
                candidate_bundle=candidate_bundle,
                model_client=model,
            )
        self.assertEqual(model.calls, 2)

    def test_model_swaps_both_keep_ids_rejected(self):
        (
            context,
            split_selection,
            split,
            schedule,
            candidate_bundle,
            reviewed,
            compiled,
            contexts,
            policies,
        ) = _build_adaptation_inputs()
        valid = _keep_all_payload(
            reviewed=reviewed,
            split=split,
            schedule=schedule,
            contexts=contexts,
            policies=policies,
        )
        swapped = json.loads(json.dumps(valid))
        for workout in contexts.values():
            for row in workout:
                if row.week1_status != "included":
                    continue
                alt_id = None
                for candidate in row.replacement_candidates:
                    if candidate.exercise_id != row.previous_exercise_id:
                        alt_id = candidate.exercise_id
                        break
                if alt_id is None:
                    continue
                for slot in swapped["workouts"][0]["slots"]:
                    if slot["slot_id"] == row.spec.slot_id:
                        slot["selected_exercise_id"] = alt_id
                        slot["previous_exercise_id"] = alt_id
                break
            else:
                continue
            break
        else:
            self.skipTest("no alternate candidate available for keep-id swap test")
        model = FakeModel([swapped, swapped])
        with self.assertRaises(ProgramAgentV2AdaptationValidationError):
            generate_week_two_adaptation(
                context=context,
                previous_week=reviewed,
                weekly_results=compiled,
                split_selection=split_selection,
                split=split,
                schedule=schedule,
                candidate_bundle=candidate_bundle,
                model_client=model,
            )
        self.assertEqual(model.calls, 2)

    def test_model_invents_exercise_validation_fails(self):
        (
            context,
            split_selection,
            split,
            schedule,
            candidate_bundle,
            reviewed,
            compiled,
            contexts,
            policies,
        ) = _build_adaptation_inputs()
        bad = _keep_all_payload(
            reviewed=reviewed,
            split=split,
            schedule=schedule,
            contexts=contexts,
            policies=policies,
        )
        bad["workouts"][0]["slots"][0]["selected_exercise_id"] = (
            "totally_invented_move_xyz"
        )
        with self.assertRaises(ProgramAgentV2AdaptationValidationError):
            generate_week_two_adaptation(
                context=context,
                previous_week=reviewed,
                weekly_results=compiled,
                split_selection=split_selection,
                split=split,
                schedule=schedule,
                candidate_bundle=candidate_bundle,
                model_client=FakeModel([bad, bad]),
            )

    def test_keep_retains_exercise_sets_two_effort_failure(self):
        result, _model = _run_adaptation()
        exercise = result.proposal.workouts[0].exercises[0]
        self.assertEqual(exercise.action, SlotAdaptationAction.KEEP)
        self.assertEqual(exercise.sets, 2)
        self.assertEqual(exercise.effort, "failure")

    def test_remain_omitted_for_week1_optional(self):
        result, _model = _run_adaptation()
        omitted = {
            (record.workout_id, record.slot_id)
            for record in result.provenance.omitted_optional_slots
        }
        decision_slots = {
            (w.workout_id, s.slot_id)
            for w in result.decision.workouts
            for s in w.slots
            if s.action == SlotAdaptationAction.REMAIN_OMITTED
        }
        self.assertIn(("full_body", "fb_secondary_horizontal_pull"), decision_slots)
        self.assertFalse(omitted)

    def test_inputs_not_mutated(self):
        (
            context,
            split_selection,
            split,
            schedule,
            candidate_bundle,
            reviewed,
            compiled,
            contexts,
            policies,
        ) = _build_adaptation_inputs()
        before_reviewed = json.dumps(reviewed.model_dump(mode="json"), sort_keys=True)
        before_results = json.dumps(
            compiled_weekly_results_to_dict(compiled), sort_keys=True
        )
        payload = _keep_all_payload(
            reviewed=reviewed,
            split=split,
            schedule=schedule,
            contexts=contexts,
            policies=policies,
        )
        assemble_week_two_adaptation(
            context=context,
            previous_week=reviewed,
            weekly_results=compiled,
            split_selection=split_selection,
            split=split,
            schedule=schedule,
            candidate_bundle=candidate_bundle,
            decision=parse_week_two_adaptation_decision(payload),
        )
        self.assertEqual(
            json.dumps(reviewed.model_dump(mode="json"), sort_keys=True),
            before_reviewed,
        )
        self.assertEqual(
            json.dumps(compiled_weekly_results_to_dict(compiled), sort_keys=True),
            before_results,
        )

    def test_fingerprints_deterministic(self):
        (
            _context,
            _sel,
            _split,
            _schedule,
            _bundle,
            reviewed,
            compiled,
            _contexts,
            _policies,
        ) = _build_adaptation_inputs()
        fp1 = fingerprint_reviewed_week(reviewed)
        fp2 = fingerprint_reviewed_week(reviewed)
        cfp1 = fingerprint_compiled_weekly_results(compiled)
        cfp2 = fingerprint_compiled_weekly_results(compiled)
        self.assertEqual(fp1, fp2)
        self.assertEqual(cfp1, cfp2)

    def test_no_forbidden_imports_in_rules_and_prompt(self):
        root = Path(__file__).resolve().parents[1] / "app" / "services"
        for name in (
            "program_agent_v2_adaptation_rules.py",
            "program_agent_v2_adaptation_prompt.py",
            "program_agent_v2_adaptation_contracts.py",
        ):
            text = (root / name).read_text(encoding="utf-8")
            for needle in (
                "openai",
                "generate_structured",
                "model_client",
                "InitialWeekPlannerModelClient",
            ):
                self.assertNotIn(needle, text, msg=f"{name}: {needle}")

    def test_adaptation_module_may_import_model_client(self):
        text = (
            Path(__file__).resolve().parents[1]
            / "app"
            / "services"
            / "program_agent_v2_adaptation.py"
        ).read_text(encoding="utf-8")
        self.assertIn("InitialWeekPlannerModelClient", text)
        self.assertIn("generate_structured", text)

    def test_validate_adapted_week_two_passes_fresh_assembly(self):
        result, _model = _run_adaptation()
        (
            context,
            split_selection,
            split,
            schedule,
            candidate_bundle,
            reviewed,
            compiled,
            _contexts,
            _policies,
        ) = _build_adaptation_inputs()
        issues = validate_adapted_week_two(
            result,
            context=context,
            previous_week=reviewed,
            weekly_results=compiled,
            split_selection=split_selection,
            split=split,
            schedule=schedule,
            candidate_bundle=candidate_bundle,
        )
        self.assertEqual(issues, [])

    def test_fingerprint_stable_under_pythonhashseed(self):
        code = """
import json
from test_program_agent_v2_adaptation import _build_adaptation_inputs
from app.services.program_agent_v2_weekly_results import fingerprint_reviewed_week
from app.services.program_agent_v2_adaptation import fingerprint_compiled_weekly_results
_, _, _, _, _, reviewed, compiled, _, _ = _build_adaptation_inputs()
print(json.dumps({
    "reviewed": fingerprint_reviewed_week(reviewed),
    "compiled": fingerprint_compiled_weekly_results(compiled),
}))
"""
        env_base = {**os.environ, "PYTHONPATH": str(Path(__file__).resolve().parents[1])}
        outs = []
        tests_dir = str(Path(__file__).resolve().parent)
        for seed in ("1", "7"):
            proc = subprocess.run(
                [sys.executable, "-c", code],
                check=True,
                capture_output=True,
                text=True,
                env={
                    **env_base,
                    "PYTHONHASHSEED": seed,
                    "PYTHONPATH": env_base["PYTHONPATH"] + os.pathsep + tests_dir,
                },
                cwd=str(Path(__file__).resolve().parents[2].parent),
            )
            outs.append(proc.stdout.strip())
        self.assertEqual(outs[0], outs[1])


class AdaptationFixtureTests(unittest.TestCase):
    def test_unsupported_expectation_key_rejected(self):
        with self.assertRaises(AssertionError):
            _assert_expect_keys({"totally_unknown_key": True})

    def test_fixture_cases(self):
        cases = json.loads(_CASES.read_text(encoding="utf-8"))["cases"]
        self.assertGreaterEqual(len(cases), 57)
        for case in cases:
            with self.subTest(case_id=case["id"]):
                expect = case.get("expect") or {}
                _assert_expect_keys(expect)
                days = expect.get("days", case.get("days", 1))
                inject = expect.get("inject")
                check_in = expect.get("check_in")
                if check_in is None:
                    check_in = _good_checkin()

                (
                    context,
                    split_selection,
                    split,
                    schedule,
                    candidate_bundle,
                    reviewed,
                    compiled,
                    contexts,
                    policies,
                ) = _build_adaptation_inputs(days=days, inject=inject, check_in=check_in)

                before_reviewed = json.dumps(
                    reviewed.model_dump(mode="json"), sort_keys=True
                )
                before_results = json.dumps(
                    compiled_weekly_results_to_dict(compiled), sort_keys=True
                )

                model_responses: list[dict[str, Any]]
                if expect.get("model_response") in {
                    "invalid_then_valid",
                    "invalid_twice",
                }:
                    valid = _keep_all_payload(
                        reviewed=reviewed,
                        split=split,
                        schedule=schedule,
                        contexts=contexts,
                        policies=policies,
                    )
                    invalid = json.loads(json.dumps(valid))
                    invalid["workouts"][0]["slots"][0]["selected_exercise_id"] = (
                        "totally_invented_move_xyz"
                    )
                    if expect["model_response"] == "invalid_twice":
                        model_responses = [invalid, invalid]
                    else:
                        model_responses = [invalid, valid]
                elif expect.get("model_response") == "replace_first":
                    model_responses = [
                        _keep_all_payload(
                            reviewed=reviewed,
                            split=split,
                            schedule=schedule,
                            contexts=contexts,
                            policies=policies,
                            replace_first=True,
                        )
                    ]
                elif expect.get("model_response") == "ignore_policy_first":
                    model_responses = [
                        _keep_all_payload(
                            reviewed=reviewed,
                            split=split,
                            schedule=schedule,
                            contexts=contexts,
                            policies=policies,
                            ignore_policy_first=True,
                        )
                    ]
                elif expect.get("model_response") == "replace_previous_mismatch":
                    model_responses = [
                        _keep_all_payload(
                            reviewed=reviewed,
                            split=split,
                            schedule=schedule,
                            contexts=contexts,
                            policies=policies,
                            replace_first=True,
                            replace_previous_mismatch=True,
                        )
                    ]
                elif expect.get("model_response") == "remain_role_change":
                    model_responses = [
                        _keep_all_payload(
                            reviewed=reviewed,
                            split=split,
                            schedule=schedule,
                            contexts=contexts,
                            policies=policies,
                            remain_role_change=True,
                        )
                    ]
                elif expect.get("model_response") == "reintroduce_omitted":
                    model_responses = [
                        _keep_all_payload(
                            reviewed=reviewed,
                            split=split,
                            schedule=schedule,
                            contexts=contexts,
                            policies=policies,
                            reintroduce_omitted=True,
                        )
                    ]
                elif expect.get("model_response") == "model_blocked":
                    model_responses = [
                        _keep_all_payload(
                            reviewed=reviewed,
                            split=split,
                            schedule=schedule,
                            contexts=contexts,
                            policies=policies,
                            model_status_blocked=True,
                        ),
                        _keep_all_payload(
                            reviewed=reviewed,
                            split=split,
                            schedule=schedule,
                            contexts=contexts,
                            policies=policies,
                            model_status_blocked=True,
                        ),
                    ]
                elif expect.get("model_response") == "invent_load_fields":
                    bad = _keep_all_payload(
                        reviewed=reviewed,
                        split=split,
                        schedule=schedule,
                        contexts=contexts,
                        policies=policies,
                        invent_load_fields=True,
                    )
                    model_responses = [bad, bad]
                elif expect.get("model_response") == "week_three":
                    bad = _keep_all_payload(
                        reviewed=reviewed,
                        split=split,
                        schedule=schedule,
                        contexts=contexts,
                        policies=policies,
                        target_week_three=True,
                    )
                    model_responses = [bad, bad]
                elif expect.get("model_response") == "omit_first_optional":
                    model_responses = [
                        _keep_all_payload(
                            reviewed=reviewed,
                            split=split,
                            schedule=schedule,
                            contexts=contexts,
                            policies=policies,
                            omit_first_optional=True,
                        )
                    ]
                else:
                    model_responses = [
                        _keep_all_payload(
                            reviewed=reviewed,
                            split=split,
                            schedule=schedule,
                            contexts=contexts,
                            policies=policies,
                        )
                    ]

                if expect.get("raises"):
                    model = FakeModel(model_responses)
                    with self.assertRaises(
                        getattr(adaptation_mod, expect["raises"])
                    ):
                        generate_week_two_adaptation(
                            context=context,
                            previous_week=reviewed,
                            weekly_results=compiled,
                            split_selection=split_selection,
                            split=split,
                            schedule=schedule,
                            candidate_bundle=candidate_bundle,
                            model_client=model,
                        )
                    if "model_calls" in expect:
                        self.assertEqual(model.calls, expect["model_calls"])
                    continue

                model = FakeModel(model_responses)
                result = generate_week_two_adaptation(
                    context=context,
                    previous_week=reviewed,
                    weekly_results=compiled,
                    split_selection=split_selection,
                    split=split,
                    schedule=schedule,
                    candidate_bundle=candidate_bundle,
                    model_client=model,
                )

                if expect.get("blocked"):
                    self.assertIsInstance(result, WeeklyAdaptationBlocked)
                if "status" in expect:
                    if isinstance(result, WeeklyAdaptationBlocked):
                        self.assertEqual(result.status, expect["status"])
                    else:
                        self.assertEqual(result.status.value, expect["status"])
                if "model_calls" in expect:
                    self.assertEqual(model.calls, expect["model_calls"])
                if expect.get("ready") is True and not isinstance(
                    result, WeeklyAdaptationBlocked
                ):
                    self.assertEqual(result.status, WeeklyAdaptationStatus.READY)
                if expect.get("needs_review") and not isinstance(
                    result, WeeklyAdaptationBlocked
                ):
                    self.assertEqual(
                        result.status, WeeklyAdaptationStatus.NEEDS_REVIEW
                    )
                if expect.get("has_code") and not isinstance(
                    result, WeeklyAdaptationBlocked
                ):
                    codes = {f.code.value for f in result.findings}
                    self.assertIn(expect["has_code"], codes)
                if expect.get("missing_code") and not isinstance(
                    result, WeeklyAdaptationBlocked
                ):
                    codes = {f.code.value for f in result.findings}
                    self.assertNotIn(expect["missing_code"], codes)
                if expect.get("has_finding") and not isinstance(
                    result, WeeklyAdaptationBlocked
                ):
                    self.assertIn(
                        AdaptationFindingCode(expect["has_finding"]),
                        {f.code for f in result.findings},
                    )
                if expect.get("remain_omitted") and not isinstance(
                    result, WeeklyAdaptationBlocked
                ):
                    remain = {
                        s.slot_id
                        for w in result.decision.workouts
                        for s in w.slots
                        if s.action == SlotAdaptationAction.REMAIN_OMITTED
                    }
                    self.assertIn(expect["remain_omitted"], remain)
                if expect.get("keep_exercise") and not isinstance(
                    result, WeeklyAdaptationBlocked
                ):
                    kept = {
                        ex.exercise_id
                        for w in result.proposal.workouts
                        for ex in w.exercises
                    }
                    self.assertIn(expect["keep_exercise"], kept)
                if expect.get("sets_all_two") and not isinstance(
                    result, WeeklyAdaptationBlocked
                ):
                    for workout in result.proposal.workouts:
                        for exercise in workout.exercises:
                            self.assertEqual(exercise.sets, 2)
                if expect.get("effort_all_failure") and not isinstance(
                    result, WeeklyAdaptationBlocked
                ):
                    for workout in result.proposal.workouts:
                        for exercise in workout.exercises:
                            self.assertEqual(exercise.effort, "failure")
                if expect.get("week_number") and not isinstance(
                    result, WeeklyAdaptationBlocked
                ):
                    self.assertEqual(result.proposal.week_number, expect["week_number"])
                if expect.get("fingerprint_stable") and not isinstance(
                    result, WeeklyAdaptationBlocked
                ):
                    self.assertEqual(
                        result.proposal.source_program_fingerprint,
                        fingerprint_reviewed_week(reviewed),
                    )
                    self.assertEqual(
                        result.provenance.source_compiled_results_fingerprint,
                        fingerprint_compiled_weekly_results(compiled),
                    )
                if expect.get("deterministic_repeat") and not isinstance(
                    result, WeeklyAdaptationBlocked
                ):
                    again = assemble_week_two_adaptation(
                        context=context,
                        previous_week=reviewed,
                        weekly_results=compiled,
                        split_selection=split_selection,
                        split=split,
                        schedule=schedule,
                        candidate_bundle=candidate_bundle,
                        decision=result.decision,
                    )
                    self.assertEqual(
                        result.model_dump(mode="json"),
                        again.model_dump(mode="json"),
                    )
                if expect.get("inputs_unchanged"):
                    self.assertEqual(
                        json.dumps(reviewed.model_dump(mode="json"), sort_keys=True),
                        before_reviewed,
                    )
                    self.assertEqual(
                        json.dumps(
                            compiled_weekly_results_to_dict(compiled), sort_keys=True
                        ),
                        before_results,
                    )
                if expect.get("directives_include") and not isinstance(
                    result, WeeklyAdaptationBlocked
                ):
                    directives = {
                        ex.progression_directive.value
                        for w in result.proposal.workouts
                        for ex in w.exercises
                    }
                    self.assertIn(expect["directives_include"], directives)


class AdaptationCorrectnessTests(unittest.TestCase):
    def test_public_exports_include_dict_helpers(self):
        self.assertIn("adapted_week_two_to_dict", adaptation_mod.__all__)
        self.assertIn("weekly_adaptation_blocked_to_dict", adaptation_mod.__all__)
        from app.services.program_agent_v2_adaptation import (
            adapted_week_two_to_dict,
            weekly_adaptation_blocked_to_dict,
        )

        self.assertTrue(callable(adapted_week_two_to_dict))
        self.assertTrue(callable(weekly_adaptation_blocked_to_dict))

    def test_malformed_previous_week_blocks_without_crash(self):
        (
            context,
            split_selection,
            split,
            schedule,
            candidate_bundle,
            _reviewed,
            compiled,
            _contexts,
            _policies,
        ) = _build_adaptation_inputs()
        from app.services.program_agent_v2_quality_contracts import ReviewedInitialWeek

        malformed = ReviewedInitialWeek.model_construct(
            status=QualityReviewStatus.PASS,
            assembled=None,
            quality_review=None,
            final_requires_coach_review=False,
            final_review_reasons=(),
        )
        result = generate_week_two_adaptation(
            context=context,
            previous_week=malformed,  # type: ignore[arg-type]
            weekly_results=compiled,
            split_selection=split_selection,
            split=split,
            schedule=schedule,
            candidate_bundle=candidate_bundle,
            model_client=FakeModel([{}]),
        )
        self.assertIsInstance(result, WeeklyAdaptationBlocked)

    def test_mandatory_no_safe_candidate_zero_model_calls(self):
        result, model = _run_adaptation(inject="mandatory_no_safe_candidate")
        self.assertIsInstance(result, WeeklyAdaptationBlocked)
        self.assertEqual(model.calls, 0)
        blob = " ".join(result.block_reasons + result.conflicts).lower()
        self.assertIn("no_safe_replacement_candidate", blob)

    def test_never_three_model_calls_on_repair_failure(self):
        (
            context,
            split_selection,
            split,
            schedule,
            candidate_bundle,
            reviewed,
            compiled,
            contexts,
            policies,
        ) = _build_adaptation_inputs()
        bad = _keep_all_payload(
            reviewed=reviewed,
            split=split,
            schedule=schedule,
            contexts=contexts,
            policies=policies,
        )
        bad["workouts"][0]["slots"][0]["selected_exercise_id"] = "totally_invented_move_xyz"
        model = FakeModel([bad, bad, bad])
        with self.assertRaises(ProgramAgentV2AdaptationValidationError):
            generate_week_two_adaptation(
                context=context,
                previous_week=reviewed,
                weekly_results=compiled,
                split_selection=split_selection,
                split=split,
                schedule=schedule,
                candidate_bundle=candidate_bundle,
                model_client=model,
            )
        self.assertEqual(model.calls, 2)

    def test_validation_error_does_not_store_raw_payloads(self):
        (
            context,
            split_selection,
            split,
            schedule,
            candidate_bundle,
            reviewed,
            compiled,
            contexts,
            policies,
        ) = _build_adaptation_inputs()
        bad = _keep_all_payload(
            reviewed=reviewed,
            split=split,
            schedule=schedule,
            contexts=contexts,
            policies=policies,
            model_status_blocked=True,
        )
        model = FakeModel([bad, bad])
        with self.assertRaises(ProgramAgentV2AdaptationValidationError) as ctx:
            generate_week_two_adaptation(
                context=context,
                previous_week=reviewed,
                weekly_results=compiled,
                split_selection=split_selection,
                split=split,
                schedule=schedule,
                candidate_bundle=candidate_bundle,
                model_client=model,
            )
        err = ctx.exception
        self.assertIsNone(getattr(err, "first_response", None))
        self.assertIsNone(getattr(err, "repaired_response", None))

    def test_transport_error_uses_generic_message(self):
        class BoomModel:
            calls = 0

            def generate_structured(self, **kwargs):
                self.calls += 1
                raise RuntimeError("secret api key sk-test-123 leaked")

        (
            context,
            split_selection,
            split,
            schedule,
            candidate_bundle,
            reviewed,
            compiled,
            _contexts,
            _policies,
        ) = _build_adaptation_inputs()
        with self.assertRaises(adaptation_mod.ProgramAgentV2AdaptationTransportError) as ctx:
            generate_week_two_adaptation(
                context=context,
                previous_week=reviewed,
                weekly_results=compiled,
                split_selection=split_selection,
                split=split,
                schedule=schedule,
                candidate_bundle=candidate_bundle,
                model_client=BoomModel(),
            )
        self.assertNotIn("sk-test-123", str(ctx.exception))
        self.assertIn("transport failed", str(ctx.exception))

    def test_bodyweight_progression_requires_review_finding(self):
        result, _model = _run_adaptation(inject="bodyweight_upper")
        codes = {f.code for f in result.findings}
        self.assertIn(
            AdaptationFindingCode.BODYWEIGHT_PROGRESSION_REQUIRES_REVIEW, codes
        )
        self.assertEqual(result.status, WeeklyAdaptationStatus.NEEDS_REVIEW)

    def test_low_confidence_requires_review_finding(self):
        result, _model = _run_adaptation(inject="failure_unknown")
        codes = {f.code for f in result.findings}
        self.assertIn(AdaptationFindingCode.PROGRESSION_WITH_LOW_CONFIDENCE, codes)

    def test_allowed_non_recommended_directive_requires_review(self):
        (
            context,
            split_selection,
            split,
            schedule,
            candidate_bundle,
            reviewed,
            compiled,
            contexts,
            policies,
        ) = _build_adaptation_inputs()
        payload = _keep_all_payload(
            reviewed=reviewed,
            split=split,
            schedule=schedule,
            contexts=contexts,
            policies=policies,
            ignore_policy_first=True,
        )
        model = FakeModel([payload])
        result = generate_week_two_adaptation(
            context=context,
            previous_week=reviewed,
            weekly_results=compiled,
            split_selection=split_selection,
            split=split,
            schedule=schedule,
            candidate_bundle=candidate_bundle,
            model_client=model,
        )
        codes = {f.code for f in result.findings}
        self.assertIn(AdaptationFindingCode.MODEL_IGNORED_POLICY_RECOMMENDATION, codes)
        finding = next(
            f
            for f in result.findings
            if f.code == AdaptationFindingCode.MODEL_IGNORED_POLICY_RECOMMENDATION
        )
        self.assertTrue(any(e.startswith("recommended:") for e in finding.evidence))
        self.assertTrue(any(e.startswith("selected:") for e in finding.evidence))
        self.assertEqual(result.status, WeeklyAdaptationStatus.NEEDS_REVIEW)

    def test_prompt_excludes_raw_notes(self):
        from app.services.program_agent_v2_adaptation_prompt import (
            build_weekly_adaptation_prompt_input,
            weekly_adaptation_prompt_input_to_dict,
        )

        (
            context,
            split_selection,
            split,
            schedule,
            _bundle,
            reviewed,
            compiled,
            contexts,
            _policies,
        ) = _build_adaptation_inputs()
        notes_client = context.client.model_copy(
            update={
                "coach_notes": ("secret coach note",),
                "limitations": context.client.limitations.model_copy(
                    update={"pain_notes": "raw pain diary email@example.com"}
                ),
            }
        )
        context = context.model_copy(update={"client": notes_client})
        from app.services.program_agent_v2_adaptation import (
            fingerprint_compiled_weekly_results as cfp,
            _slot_rows_for_prompt,
        )

        rows = _slot_rows_for_prompt(contexts)
        prompt = build_weekly_adaptation_prompt_input(
            context=context,
            previous_week=reviewed,
            weekly_results=compiled,
            split_selection=split_selection,
            split=split,
            schedule=schedule,
            source_program_fingerprint=fingerprint_reviewed_week(reviewed),
            source_compiled_results_fingerprint=cfp(compiled),
            slot_rows_by_workout=rows,
        )
        blob = json.dumps(weekly_adaptation_prompt_input_to_dict(prompt))
        self.assertNotIn("coach_notes", blob)
        self.assertNotIn("pain_notes", blob)
        self.assertNotIn("secret coach note", blob)
        self.assertNotIn("email@example.com", blob)

    def test_provenance_source_selected_distinction_on_replace(self):
        (
            context,
            split_selection,
            split,
            schedule,
            candidate_bundle,
            reviewed,
            compiled,
            contexts,
            policies,
        ) = _build_adaptation_inputs(inject="replace_feedback")
        payload = _keep_all_payload(
            reviewed=reviewed,
            split=split,
            schedule=schedule,
            contexts=contexts,
            policies=policies,
            replace_first=True,
        )
        result = generate_week_two_adaptation(
            context=context,
            previous_week=reviewed,
            weekly_results=compiled,
            split_selection=split_selection,
            split=split,
            schedule=schedule,
            candidate_bundle=candidate_bundle,
            model_client=FakeModel([payload]),
        )
        records = result.provenance.progression_policy_records
        self.assertTrue(records)
        replaced = [
            r for r in records if r.source_exercise_id != r.selected_exercise_id
        ]
        self.assertTrue(replaced)
        for record in replaced:
            self.assertEqual(record.action, SlotAdaptationAction.REPLACE)

    def test_tampered_proposal_rejected(self):
        result, _model = _run_adaptation()
        (
            context,
            split_selection,
            split,
            schedule,
            candidate_bundle,
            reviewed,
            compiled,
            _c,
            _p,
        ) = _build_adaptation_inputs()
        tampered = result.model_copy(
            update={
                "proposal": result.proposal.model_copy(
                    update={"program_name": "Tampered Name XYZ"}
                )
            }
        )
        issues = validate_adapted_week_two(
            tampered,
            context=context,
            previous_week=reviewed,
            weekly_results=compiled,
            split_selection=split_selection,
            split=split,
            schedule=schedule,
            candidate_bundle=candidate_bundle,
        )
        self.assertTrue(any("proposal" in i for i in issues))

    def test_tampered_provenance_rejected(self):
        result, _model = _run_adaptation()
        (
            context,
            split_selection,
            split,
            schedule,
            candidate_bundle,
            reviewed,
            compiled,
            _c,
            _p,
        ) = _build_adaptation_inputs()
        tampered = result.model_copy(
            update={
                "provenance": result.provenance.model_copy(
                    update={"adaptation_prompt_version": "tampered_prompt_v9"}
                )
            }
        )
        issues = validate_adapted_week_two(
            tampered,
            context=context,
            previous_week=reviewed,
            weekly_results=compiled,
            split_selection=split_selection,
            split=split,
            schedule=schedule,
            candidate_bundle=candidate_bundle,
        )
        self.assertTrue(any("provenance" in i for i in issues))

    def test_finding_dedupe_aggregates_evidence(self):
        from app.services.program_agent_v2_adaptation import _dedupe_findings, _finding
        from app.services.program_agent_v2_adaptation_contracts import (
            AdaptationFindingSeverity,
        )

        a = _finding(
            AdaptationFindingCode.MODEL_IGNORED_POLICY_RECOMMENDATION,
            AdaptationFindingSeverity.REVIEW,
            "ignored",
            workout_id="full_body",
            slot_id="fb_primary_squat",
            evidence=("recommended:a",),
        )
        b = _finding(
            AdaptationFindingCode.MODEL_IGNORED_POLICY_RECOMMENDATION,
            AdaptationFindingSeverity.REVIEW,
            "ignored",
            workout_id="full_body",
            slot_id="fb_primary_squat",
            evidence=("selected:b",),
        )
        merged = _dedupe_findings([a, b])
        self.assertEqual(len(merged), 1)
        self.assertEqual(set(merged[0].evidence), {"recommended:a", "selected:b"})

    def test_inputs_unchanged_after_generate(self):
        (
            context,
            split_selection,
            split,
            schedule,
            candidate_bundle,
            reviewed,
            compiled,
            contexts,
            policies,
        ) = _build_adaptation_inputs()
        before = {
            "reviewed": json.dumps(reviewed.model_dump(mode="json"), sort_keys=True),
            "compiled": json.dumps(
                compiled_weekly_results_to_dict(compiled), sort_keys=True
            ),
            "schedule": json.dumps(schedule.model_dump(mode="json"), sort_keys=True),
            "bundle": json.dumps(
                candidate_bundle.model_dump(mode="json"), sort_keys=True
            ),
            "selection": json.dumps(
                split_selection.model_dump(mode="json"), sort_keys=True
            ),
        }
        payload = _keep_all_payload(
            reviewed=reviewed,
            split=split,
            schedule=schedule,
            contexts=contexts,
            policies=policies,
        )
        generate_week_two_adaptation(
            context=context,
            previous_week=reviewed,
            weekly_results=compiled,
            split_selection=split_selection,
            split=split,
            schedule=schedule,
            candidate_bundle=candidate_bundle,
            model_client=FakeModel([payload]),
        )
        self.assertEqual(
            json.dumps(reviewed.model_dump(mode="json"), sort_keys=True),
            before["reviewed"],
        )
        self.assertEqual(
            json.dumps(compiled_weekly_results_to_dict(compiled), sort_keys=True),
            before["compiled"],
        )
        self.assertEqual(
            json.dumps(schedule.model_dump(mode="json"), sort_keys=True),
            before["schedule"],
        )
        self.assertEqual(
            json.dumps(candidate_bundle.model_dump(mode="json"), sort_keys=True),
            before["bundle"],
        )
        self.assertEqual(
            json.dumps(split_selection.model_dump(mode="json"), sort_keys=True),
            before["selection"],
        )


if __name__ == "__main__":
    unittest.main()
