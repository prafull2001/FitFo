from __future__ import annotations

import unittest

from app.services import coaching_template_adapter as adapter
from app.services import coaching_template_library as lib
from app.services.client_training_profile import ClientTrainingProfile as P
from app.data import exercise_catalog as cat


def _p(**kw):
    base = dict(goal="build_muscle", experience_level="three_to_twelve_months",
                days_per_week=3, available_days=(0, 2, 4),
                equipment=("barbell", "dumbbell", "machine", "cable"),
                session_length="sixty_to_75")
    base.update(kw)
    return P(**base)


class AdapterTests(unittest.TestCase):
    def setUp(self):
        self.template = lib.get_template("foundation_hypertrophy")

    def test_output_shape_matches_legacy_contract(self):
        draft = adapter.adapt_template_to_client(self.template, _p())
        payload = adapter.to_program_payload(draft)
        for key in ("name", "description", "weeks", "scheduled_workouts",
                    "sessions_per_week", "time_per_session", "equipment", "metadata"):
            self.assertIn(key, payload)
        item = payload["scheduled_workouts"][0]
        for key in ("week", "day", "weekday", "label", "muscles", "sets", "reps", "duration", "exercises", "note"):
            self.assertIn(key, item)

    def test_weeks_count_matches_template_length(self):
        draft = adapter.adapt_template_to_client(self.template, _p())
        self.assertEqual(len(draft.weeks), self.template.length_weeks)

    def test_all_exercises_resolve_or_warn(self):
        draft = adapter.adapt_template_to_client(self.template, _p())
        for w in draft.weeks:
            for wo in w["workouts"]:
                for ex in wo["exercises"]:
                    if ex.get("exercise_id"):
                        self.assertIsNotNone(cat.get_by_id(ex["exercise_id"]))

    def test_shoulder_pain_swaps_overhead_press(self):
        draft = adapter.adapt_template_to_client(self.template, _p(pain_flags=("shoulder",)))
        names = [ex["name"].lower() for w in draft.weeks for wo in w["workouts"] for ex in wo["exercises"]]
        # Overhead/barbell pressing should be swapped to a shoulder-friendly variant.
        self.assertFalse(any("overhead press" == n for n in names))
        self.assertTrue(any("substituted" in s.lower() and "shoulder" in s.lower()
                            for s in draft.adaptation_summary))

    def test_lower_back_pain_swaps_hinge_and_squat(self):
        draft = adapter.adapt_template_to_client(self.template, _p(pain_flags=("lower_back",)))
        names = [ex["name"].lower() for w in draft.weeks for wo in w["workouts"] for ex in wo["exercises"]]
        self.assertFalse(any("romanian deadlift" in n for n in names))
        self.assertFalse(any("barbell back squat" in n for n in names))

    def test_avoid_exercise_substituted(self):
        draft = adapter.adapt_template_to_client(self.template, _p(exercises_to_avoid=("barbell_squat",)))
        names = [ex["name"].lower() for w in draft.weeks for wo in w["workouts"] for ex in wo["exercises"]]
        self.assertFalse(any("barbell back squat" in n for n in names))

    def test_no_machines_substitutes_machine_movements(self):
        draft = adapter.adapt_template_to_client(
            self.template, _p(equipment=("barbell", "dumbbell")))
        # Adductor machine / leg press should be swapped or warned, never left as machine-only.
        self.assertTrue(draft.warnings or draft.adaptation_summary)

    def test_deload_week_present_when_template_has_one(self):
        ul = lib.get_template("upper_lower_hypertrophy")
        draft = adapter.adapt_template_to_client(ul, _p(experience_level="one_to_three_years", days_per_week=4))
        labels = [w["label"].lower() for w in draft.weeks]
        self.assertTrue(any("deload" in l for l in labels))

    def test_under_45_caps_exercises(self):
        draft = adapter.adapt_template_to_client(self.template, _p(session_length="under_45"))
        for w in draft.weeks:
            for wo in w["workouts"]:
                self.assertLessEqual(len(wo["exercises"]), 5)


if __name__ == "__main__":
    unittest.main()
