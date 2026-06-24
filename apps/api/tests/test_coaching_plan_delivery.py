from __future__ import annotations

import unittest
from datetime import datetime, timezone

from app.services.coaching_plan_delivery import (
    MAX_DELIVERY_HOURS,
    MIN_DELIVERY_HOURS,
    _delivery_at,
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
        self.assertEqual(len(program["scheduled_workouts"]), 30)
        self.assertEqual(program["weeks"][0]["workouts"][0]["name"], "Full Body")
        self.assertEqual(program["weeks"][3]["label"], "Deload")
        self.assertIn("Keep knee movements pain-free", program["weeks"][0]["workouts"][0]["exercises"][1]["notes"])

    def test_delivery_window_stays_within_the_promised_range(self):
        now = datetime(2026, 6, 24, 12, tzinfo=timezone.utc)
        earliest = _delivery_at(now, MIN_DELIVERY_HOURS)
        latest = _delivery_at(now, MAX_DELIVERY_HOURS)

        self.assertEqual((earliest - now).total_seconds(), MIN_DELIVERY_HOURS * 3600)
        self.assertEqual((latest - now).total_seconds(), MAX_DELIVERY_HOURS * 3600)

    def test_fallback_diet_respects_the_client_context(self):
        targets, markdown = _nutrition_fallback(SNAPSHOT)

        self.assertGreater(targets["protein_g"], 100)
        self.assertIn("vegetarian", markdown)
        self.assertIn("medical nutrition advice", markdown)


if __name__ == "__main__":
    unittest.main()
