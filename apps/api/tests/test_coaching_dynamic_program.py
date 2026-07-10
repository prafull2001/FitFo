# apps/api/tests/test_coaching_dynamic_program.py
"""Acceptance criteria for the dynamic FitFo program builder."""
from __future__ import annotations

import unittest

from app.data import exercise_catalog as cat
from app.services import client_training_profile as ctp
from app.services import coaching_dynamic_program as dyn

_WEEKDAYS = [0, 1, 2, 3, 4, 5, 6]


def _snapshot(days=3, goal="build_muscle", experience="one_to_three_years",
              equipment=None, extra=None, **intake_over):
    e = {"days_per_week": str(days), "session_length": "sixty_to_75"}
    if extra:
        e.update(extra)
    intake = {
        "primary_goal": goal,
        "experience_level": experience,
        "equipment": equipment if equipment is not None else ["full_commercial_gym"],
        "training_days": _WEEKDAYS[:days],
        "sessions_per_week": days,
        "extra": e,
    }
    intake.update(intake_over)
    return {"intake": intake, "profile": {}, "client_constraints": {}}


def _week1_workouts(payload):
    return payload["weeks"][0]["workouts"]


def _all_exercises(payload):
    return [
        ex
        for week in payload["weeks"]
        for wo in (week.get("workouts") or [])
        for ex in wo["exercises"]
    ]


class DynamicSplitTests(unittest.TestCase):
    """Split is determined by days/week; goal only decides the 6-day variant."""

    def test_split_by_days_per_week(self):
        expected = {
            1: dyn.SPLIT_FULL_BODY,
            2: dyn.SPLIT_FULL_BODY_AB,
            3: dyn.SPLIT_UL_FB,
            4: dyn.SPLIT_ULUL,
            5: dyn.SPLIT_PPLUL,
            6: dyn.SPLIT_PPL_X2,
        }
        for days, split in expected.items():
            payload, info = dyn.build_dynamic_program(_snapshot(days=days))
            self.assertEqual(info["selected_split"], split, f"{days} days")
            self.assertEqual(len(_week1_workouts(payload)), days, f"{days} days")

    def test_six_day_aesthetic_preference_gets_arnold(self):
        payload, info = dyn.build_dynamic_program(
            _snapshot(days=6, extra={"motivation": "I want an aesthetic bodybuilder physique"})
        )
        self.assertEqual(info["selected_split"], dyn.SPLIT_ARNOLD)
        names = [w["name"] for w in _week1_workouts(payload)]
        self.assertTrue(any("Chest + Back" in n for n in names))

    def test_same_goal_different_days_produces_different_splits(self):
        _, info3 = dyn.build_dynamic_program(_snapshot(days=3, goal="recomp"))
        _, info5 = dyn.build_dynamic_program(_snapshot(days=5, goal="recomp"))
        self.assertNotEqual(info3["selected_split"], info5["selected_split"])

    def test_goal_changes_overlay_not_split(self):
        _, info_a = dyn.build_dynamic_program(_snapshot(days=4, goal="build_muscle"))
        _, info_b = dyn.build_dynamic_program(_snapshot(days=4, goal="get_stronger"))
        self.assertEqual(info_a["selected_split"], info_b["selected_split"])
        self.assertNotEqual(info_a["goal_overlay"], info_b["goal_overlay"])


class ConstraintTests(unittest.TestCase):
    def test_avoid_exercises_never_included(self):
        payload, _ = dyn.build_dynamic_program(
            _snapshot(days=4, extra={"avoid_exercises": ["barbell_squat", "bench_press"]})
        )
        ids = {ex["exercise_id"] for ex in _all_exercises(payload)}
        self.assertNotIn("back_squat", ids)
        self.assertNotIn("bb_bench_press", ids)

    def test_equipment_respected(self):
        payload, _ = dyn.build_dynamic_program(
            _snapshot(days=3, equipment=["dumbbells", "bench"])
        )
        available = dyn.available_equipment_tokens(["dumbbells", "bench"])
        for ex in _all_exercises(payload):
            entry = cat.get_by_id(ex["exercise_id"])
            self.assertIsNotNone(entry, ex["exercise_id"])
            self.assertTrue(
                dyn._entry_usable(entry, available),
                f"{ex['name']} needs unavailable equipment",
            )

    def test_injury_blocks_and_prehab(self):
        payload, info = dyn.build_dynamic_program(
            _snapshot(
                days=4,
                extra={
                    "pain_flags": ["knee", "shoulder"],
                    "pain_severity": {"knee": "moderate", "shoulder": "moderate"},
                },
            )
        )
        ids = {ex["exercise_id"] for ex in _all_exercises(payload)}
        self.assertNotIn("back_squat", ids)
        self.assertNotIn("overhead_press", ids)
        mods = info["program_metadata"]["injury_modifications"]
        self.assertTrue(mods, "injury modifications should be recorded")
        self.assertTrue(any("stability" in m or "scapular" in m or "knee" in m.lower() for m in mods))

    def test_mild_pain_does_not_block(self):
        payload, _ = dyn.build_dynamic_program(
            _snapshot(days=4, extra={"pain_flags": ["knee"], "pain_severity": {"knee": "mild"}})
        )
        ids = {ex["exercise_id"] for ex in _all_exercises(payload)}
        self.assertIn("back_squat", ids)

    def test_no_duplicate_exercise_same_day(self):
        for days in (1, 3, 5, 6):
            payload, _ = dyn.build_dynamic_program(_snapshot(days=days))
            for wo in _week1_workouts(payload):
                names = [ex["name"] for ex in wo["exercises"]]
                self.assertEqual(len(names), len(set(names)), wo["name"])


class ProgramContentTests(unittest.TestCase):
    def test_metadata_contract(self):
        payload, info = dyn.build_dynamic_program(_snapshot(days=5, goal="recomp"))
        pm = payload["metadata"]["program_metadata"]
        for key in (
            "generation_mode", "selected_split", "goal_overlay", "why_this_split",
            "progression_model", "cardio_guidance_summary", "nutrition_pairing_summary",
            "deload_strategy", "personalization_summary", "injury_modifications",
            "substitutions", "validation_warnings", "reference_library",
        ):
            self.assertIn(key, pm)
        self.assertEqual(pm["generation_mode"], "dynamic_program_builder")
        self.assertEqual(pm["reference_library"], "all_workout_programs_29")
        self.assertEqual(pm["goal_overlay"], "recomp")
        self.assertTrue(pm["cardio_guidance_summary"])
        self.assertTrue(pm["nutrition_pairing_summary"])
        self.assertEqual(payload["metadata"]["source"], "dynamic_program_builder")

    def test_progression_cardio_nutrition_deload_present(self):
        payload, _ = dyn.build_dynamic_program(_snapshot(days=3, goal="lose_fat_keep_muscle"))
        meta = payload["metadata"]
        self.assertEqual(meta["progression_rules"]["method"], "double_progression")
        self.assertTrue(meta["cardio_rules"])
        self.assertTrue(meta["nutrition_pairing"])
        self.assertEqual(meta["deload_rules"]["week"], dyn.DELOAD_WEEK)
        self.assertIn("not medical advice", meta["nutrition_pairing"]["note"])

    def test_every_exercise_has_cue_and_substitution_group(self):
        payload, _ = dyn.build_dynamic_program(_snapshot(days=4))
        for ex in _all_exercises(payload):
            self.assertTrue(ex["notes"], ex["name"])
            self.assertTrue(ex["substitution_group"], ex["name"])

    def test_weeks_progress_and_deload(self):
        payload, _ = dyn.build_dynamic_program(_snapshot(days=3), rolling=False)
        weeks = payload["weeks"]
        self.assertEqual(len(weeks), dyn.PLANNED_WEEKS)
        self.assertIn("Technique", weeks[0]["label"])
        self.assertIn("Deload", weeks[dyn.DELOAD_WEEK - 1]["label"])
        # Under the failure protocol every week is 2 sets; the deload pulls back
        # effort (reps in reserve) rather than cutting set volume.
        deload = weeks[dyn.DELOAD_WEEK - 1]["workouts"][0]["exercises"]
        push = weeks[4]["workouts"][0]["exercises"]
        self.assertTrue(all(int(e["sets"]) == 2 for e in deload))
        self.assertTrue(any("reserve" in e["notes"].lower() for e in deload))
        self.assertTrue(any("failure" in e["notes"].lower() for e in push))

    def test_rolling_default_generates_week_one_only(self):
        payload, _ = dyn.build_dynamic_program(_snapshot(days=3))
        generated = [w for w in payload["weeks"] if w.get("status") == dyn.WEEK_STATUS_GENERATED]
        locked = [w for w in payload["weeks"] if w.get("status") == dyn.WEEK_STATUS_LOCKED]
        self.assertEqual(len(generated), 1)
        self.assertEqual(len(locked), dyn.PLANNED_WEEKS - 1)

    def test_validation_passes_clean_program(self):
        payload, info = dyn.build_dynamic_program(_snapshot(days=4))
        ctx = ctp.build_client_program_context(_snapshot(days=4))
        result = dyn.validate_generated_program(payload, ctx)
        self.assertTrue(result.ok, result.errors)

    def test_validation_catches_avoided_exercise(self):
        snap = _snapshot(days=3, extra={"avoid_exercises": ["leg_press"]})
        payload, _ = dyn.build_dynamic_program(snap)
        # Sabotage: force an avoided exercise back in.
        payload["weeks"][0]["workouts"][0]["exercises"][0] = {
            "name": "Leg Press", "exercise_id": "leg_press", "sets": "3",
            "reps": "8-12", "rest_sec": 120, "notes": "x", "substitution_group": "squat",
        }
        ctx = ctp.build_client_program_context(snap)
        result = dyn.validate_generated_program(payload, ctx)
        self.assertFalse(result.ok)
        self.assertTrue(any("Avoided exercise" in e for e in result.errors))


class DeliveryWiringTests(unittest.TestCase):
    """The generation chain: spec engine → dynamic builder → template-first."""

    def test_build_program_payload_uses_spec_engine_first(self):
        from app.services import coaching_plan_delivery as cpd

        payload, info = cpd._build_program_payload(_snapshot(days=3))
        self.assertEqual(info["generation_mode"], "spec_slot_engine_v1")
        self.assertEqual(payload["metadata"]["source"], "spec_slot_engine_v1")

    def test_spec_flag_off_falls_back_to_dynamic_builder(self):
        import os
        from app.services import coaching_plan_delivery as cpd

        original = os.environ.get("USE_SPEC_PROGRAM_ENGINE")
        os.environ["USE_SPEC_PROGRAM_ENGINE"] = "0"
        try:
            payload, info = cpd._build_program_payload(_snapshot(days=3))
            self.assertEqual(info["generation_mode"], "dynamic_program_builder")
            self.assertEqual(payload["metadata"]["source"], "dynamic_program_builder")
            self.assertIn("spec engine disabled", info.get("warnings", []))
        finally:
            if original is None:
                os.environ.pop("USE_SPEC_PROGRAM_ENGINE", None)
            else:
                os.environ["USE_SPEC_PROGRAM_ENGINE"] = original

    def test_both_flags_off_falls_back_to_template_first(self):
        import os
        from app.services import coaching_plan_delivery as cpd

        originals = {
            "USE_SPEC_PROGRAM_ENGINE": os.environ.get("USE_SPEC_PROGRAM_ENGINE"),
            "USE_DYNAMIC_PROGRAM_BUILDER": os.environ.get("USE_DYNAMIC_PROGRAM_BUILDER"),
        }
        os.environ["USE_SPEC_PROGRAM_ENGINE"] = "0"
        os.environ["USE_DYNAMIC_PROGRAM_BUILDER"] = "0"
        try:
            payload, info = cpd._build_program_payload(_snapshot(days=3))
            self.assertNotIn(
                info.get("generation_mode"),
                ("spec_slot_engine_v1", "dynamic_program_builder"),
            )
            warnings = " ".join(info.get("warnings", []))
            self.assertIn("dynamic builder disabled", warnings)
        finally:
            for key, value in originals.items():
                if value is None:
                    os.environ.pop(key, None)
                else:
                    os.environ[key] = value


if __name__ == "__main__":
    unittest.main()
