# apps/api/tests/test_client_training_profile.py
from __future__ import annotations

import unittest

from app.services import client_training_profile as ctp


def _legacy_snapshot(**overrides):
    snap = {
        "intake": {
            "primary_goal": "build_muscle",
            "experience_level": "beginner",
            "training_days": [0, 2, 4],
            "time_per_session": 60,
            "equipment": ["barbell", "dumbbells", "machines", "cables"],
            "injuries": "overhead pressing bothers my left shoulder",
            "extra": {},
        },
        "profile": {"age": 30, "height_inches": 70, "current_weight_lbs": 180,
                     "days_per_week": 3, "experience_level": "beginner"},
        "activity": {"completed_workouts_last_28_days": 8},
        "lifts": [{"exercise_name": "Barbell Bench Press", "weight_lbs": 135, "reps": 8}],
    }
    snap["intake"].update(overrides.get("intake", {}))
    return snap


class ClientTrainingProfileTests(unittest.TestCase):
    def test_builds_from_legacy_snapshot(self):
        p = ctp.build_client_training_profile(_legacy_snapshot())
        self.assertEqual(p.goal, "build_muscle")
        self.assertEqual(p.days_per_week, 3)
        self.assertEqual(p.available_days, (0, 2, 4))
        self.assertEqual(p.session_length, "sixty_to_75")
        self.assertIn("barbell", p.equipment)

    def test_pain_flags_derived_from_injuries_text(self):
        p = ctp.build_client_training_profile(_legacy_snapshot())
        self.assertIn("shoulder", p.pain_flags)
        self.assertNotIn("knee", p.pain_flags)
        self.assertTrue(p.pain_notes)

    def test_empty_intake_does_not_crash(self):
        p = ctp.build_client_training_profile({})
        self.assertTrue(p.goal)            # safe default
        self.assertGreaterEqual(p.days_per_week, 1)
        self.assertEqual(p.pain_flags, tuple())

    def test_consistency_buckets(self):
        # Semantically honest mapping over a 28-day (~4-week) window.
        cases = {
            2: "inconsistent_restart",     # ~0.5/wk
            8: "one_to_two_per_week",      # ~2/wk
            14: "three_to_four_per_week",  # ~3.5/wk
            24: "five_plus_per_week",      # ~6/wk
        }
        for completed, expected in cases.items():
            snap = _legacy_snapshot()
            snap["activity"]["completed_workouts_last_28_days"] = completed
            self.assertEqual(
                ctp.build_client_training_profile(snap).recent_consistency,
                expected,
                f"{completed} workouts/28d should bucket as {expected}",
            )

    def test_new_fields_from_extra(self):
        snap = _legacy_snapshot()
        snap["intake"]["extra"] = {
            "weak_points": ["glutes", "arms"],
            "avoid_exercises": ["overhead_press"],
            "intensity_comfort": "trains_one_to_two_rir",
            "nutrition_phase": "fat_loss_deficit",
            "current_split": "ppl",
            "keep_current_split": "yes",
            "custom_split_notes": "Push Mon, Pull Wed, Legs Fri",
        }
        p = ctp.build_client_training_profile(snap)
        self.assertEqual(p.weak_points, ("glutes", "arms"))
        self.assertIn("overhead_press", p.exercises_to_avoid)
        self.assertEqual(p.intensity_comfort, "trains_one_to_two_rir")
        self.assertEqual(p.nutrition_phase, "fat_loss_deficit")
        self.assertEqual(p.current_split, "ppl")
        self.assertTrue(p.keep_current_split)
        self.assertIn("Push Mon", p.custom_split_notes)

    def test_explicit_pain_flags_from_extra(self):
        # Explicit pain_flags win over the injuries free-text scan.
        snap = _legacy_snapshot()
        snap["intake"]["injuries"] = ""
        snap["intake"]["extra"] = {"pain_flags": ["shoulder", "lower_back"], "pain_notes": "achy left side"}
        p = ctp.build_client_training_profile(snap)
        self.assertIn("shoulder", p.pain_flags)
        self.assertIn("lower_back", p.pain_flags)
        self.assertEqual(p.pain_notes, "achy left side")

    def test_pain_falls_back_to_injuries_when_no_flags(self):
        # Legacy intakes with no explicit flags still derive from injuries text.
        snap = _legacy_snapshot()
        snap["intake"]["injuries"] = "knee pain after running"
        snap["intake"]["extra"] = {}
        p = ctp.build_client_training_profile(snap)
        self.assertIn("knee", p.pain_flags)

    def test_pain_flags_none_value_uses_fallback(self):
        # A "none" selection (or empty list) should not suppress the fallback.
        snap = _legacy_snapshot()
        snap["intake"]["injuries"] = "tweaky shoulder"
        snap["intake"]["extra"] = {"pain_flags": ["none"]}
        p = ctp.build_client_training_profile(snap)
        self.assertIn("shoulder", p.pain_flags)

    def test_explicit_days_and_session_preferred_over_derived(self):
        # When the questionnaire supplies explicit days_per_week / session_length,
        # they win over values derived from training_days / time_per_session.
        snap = _legacy_snapshot()
        snap["intake"]["training_days"] = [0, 2, 4]   # would derive 3 days
        snap["intake"]["time_per_session"] = 60       # would derive fortyfive_to_60
        snap["intake"]["extra"] = {"days_per_week": "5", "session_length": "under_45"}
        p = ctp.build_client_training_profile(snap)
        self.assertEqual(p.days_per_week, 5)
        self.assertEqual(p.session_length, "under_45")
        # available_days still reflects the actual selected training days.
        self.assertEqual(p.available_days, (0, 2, 4))

    def test_invalid_explicit_values_fall_back_to_derived(self):
        # Garbage / out-of-range explicit values must not break legacy derivation.
        snap = _legacy_snapshot()
        snap["intake"]["training_days"] = [0, 2, 4]
        snap["intake"]["time_per_session"] = 50
        snap["intake"]["extra"] = {"days_per_week": "nine", "session_length": "bogus"}
        p = ctp.build_client_training_profile(snap)
        self.assertEqual(p.days_per_week, 3)              # from training_days
        self.assertEqual(p.session_length, "fortyfive_to_60")  # from minutes (50)

    def test_validate_returns_list(self):
        p = ctp.build_client_training_profile(_legacy_snapshot())
        self.assertIsInstance(ctp.validate_client_training_profile(p), list)

    def test_validate_flags_invalid_profile(self):
        # A directly-constructed invalid profile must surface issues.
        bad = ctp.ClientTrainingProfile(goal="not_a_real_goal", days_per_week=0)
        issues = ctp.validate_client_training_profile(bad)
        self.assertTrue(issues)
        self.assertTrue(any("goal" in i for i in issues))
        self.assertTrue(any("days_per_week" in i for i in issues))


if __name__ == "__main__":
    unittest.main()
