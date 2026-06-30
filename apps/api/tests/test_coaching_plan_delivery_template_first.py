# apps/api/tests/test_coaching_plan_delivery_template_first.py
from __future__ import annotations

import unittest
from unittest.mock import patch

from app.services import client_training_profile as ctp
from app.services import coaching_plan_delivery as cpd


def _snapshot(**intake):
    base = {
        "intake": {
            "primary_goal": "build_muscle", "experience_level": "beginner",
            "training_days": [0, 2, 4], "time_per_session": 60,
            "equipment": ["barbell", "dumbbells", "machines", "cables"],
            "injuries": "", "extra": {},
        },
        "profile": {"age": 30, "height_inches": 70, "current_weight_lbs": 180, "days_per_week": 3},
        "activity": {"completed_workouts_last_28_days": 8},
        "lifts": [],
    }
    base["intake"].update(intake)
    return base


class TemplateFirstWiringTests(unittest.TestCase):
    def test_build_template_first_program_payload_shape(self):
        payload, info = cpd.build_template_first_program(_snapshot())
        for key in ("name", "weeks", "scheduled_workouts", "sessions_per_week",
                    "time_per_session", "metadata", "description", "equipment"):
            self.assertIn(key, payload)
        self.assertEqual(info["selected_template_id"], "foundation_hypertrophy")
        self.assertTrue(info["match_reasons"])

    def test_scheduled_plan_handles_structured_exercises(self):
        item = {
            "week": 1, "day": 1, "weekday": 0, "label": "Full Body A",
            "muscles": ["legs"], "sets": 3, "reps": "5-9", "duration": 60, "note": "go",
            "exercises": [
                {"name": "Barbell Back Squat", "exercise_id": "back_squat",
                 "sets": "3", "reps": "5-9", "rest_sec": 180, "notes": "drive up"},
            ],
        }
        plan = cpd._scheduled_workout_plan(item, "build_muscle")
        ex = plan["blocks"][0]["exercises"][0]
        self.assertEqual(ex["name"], "Barbell Back Squat")
        self.assertEqual(str(ex["sets"]), "3")

    def test_scheduled_plan_still_handles_legacy_string_exercises(self):
        item = {"label": "Full Body", "sets": 3, "reps": 10, "duration": 45,
                "muscles": ["legs"], "exercises": ["Leg Press", "Lat Pulldown"], "note": "x"}
        plan = cpd._scheduled_workout_plan(item, "build_muscle")
        self.assertEqual(len(plan["blocks"][0]["exercises"]), 2)
        self.assertEqual(plan["blocks"][0]["exercises"][0]["name"], "Leg Press")

    def test_foundation_hypertrophy_payload_has_8_weeks(self):
        # Foundation template is 8 weeks; the "Week X of N" denominator must be 8, not 10.
        payload, info = cpd.build_template_first_program(_snapshot())
        self.assertEqual(info["selected_template_id"], "foundation_hypertrophy")
        self.assertEqual(len(payload["weeks"]), 8,
                         "foundation_hypertrophy should produce exactly 8 program weeks")
        # Verify that the delivery code's total_weeks computation would yield 8 (not PROGRAM_WEEKS=10).
        total_weeks = len(payload["weeks"]) or cpd.PROGRAM_WEEKS
        self.assertEqual(total_weeks, 8,
                         "total_weeks derived from payload should be 8, not the legacy PROGRAM_WEEKS constant")

    def test_intake_extra_threads_through_snapshot_to_profile(self):
        # Plumbing proof: questionnaire fields stored in intake.extra survive
        # build_context_snapshot and reach the parsed ClientTrainingProfile.
        intake_row = {
            "primary_goal": "build_muscle",
            "experience_level": "intermediate",
            "time_per_session": 60,
            "equipment": ["barbell", "dumbbells"],
            "injuries": "",
            "extra": {
                "training_days": ["mon", "wed", "fri"],
                "weak_points": ["glutes", "arms"],
                "intensity_comfort": "trains_one_to_two_rir",
                "avoid_exercises": ["overhead_press"],
                "recovery": {"sleep": "under_5", "stress": "high"},
                "pain_flags": ["shoulder"],
                "nutrition_phase": "fat_loss_deficit",
                # a non-whitelisted key must NOT leak through
                "junk_field": "should_be_dropped",
            },
        }
        with patch.object(cpd.supabase_db, "get_profile_by_id", return_value={}), \
             patch.object(cpd.supabase_db, "get_profile_onboarding", return_value={"days_per_week": 4}), \
             patch.object(cpd.supabase_db, "list_body_weight_entries", return_value=[]), \
             patch.object(cpd.supabase_db, "list_completed_workouts", return_value=[]), \
             patch.object(cpd.supabase_db, "fetch_lift_set_logs_latest_snapshot", return_value=[]):
            snap = cpd.build_context_snapshot(profile_id="p1", client={}, intake=intake_row)

        # Whitelisted extra keys are threaded into the snapshot; junk is not.
        snap_extra = snap["intake"]["extra"]
        self.assertEqual(snap_extra["weak_points"], ["glutes", "arms"])
        self.assertEqual(snap_extra["intensity_comfort"], "trains_one_to_two_rir")
        self.assertNotIn("junk_field", snap_extra)

        # And they reach the parsed profile the matcher consumes.
        profile = ctp.build_client_training_profile(snap)
        self.assertEqual(profile.weak_points, ("glutes", "arms"))
        self.assertEqual(profile.intensity_comfort, "trains_one_to_two_rir")
        self.assertIn("overhead_press", profile.exercises_to_avoid)
        self.assertIn("shoulder", profile.pain_flags)
        self.assertEqual(profile.recovery.get("sleep"), "under_5")
        self.assertEqual(profile.nutrition_phase, "fat_loss_deficit")

    def test_flag_default_off(self):
        import os
        original = os.environ.pop("USE_TEMPLATE_FIRST_PROGRAMS", None)
        try:
            # unset → default OFF (template-first is opt-in)
            self.assertFalse(cpd._use_template_first(), "unset should default to False")

            # all canonical truthy values opt in
            for val in ("1", "true", "yes", "on", "TRUE"):
                os.environ["USE_TEMPLATE_FIRST_PROGRAMS"] = val
                self.assertTrue(cpd._use_template_first(), f"{val!r} should be truthy")

            # all canonical falsy values (and empty) keep legacy behavior
            for val in ("0", "false", "no", "off", ""):
                os.environ["USE_TEMPLATE_FIRST_PROGRAMS"] = val
                self.assertFalse(cpd._use_template_first(), f"{val!r} should be falsy")
        finally:
            if original is None:
                os.environ.pop("USE_TEMPLATE_FIRST_PROGRAMS", None)
            else:
                os.environ["USE_TEMPLATE_FIRST_PROGRAMS"] = original


if __name__ == "__main__":
    unittest.main()
