from __future__ import annotations

import unittest

from app.services import nutrition_document as nd
from app.services.coaching_plan_delivery import _nutrition_fallback

SNAPSHOT = {
    "profile": {
        "name": "Xavier",
        "age": 29,
        "sex": "male",
        "height_inches": 68,
        "current_weight_lbs": 195,
        "experience_level": "intermediate",
        "available_equipment": ["barbell", "dumbbell", "machine"],
    },
    "intake": {
        "primary_goal": "fat_loss",
        "training_days": ["mon", "wed", "fri"],
        "time_per_session": 70,
        "equipment": ["full_gym"],
        "food_restrictions": ["vegetarian"],
        "injuries": "Keep knee movements pain-free.",
    },
    "activity": {"completed_workouts_last_28_days": 3, "total_completed_workouts": 25},
    "lifts": [{"exercise_name": "Hack Squat", "weight_lbs": 180, "reps": 8}],
}


class NutritionDocumentTests(unittest.TestCase):
    def test_fallback_returns_structured_document(self):
        targets, markdown, document = _nutrition_fallback(SNAPSHOT)
        self.assertGreater(targets["protein_g"], 100)
        self.assertIn("vegetarian", markdown.lower())
        self.assertEqual(document["version"], 1)
        self.assertTrue(document["client_snapshot"])
        self.assertTrue(document["macro_table"]["rows"])
        self.assertGreaterEqual(len(document["meals"]), 3)
        self.assertEqual(len(document["sections"]), 4)

    def test_render_round_trip(self):
        _, _, document = _nutrition_fallback(SNAPSHOT)
        markdown = nd.render_markdown(document)
        parsed = nd.parse_legacy_markdown(markdown, fallback_title=document["title"])
        self.assertEqual(parsed["title"], document["title"])
        self.assertGreaterEqual(len(parsed["client_snapshot"]), 1)
        self.assertGreaterEqual(len(parsed["macro_table"]["rows"]), 1)

    def test_normalize_enforces_section_order(self):
        raw = {
            "title": "Plan",
            "sections": [
                {"id": "adherence", "title": "Tips", "blocks": [{"type": "paragraph", "text": "Stay consistent."}]},
            ],
        }
        doc = nd.normalize_document(raw)
        self.assertEqual([section["id"] for section in doc["sections"]], list(nd.SECTION_ORDER))


if __name__ == "__main__":
    unittest.main()
