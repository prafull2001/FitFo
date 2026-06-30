from __future__ import annotations

import os
import unittest

from app.data import exercise_catalog as cat
from app.services import coaching_plan_delivery as cpd
from app.services import coaching_template_library as lib


class AcceptanceTests(unittest.TestCase):
    def test_every_resolvable_exercise_id_is_valid_across_templates(self):
        bad = []
        for t in lib.get_templates():
            for d in t.days:
                for ex in d.exercises:
                    if ex.exercise_id and cat.get_by_id(ex.exercise_id) is None:
                        bad.append(f"{t.template_id}/{ex.exercise_name}:{ex.exercise_id}")
        self.assertEqual(bad, [], f"invalid catalog ids: {bad}")

    def test_full_pipeline_produces_program_and_schedule(self):
        snap = {
            "intake": {
                "primary_goal": "build_muscle", "experience_level": "beginner",
                "training_days": [0, 2, 4], "time_per_session": 60,
                "equipment": ["barbell", "dumbbells", "machines", "cables"],
                "injuries": "tweak in my left knee, avoid deep lunges", "extra": {},
            },
            "profile": {"age": 35, "height_inches": 69, "current_weight_lbs": 175, "days_per_week": 3},
            "activity": {"completed_workouts_last_28_days": 6},
            "lifts": [],
        }
        payload, info = cpd.build_template_first_program(snap)
        self.assertEqual(info["selected_template_id"], "foundation_hypertrophy")
        self.assertTrue(payload["weeks"])
        self.assertTrue(payload["scheduled_workouts"])
        # Payload mirrors the legacy contract Task 5 depends on.
        for key in ("name", "description", "weeks", "scheduled_workouts",
                    "sessions_per_week", "time_per_session", "equipment", "metadata"):
            self.assertIn(key, payload)
        # Knee pain should have produced a substitution or a recorded warning.
        self.assertTrue(info["adaptation_summary"] or info["warnings"])
        # The job-debugging match metadata is attached.
        self.assertEqual(payload["metadata"]["match_info"]["selected_template_id"],
                         "foundation_hypertrophy")

    def test_legacy_path_still_builds_when_flag_off(self):
        prev = os.environ.get("USE_TEMPLATE_FIRST_PROGRAMS")
        os.environ["USE_TEMPLATE_FIRST_PROGRAMS"] = "0"
        try:
            self.assertFalse(cpd._use_template_first())
            snap = {
                "intake": {"primary_goal": "build_muscle", "training_days": [0, 2, 4],
                           "time_per_session": 45, "equipment": ["dumbbells"]},
                "profile": {"days_per_week": 3}, "activity": {}, "lifts": [],
            }
            legacy = cpd.build_ten_week_program(snap)
            self.assertIn("scheduled_workouts", legacy)
            self.assertTrue(legacy["weeks"])
        finally:
            if prev is None:
                os.environ.pop("USE_TEMPLATE_FIRST_PROGRAMS", None)
            else:
                os.environ["USE_TEMPLATE_FIRST_PROGRAMS"] = prev


if __name__ == "__main__":
    unittest.main()
