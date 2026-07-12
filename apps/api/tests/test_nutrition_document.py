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


class ShoppingListTests(unittest.TestCase):
    def test_normalize_shopping_list_rows(self):
        doc = nd.normalize_document(
            {
                "shopping_list": [
                    {"item": "chicken breast", "quantity": 3, "unit": "lb"},
                    {"item": "eggs", "quantity": 24, "unit": "each"},
                    {"item": "olive oil"},
                    {"item": "", "quantity": 1},
                    "spinach",
                    {"item": "bad qty", "quantity": "x"},
                ]
            }
        )
        items = {row["item"]: row for row in doc["shopping_list"]}
        self.assertEqual(items["chicken breast"]["quantity"], 3)
        self.assertEqual(items["chicken breast"]["unit"], "lb")
        self.assertIsNone(items["olive oil"]["quantity"])
        self.assertIn("spinach", items)
        self.assertIsNone(items["bad qty"]["quantity"])
        self.assertNotIn("", items)

    def test_markdown_renders_shopping_list_and_instacart_link(self):
        doc = nd.normalize_document(
            {
                "shopping_list": [{"item": "jasmine rice", "quantity": 2, "unit": "lb"}],
                "shopping_list_url": "https://customers.instacart.com/list/abc",
            }
        )
        self.assertEqual(doc["shopping_list_url"], "https://customers.instacart.com/list/abc")
        markdown = nd.render_markdown(doc)
        self.assertIn("## Weekly Shopping List", markdown)
        self.assertIn("- jasmine rice — 2 lb", markdown)
        self.assertIn("(https://customers.instacart.com/list/abc)", markdown)

    def test_non_http_shopping_url_dropped(self):
        doc = nd.normalize_document({"shopping_list_url": "javascript:alert(1)"})
        self.assertNotIn("shopping_list_url", doc)


class DietaryProfileTests(unittest.TestCase):
    def test_profile_from_intake(self):
        from app.services.coaching_plan_delivery import _dietary_profile

        snapshot = {
            "intake": {
                "food_restrictions": ["Vegetarian", "no pork"],
                "extra": {
                    "dietary_restrictions": ["vegetarian"],
                    "allergy_notes": "peanuts",
                    "foods_avoid": "mushrooms",
                },
            }
        }
        profile = _dietary_profile(snapshot)
        self.assertEqual(profile["dietary_pattern"], ["vegetarian"])
        self.assertIn("Vegetarian", profile["food_restrictions"])
        self.assertEqual(profile["allergy_notes"], "peanuts")
        self.assertEqual(profile["foods_to_avoid"], "mushrooms")

    def test_profile_defaults_to_eats_everything(self):
        from app.services.coaching_plan_delivery import _dietary_profile

        profile = _dietary_profile({"intake": {}})
        self.assertEqual(profile["dietary_pattern"], ["no restrictions — eats everything"])


class InstacartServiceTests(unittest.TestCase):
    def test_unconfigured_returns_none(self):
        import asyncio
        import os
        from unittest import mock

        from app.services import instacart

        with mock.patch.dict(os.environ, {"INSTACART_API_KEY": ""}):
            result = asyncio.run(
                instacart.create_shopping_list_link(title="t", items=[{"item": "rice"}])
            )
        self.assertIsNone(result)

    def test_line_item_unit_mapping(self):
        from app.services import instacart

        row = instacart._line_item({"item": "chicken breast", "quantity": 3, "unit": "lbs"})
        self.assertEqual(row["measurements"], [{"quantity": 3.0, "unit": "pound"}])
        fallback = instacart._line_item({"item": "eggs"})
        self.assertEqual(fallback["measurements"], [{"quantity": 1.0, "unit": "each"}])
        self.assertIsNone(instacart._line_item({"quantity": 2}))
