from __future__ import annotations

import unittest

from app.services import coaching_template_adapter as adapter
from app.services import coaching_goal_anchors as ga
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
        # Collect all exercise ids and names from all weeks.
        ex_ids = [ex["exercise_id"] for w in draft.weeks for wo in w["workouts"] for ex in wo["exercises"]]
        names = [ex["name"].lower() for w in draft.weeks for wo in w["workouts"] for ex in wo["exercises"]]
        # Foundation Day C has "Seated Dumbbell Shoulder Press" (db_shoulder_press) in the
        # vertical_push slot — shoulder pain should swap it to a shoulder-friendly variant.
        self.assertFalse(any(eid == "db_shoulder_press" for eid in ex_ids),
                         "db_shoulder_press should have been swapped out for shoulder pain")
        self.assertFalse(any("seated dumbbell shoulder press" in n for n in names),
                         "Seated Dumbbell Shoulder Press should not appear when shoulder pain is flagged")
        self.assertTrue(any("shoulder" in s.lower() for s in draft.adaptation_summary))

    def test_lower_back_pain_regresses_squat_pattern(self):
        draft = adapter.adapt_template_to_client(
            self.template,
            _p(pain_flags=("lower_back",)),
            goal_detail="squat 300",
        )
        names = [ex["name"].lower() for w in draft.weeks for wo in w["workouts"] for ex in wo["exercises"]]
        ids = [ex["exercise_id"] for w in draft.weeks for wo in w["workouts"] for ex in wo["exercises"]]
        self.assertFalse(any("barbell back squat" in n for n in names))
        self.assertTrue(
            any(eid in ga.REGRESSION_CHAINS["squat"] for eid in ids if eid),
            "A squat-pattern regression should remain when lower back pain is flagged",
        )

    def test_avoid_exercise_substituted(self):
        draft = adapter.adapt_template_to_client(self.template, _p(exercises_to_avoid=("barbell_squat",)))
        names = [ex["name"].lower() for w in draft.weeks for wo in w["workouts"] for ex in wo["exercises"]]
        self.assertFalse(any("barbell back squat" in n for n in names))

    def test_avoid_barbell_squat_does_not_remove_leg_press(self):
        # Avoiding "barbell_squat" should displace only back_squat (exercise_id="back_squat"),
        # not Leg Press or Hack Squat which are different exercises in the squat group.
        draft = adapter.adapt_template_to_client(self.template, _p(exercises_to_avoid=("barbell_squat",)))
        ex_ids = [ex["exercise_id"] for w in draft.weeks for wo in w["workouts"] for ex in wo["exercises"]]
        names = [ex["name"].lower() for w in draft.weeks for wo in w["workouts"] for ex in wo["exercises"]]
        # Leg Press must survive in the plan (it was not avoided).
        self.assertIn("leg_press", ex_ids,
                      "Leg Press should remain in the plan when only barbell_squat is avoided")
        # No bogus self-substitution summary lines.
        self.assertFalse(
            any("leg press" in s.lower() and "leg press" in s.lower()
                and s.lower().count("leg press") >= 2
                for s in draft.adaptation_summary),
            "Should not record 'substituted leg press for leg press' in adaptation summary",
        )

    def test_no_machines_substitutes_machine_movements(self):
        draft = adapter.adapt_template_to_client(
            self.template, _p(equipment=("barbell", "dumbbell")))
        # Adductor machine / leg press should be swapped or warned, never left as machine-only.
        self.assertTrue(draft.warnings or draft.adaptation_summary)

    def test_dual_tagged_cable_machine_exercises_substituted_or_warned(self):
        # lat_pulldown and seated_cable_row have equipment=("cable","machine") and are BOTH
        # machine and cable — exercises that previously escaped the old single-tag check.
        # A profile with only barbell+dumbbell (no machine, no cable) must either receive a
        # non-cable/machine substitute or a warning for each such slot; never a silent keep.
        profile = _p(equipment=("barbell", "dumbbell"))
        draft = adapter.adapt_template_to_client(self.template, profile)
        all_exercise_ids = {ex["exercise_id"] for w in draft.weeks for wo in w["workouts"] for ex in wo["exercises"]}
        all_names = {ex["name"].lower() for w in draft.weeks for wo in w["workouts"] for ex in wo["exercises"]}
        gym_only_kept = {"lat_pulldown", "seated_cable_row"} & all_exercise_ids
        # Any gym-only exercise kept in place must have a corresponding warning.
        for eid in gym_only_kept:
            name_lower = next((ex["name"].lower() for w in draft.weeks for wo in w["workouts"]
                               for ex in wo["exercises"] if ex.get("exercise_id") == eid), eid)
            self.assertTrue(
                any(name_lower in w.lower() or eid.replace("_", " ") in w.lower() for w in draft.warnings),
                f"'{eid}' kept for a barbell/dumbbell-only client but no warning was recorded",
            )

    def test_deload_week_present_when_template_has_one(self):
        ul = lib.get_template("upper_lower_hypertrophy")
        draft = adapter.adapt_template_to_client(
            ul, _p(experience_level="one_to_three_years", days_per_week=4), rolling=False
        )
        labels = [w["label"].lower() for w in draft.weeks]
        self.assertTrue(any("deload" in l for l in labels))

    def test_under_45_caps_exercises(self):
        draft = adapter.adapt_template_to_client(self.template, _p(session_length="under_45"))
        for w in draft.weeks:
            for wo in w["workouts"]:
                self.assertLessEqual(len(wo["exercises"]), 5)

    def test_bodyweight_compounds_upgraded_for_gym_client(self):
        bw = lib.get_template("bodyweight_anywhere")
        draft = adapter.adapt_template_to_client(
            bw,
            _p(equipment=("full_commercial_gym", "barbell", "dumbbells", "machines", "cables")),
            rolling=False,
        )
        ids = [ex["exercise_id"] for w in draft.weeks for wo in w["workouts"] for ex in wo["exercises"]]
        self.assertNotIn("push_up", ids)
        self.assertTrue(any("upgraded" in s.lower() for s in draft.adaptation_summary))


if __name__ == "__main__":
    unittest.main()
