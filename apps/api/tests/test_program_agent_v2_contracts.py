"""Program Agent V2 Step 3 — strict Week 1 output contract."""

from __future__ import annotations

import copy
import json
import unittest
from pathlib import Path

from pydantic import ValidationError

from app.services.program_agent_v2_contracts import (
    SCHEMA_VERSION,
    parse_program_agent_v2_output,
    program_agent_v2_output_json_schema,
)
from app.services.program_agent_v2_context import build_program_agent_v2_context
from app.services.program_agent_v2_exercise_catalog import get_v2_exercise
from app.services.program_agent_v2_splits import get_split_skeleton
from app.services.program_agent_v2_taxonomy import (
    PROGRAM_ROLE_IDS,
    ProgramRoleId,
    SplitId,
    role_rep_range,
)

_FIXTURE = (
    Path(__file__).resolve().parent
    / "fixtures"
    / "program_agent_v2_week1_output.json"
)


def _valid_ready() -> dict:
    return json.loads(_FIXTURE.read_text(encoding="utf-8"))


def _minimal_slot(**overrides) -> dict:
    base = {
        "slot_id": "slot_a",
        "order": 1,
        "role_id": "primary_horizontal_press",
        "exercise_id": "bb_bench_press",
        "sets": 2,
        "rep_range": "3-6",
        "effort": "failure",
        "selection_reason": "Compound press slot.",
    }
    base.update(overrides)
    return base


def _minimal_workout(**overrides) -> dict:
    base = {
        "workout_id": "w1_push",
        "day_index": 1,
        "preferred_weekday": "mon",
        "name": "Push",
        "focus": ["chest"],
        "estimated_minutes": 60,
        "rationale": "Push day.",
        "exercises": [_minimal_slot()],
    }
    base.update(overrides)
    return base


def _minimal_ready(**overrides) -> dict:
    base = {
        "schema_version": SCHEMA_VERSION,
        "mode": "initial_week",
        "status": "ready",
        "program_name": "Test Program",
        "summary": "A valid Week 1 proposal.",
        "split": {
            "split_id": "ppl_upper_lower_5",
            "reason": "Five training days and hypertrophy goal.",
        },
        "week": {
            "week_number": 1,
            "label": "Week 1",
            "workouts": [_minimal_workout()],
        },
        "assumptions": [],
        "warnings": [],
        "requires_coach_review": False,
        "review_reasons": [],
    }
    base.update(overrides)
    return base


def _minimal_blocked(**overrides) -> dict:
    base = {
        "schema_version": SCHEMA_VERSION,
        "mode": "initial_week",
        "status": "blocked",
        "block_reasons": ["missing: equipment"],
        "missing_fields": ["equipment"],
        "conflicts": [],
    }
    base.update(overrides)
    return base


class ProgramAgentV2ContractsTests(unittest.TestCase):
    def test_valid_ready_week1_proposal_parses(self):
        payload = _valid_ready()
        out = parse_program_agent_v2_output(payload)
        self.assertEqual(out.status, "ready")
        self.assertFalse(out.requires_coach_review)
        self.assertEqual(out.schema_version, SCHEMA_VERSION)
        self.assertEqual(out.mode, "initial_week")
        self.assertEqual(out.week.week_number, 1)
        self.assertEqual(len(out.week.workouts), 5)
        for workout in out.week.workouts:
            for slot in workout.exercises:
                self.assertEqual(slot.sets, 2)
                self.assertEqual(slot.effort, "failure")
                self.assertIn(slot.rep_range.value, {"3-6", "6-8", "6-10"})

    def test_valid_needs_review_proposal_parses(self):
        payload = _minimal_ready(
            status="needs_review",
            requires_coach_review=True,
            review_reasons=["pain: knee"],
        )
        out = parse_program_agent_v2_output(payload)
        self.assertEqual(out.status, "needs_review")
        self.assertTrue(out.requires_coach_review)
        self.assertEqual(tuple(out.review_reasons), ("pain: knee",))

    def test_valid_blocked_response_parses(self):
        out = parse_program_agent_v2_output(_minimal_blocked())
        self.assertEqual(out.status, "blocked")
        self.assertEqual(tuple(out.block_reasons), ("missing: equipment",))
        dumped = out.model_dump(mode="json")
        self.assertNotIn("program_name", dumped)
        self.assertNotIn("split", dumped)
        self.assertNotIn("week", dumped)

    def test_json_schema_is_serializable(self):
        schema = program_agent_v2_output_json_schema()
        encoded = json.dumps(schema)
        self.assertIsInstance(encoded, str)
        self.assertTrue(
            "oneOf" in schema or "anyOf" in schema or "$defs" in schema
        )

    def test_week_number_other_than_1_rejected(self):
        payload = _minimal_ready()
        payload["week"]["week_number"] = 2
        with self.assertRaises(ValidationError):
            parse_program_agent_v2_output(payload)

    def test_multiple_weeks_cannot_be_represented(self):
        payload = _minimal_ready()
        payload["weeks"] = [
            payload["week"],
            {**payload["week"], "week_number": 1, "label": "Week 2"},
        ]
        with self.assertRaises(ValidationError):
            parse_program_agent_v2_output(payload)

    def test_sets_other_than_2_rejected(self):
        payload = _minimal_ready()
        payload["week"]["workouts"][0]["exercises"][0]["sets"] = 3
        with self.assertRaises(ValidationError):
            parse_program_agent_v2_output(payload)

    def test_effort_other_than_failure_rejected(self):
        payload = _minimal_ready()
        payload["week"]["workouts"][0]["exercises"][0]["effort"] = "rir_2"
        with self.assertRaises(ValidationError):
            parse_program_agent_v2_output(payload)

    def test_unsupported_rep_ranges_rejected(self):
        for bad in ("8-12", "1-3", "10-12", "6-12"):
            with self.subTest(rep_range=bad):
                payload = _minimal_ready()
                payload["week"]["workouts"][0]["exercises"][0]["rep_range"] = bad
                with self.assertRaises(ValidationError):
                    parse_program_agent_v2_output(payload)

    def test_exercise_name_field_rejected(self):
        payload = _minimal_ready()
        payload["week"]["workouts"][0]["exercises"][0]["name"] = "Bench Press"
        with self.assertRaises(ValidationError):
            parse_program_agent_v2_output(payload)

    def test_unknown_top_level_fields_rejected(self):
        payload = _minimal_ready()
        payload["confidence"] = 0.9
        with self.assertRaises(ValidationError):
            parse_program_agent_v2_output(payload)

    def test_duplicate_workout_ids_rejected(self):
        payload = _minimal_ready()
        w2 = _minimal_workout(
            workout_id="w1_push",
            day_index=2,
            preferred_weekday="tue",
            name="Pull",
            exercises=[_minimal_slot(slot_id="slot_b", exercise_id="bent_over_row")],
        )
        payload["week"]["workouts"] = [
            payload["week"]["workouts"][0],
            w2,
        ]
        with self.assertRaises(ValidationError):
            parse_program_agent_v2_output(payload)

    def test_duplicate_day_indexes_rejected(self):
        payload = _minimal_ready()
        w2 = _minimal_workout(
            workout_id="w1_pull",
            day_index=1,
            preferred_weekday="tue",
            name="Pull",
            exercises=[_minimal_slot(slot_id="slot_b", exercise_id="bent_over_row")],
        )
        payload["week"]["workouts"] = [
            payload["week"]["workouts"][0],
            w2,
        ]
        with self.assertRaises(ValidationError):
            parse_program_agent_v2_output(payload)

    def test_duplicate_exercise_ids_in_one_workout_rejected(self):
        payload = _minimal_ready()
        payload["week"]["workouts"][0]["exercises"] = [
            _minimal_slot(slot_id="a", order=1, exercise_id="bb_bench_press"),
            _minimal_slot(slot_id="b", order=2, exercise_id="bb_bench_press"),
        ]
        with self.assertRaises(ValidationError):
            parse_program_agent_v2_output(payload)

    def test_duplicate_slot_ids_rejected(self):
        payload = _minimal_ready()
        payload["week"]["workouts"][0]["exercises"] = [
            _minimal_slot(slot_id="same", order=1, exercise_id="bb_bench_press"),
            _minimal_slot(slot_id="same", order=2, exercise_id="incline_db_press"),
        ]
        with self.assertRaises(ValidationError):
            parse_program_agent_v2_output(payload)

    def test_non_contiguous_exercise_order_rejected(self):
        payload = _minimal_ready()
        payload["week"]["workouts"][0]["exercises"] = [
            _minimal_slot(slot_id="a", order=1, exercise_id="bb_bench_press"),
            _minimal_slot(slot_id="b", order=3, exercise_id="incline_db_press"),
        ]
        with self.assertRaises(ValidationError):
            parse_program_agent_v2_output(payload)

        # Contiguous but unsorted also rejected.
        payload = _minimal_ready()
        payload["week"]["workouts"][0]["exercises"] = [
            _minimal_slot(slot_id="b", order=2, exercise_id="incline_db_press"),
            _minimal_slot(slot_id="a", order=1, exercise_id="bb_bench_press"),
        ]
        with self.assertRaises(ValidationError):
            parse_program_agent_v2_output(payload)

    def test_more_than_10_exercises_rejected(self):
        payload = _minimal_ready()
        ids = [
            "bb_bench_press",
            "incline_db_press",
            "db_shoulder_press",
            "cable_lateral_raise",
            "tricep_pushdown",
            "pull_up",
            "seated_cable_row",
            "face_pull",
            "db_curl",
            "back_squat",
            "romanian_deadlift",
        ]
        payload["week"]["workouts"][0]["exercises"] = [
            _minimal_slot(
                slot_id=f"slot_{i}",
                order=i + 1,
                exercise_id=eid,
            )
            for i, eid in enumerate(ids)
        ]
        self.assertEqual(len(payload["week"]["workouts"][0]["exercises"]), 11)
        with self.assertRaises(ValidationError):
            parse_program_agent_v2_output(payload)

    def test_needs_review_without_review_reasons_rejected(self):
        payload = _minimal_ready(
            status="needs_review",
            requires_coach_review=True,
            review_reasons=[],
        )
        with self.assertRaises(ValidationError):
            parse_program_agent_v2_output(payload)

    def test_ready_with_requires_coach_review_true_rejected(self):
        payload = _minimal_ready(
            status="ready",
            requires_coach_review=True,
            review_reasons=["pain: knee"],
        )
        with self.assertRaises(ValidationError):
            parse_program_agent_v2_output(payload)

    def test_blocked_without_reasons_rejected(self):
        payload = _minimal_blocked(block_reasons=[])
        with self.assertRaises(ValidationError):
            parse_program_agent_v2_output(payload)

    def test_json_dumps_model_dump_succeeds(self):
        out = parse_program_agent_v2_output(_valid_ready())
        encoded = json.dumps(out.model_dump(mode="json"))
        self.assertIsInstance(encoded, str)
        self.assertIn("program_agent_v2_week1_v1", encoded)

    def test_context_models_still_work(self):
        snap = {
            "intake": {
                "primary_goal": "build_muscle",
                "experience_level": "one_to_three_years",
                "training_days": ["mon", "tue", "wed", "fri", "sat"],
                "time_per_session": 60,
                "equipment": ["full_commercial_gym"],
                "extra": {"weak_points": ["shoulders", "arms"]},
            },
            "profile": {},
            "activity": {"completed_workouts_last_28_days": 12},
            "lifts": [],
            "client_constraints": {},
        }
        ctx = build_program_agent_v2_context(snap)
        self.assertEqual(ctx.client.goal, "build_muscle")
        self.assertEqual(ctx.coach_protocol.working_sets, 2)
        json.dumps(ctx.to_prompt_dict())

    def test_ready_with_review_reasons_rejected(self):
        payload = _minimal_ready(
            status="ready",
            requires_coach_review=False,
            review_reasons=["should not be here"],
        )
        with self.assertRaises(ValidationError):
            parse_program_agent_v2_output(payload)

    def test_blocked_rejects_program_fields(self):
        payload = _minimal_blocked()
        payload["program_name"] = "Nope"
        with self.assertRaises(ValidationError):
            parse_program_agent_v2_output(payload)

    def test_unsorted_workouts_by_day_index_rejected(self):
        payload = _minimal_ready()
        payload["week"]["workouts"] = [
            _minimal_workout(
                workout_id="w1_b",
                day_index=2,
                preferred_weekday="tue",
                exercises=[_minimal_slot(slot_id="b", exercise_id="pull_up")],
            ),
            _minimal_workout(
                workout_id="w1_a",
                day_index=1,
                preferred_weekday="mon",
            ),
        ]
        with self.assertRaises(ValidationError):
            parse_program_agent_v2_output(payload)

    def test_fixture_is_deep_copy_safe(self):
        a = _valid_ready()
        b = copy.deepcopy(a)
        b["week"]["workouts"][0]["exercises"][0]["sets"] = 3
        # Original fixture payload helper still valid.
        parse_program_agent_v2_output(a)

    def test_missing_focus_rejected(self):
        payload = _minimal_ready()
        del payload["week"]["workouts"][0]["focus"]
        with self.assertRaises(ValidationError):
            parse_program_agent_v2_output(payload)

    def test_empty_focus_rejected(self):
        payload = _minimal_ready()
        payload["week"]["workouts"][0]["focus"] = []
        with self.assertRaises(ValidationError):
            parse_program_agent_v2_output(payload)

        payload = _minimal_ready()
        payload["week"]["workouts"][0]["focus"] = ["", "  ", "___"]
        with self.assertRaises(ValidationError):
            parse_program_agent_v2_output(payload)

    def test_duplicate_focus_values_normalize_and_dedupe(self):
        payload = _minimal_ready()
        payload["week"]["workouts"][0]["focus"] = [
            "Chest",
            "chest",
            " rear delts ",
            "rear_delts",
        ]
        out = parse_program_agent_v2_output(payload)
        self.assertEqual(tuple(out.week.workouts[0].focus), ("chest", "rear_delts"))

    def test_non_string_focus_rejected(self):
        payload = _minimal_ready()
        payload["week"]["workouts"][0]["focus"] = ["chest", {"area": "arms"}]
        with self.assertRaises(ValidationError):
            parse_program_agent_v2_output(payload)

    def test_non_string_warnings_rejected(self):
        payload = _minimal_ready(warnings=[123])
        with self.assertRaises(ValidationError):
            parse_program_agent_v2_output(payload)

    def test_non_string_review_reasons_rejected(self):
        payload = _minimal_ready(
            status="needs_review",
            requires_coach_review=True,
            review_reasons=[True],
        )
        with self.assertRaises(ValidationError):
            parse_program_agent_v2_output(payload)

    def test_non_string_block_reasons_rejected(self):
        payload = _minimal_blocked(block_reasons=[["missing equipment"]])
        with self.assertRaises(ValidationError):
            parse_program_agent_v2_output(payload)

    def test_fixture_exercise_ids_exist_in_v2_catalog(self):
        payload = _valid_ready()
        seen: set[str] = set()
        for workout in payload["week"]["workouts"]:
            for slot in workout["exercises"]:
                exercise_id = slot["exercise_id"]
                if exercise_id in seen:
                    continue
                seen.add(exercise_id)
                entry = get_v2_exercise(exercise_id)
                self.assertEqual(entry.id, exercise_id)

    def test_fixture_required_roles_match_ppl_upper_lower_5_skeleton(self):
        payload = _valid_ready()
        skeleton = get_split_skeleton("ppl_upper_lower_5")
        self.assertEqual(payload["split"]["split_id"], skeleton.split_id.value)
        self.assertEqual(len(payload["week"]["workouts"]), len(skeleton.workouts))

        for fixture_workout, skeleton_workout in zip(
            payload["week"]["workouts"], skeleton.workouts, strict=True
        ):
            required_roles = [
                slot.default_role_id.value
                for slot in skeleton_workout.slots
                if slot.required
            ]
            fixture_roles = [
                slot["role_id"] for slot in fixture_workout["exercises"]
            ]
            self.assertEqual(
                fixture_roles[: len(required_roles)],
                required_roles,
                msg=f"workout {fixture_workout['name']}",
            )
            for slot in fixture_workout["exercises"]:
                get_v2_exercise(slot["exercise_id"])
                self.assertEqual(
                    slot["rep_range"],
                    role_rep_range(slot["role_id"]).value,
                )

    def test_canonical_role_ids_parse(self):
        payload = _minimal_ready()
        payload["week"]["workouts"][0]["exercises"][0]["role_id"] = (
            "primary_horizontal_press"
        )
        out = parse_program_agent_v2_output(payload)
        self.assertEqual(
            out.week.workouts[0].exercises[0].role_id,
            ProgramRoleId.PRIMARY_HORIZONTAL_PRESS,
        )

    def test_invented_role_ids_rejected(self):
        payload = _minimal_ready()
        payload["week"]["workouts"][0]["exercises"][0]["role_id"] = "primary_press"
        with self.assertRaises(ValidationError):
            parse_program_agent_v2_output(payload)

    def test_canonical_split_ids_parse(self):
        payload = _minimal_ready()
        payload["split"]["split_id"] = "upper_lower_4"
        out = parse_program_agent_v2_output(payload)
        self.assertEqual(out.split.split_id, SplitId.UPPER_LOWER_4)

    def test_invented_split_ids_rejected(self):
        payload = _minimal_ready()
        payload["split"]["split_id"] = "ppl_upper_lower"
        with self.assertRaises(ValidationError):
            parse_program_agent_v2_output(payload)

    def test_primary_role_with_6_8_rejected(self):
        payload = _minimal_ready()
        slot = payload["week"]["workouts"][0]["exercises"][0]
        slot["role_id"] = "primary_horizontal_press"
        slot["rep_range"] = "6-8"
        with self.assertRaises(ValidationError):
            parse_program_agent_v2_output(payload)

    def test_secondary_role_with_3_6_rejected(self):
        payload = _minimal_ready()
        slot = payload["week"]["workouts"][0]["exercises"][0]
        slot["role_id"] = "secondary_horizontal_press"
        slot["rep_range"] = "3-6"
        with self.assertRaises(ValidationError):
            parse_program_agent_v2_output(payload)

    def test_small_muscle_role_with_6_8_rejected(self):
        payload = _minimal_ready()
        slot = payload["week"]["workouts"][0]["exercises"][0]
        slot["role_id"] = "lateral_delt_isolation"
        slot["rep_range"] = "6-8"
        with self.assertRaises(ValidationError):
            parse_program_agent_v2_output(payload)

    def test_fixture_contains_only_canonical_roles_and_valid_reps(self):
        payload = _valid_ready()
        for workout in payload["week"]["workouts"]:
            for slot in workout["exercises"]:
                self.assertIn(slot["role_id"], PROGRAM_ROLE_IDS)
                self.assertEqual(
                    slot["rep_range"],
                    role_rep_range(slot["role_id"]).value,
                )
        self.assertEqual(payload["split"]["split_id"], SplitId.PPL_UPPER_LOWER_5.value)
        parse_program_agent_v2_output(payload)

    def test_json_schema_contains_role_and_split_enums(self):
        schema = program_agent_v2_output_json_schema()
        encoded = json.dumps(schema)
        self.assertIn("primary_horizontal_press", encoded)
        self.assertIn("lat_isolation", encoded)
        self.assertIn("glute_isolation", encoded)
        self.assertIn("ppl_upper_lower_5", encoded)
        self.assertIn("arnold_6", encoded)

    def test_estimated_minutes_null_allowed_with_missing_session_review(self):
        payload = _minimal_ready(
            status="needs_review",
            requires_coach_review=True,
            review_reasons=["missing: session_minutes"],
        )
        payload["week"]["workouts"][0]["estimated_minutes"] = None
        out = parse_program_agent_v2_output(payload)
        self.assertIsNone(out.week.workouts[0].estimated_minutes)

    def test_estimated_minutes_null_rejected_without_review(self):
        payload = _minimal_ready()
        payload["week"]["workouts"][0]["estimated_minutes"] = None
        with self.assertRaises(ValidationError):
            parse_program_agent_v2_output(payload)

    def test_estimated_minutes_null_rejected_without_missing_session_reason(self):
        payload = _minimal_ready(
            status="needs_review",
            requires_coach_review=True,
            review_reasons=["pain: knee"],
        )
        payload["week"]["workouts"][0]["estimated_minutes"] = None
        with self.assertRaises(ValidationError):
            parse_program_agent_v2_output(payload)

    def test_estimated_minutes_rejects_bool_string_float_and_bounds(self):
        for bad in (True, "60", 60.0, 14, 151):
            payload = _minimal_ready()
            payload["week"]["workouts"][0]["estimated_minutes"] = bad
            with self.assertRaises(ValidationError, msg=repr(bad)):
                parse_program_agent_v2_output(payload)

    def test_proposal_models_are_frozen(self):
        out = parse_program_agent_v2_output(_minimal_ready())
        with self.assertRaises(ValidationError):
            out.program_name = "mutated"
        with self.assertRaises(AttributeError):
            out.week.workouts[0].exercises.append(  # type: ignore[attr-defined]
                out.week.workouts[0].exercises[0]
            )


if __name__ == "__main__":
    unittest.main()
