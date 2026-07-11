from __future__ import annotations

import unittest

from app.services.coaching_plan_delivery import (
    _nutrition_fallback,
    build_ten_week_program,
)


SNAPSHOT = {
    "profile": {
        "age": 29,
        "sex": "female",
        "height_inches": 66,
        "current_weight_lbs": 145,
        "goals": ["build_muscle", "lose_fat"],
        "experience_level": "intermediate",
        "available_equipment": ["barbell", "dumbbell", "machine"],
    },
    "intake": {
        "primary_goal": "fat_loss",
        "training_days": ["mon", "wed", "fri"],
        "time_per_session": 45,
        "equipment": ["full_gym"],
        "food_restrictions": ["vegetarian"],
        "injuries": "Keep knee movements pain-free.",
    },
    "activity": {"completed_workouts_last_28_days": 3, "total_completed_workouts": 25},
    "lifts": [{"exercise_name": "Hack Squat", "weight_lbs": 180, "reps": 8}],
}


class AutomatedCoachingPlanTests(unittest.TestCase):
    def test_ported_template_creates_a_ten_week_scheduled_program(self):
        program = build_ten_week_program(SNAPSHOT)

        self.assertEqual(len(program["weeks"]), 10)
        generated = [w for w in program["weeks"] if w.get("status") == "generated"]
        self.assertEqual(len(generated), 1)
        self.assertEqual(len(program["scheduled_workouts"]), 3)
        self.assertEqual(program["weeks"][0]["workouts"][0]["name"], "Full Body")
        self.assertEqual(program["weeks"][0]["label"], "Foundation")
        self.assertIn("Keep knee movements pain-free", program["weeks"][0]["workouts"][0]["exercises"][1]["notes"])

    def test_fallback_diet_respects_the_client_context(self):
        targets, markdown = _nutrition_fallback(SNAPSHOT)[:2]

        self.assertGreater(targets["protein_g"], 100)
        self.assertIn("vegetarian", markdown)
        self.assertIn("not medical advice", markdown.lower())


if __name__ == "__main__":
    unittest.main()
