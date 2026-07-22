"""Nutrition MVP: itemized AI parsing, FDC food mapping, in-process meal plans."""

from __future__ import annotations

import os
import unittest
from unittest import mock

from app.services import fdc_foods, meal_plan_ai, nutrition_ai


class ParseResultNormalizationTests(unittest.TestCase):
    def test_itemized_result_matches_mobile_shape(self):
        parsed = {
            "meal_name": "Chicken and rice",
            "items": [
                {
                    "name": "Chicken breast",
                    "amount": 150,
                    "unit": "g",
                    "calories": 248,
                    "protein": 46.5,
                    "carbs": 0,
                    "fat": 5,
                    "confidence": "high",
                    "assumptions": ["assumed grilled"],
                },
                {
                    "name": "White rice",
                    "amount": 1,
                    "unit": "cup",
                    "calories": 205,
                    "protein": 4,
                    "carbs": 45,
                    "fat": 0.4,
                    "confidence": "medium",
                },
            ],
            "tip": "Nice protein hit.",
        }
        result = nutrition_ai._normalize_parse_result(parsed, "chicken and rice")
        self.assertEqual(result["meal_name"], "Chicken and rice")
        self.assertEqual(len(result["items"]), 2)
        self.assertEqual(result["items"][0]["protein"], 46)  # 46.5 -> banker's rounding
        self.assertEqual(result["total"]["calories"], 453)
        self.assertEqual(result["total"]["protein"], 50)
        # Legacy flat keys stay in sync with the total.
        self.assertEqual(result["calories"], 453)
        self.assertEqual(result["protein_g"], 50)
        self.assertEqual(result["confidence"], "medium")  # high + medium -> medium

    def test_legacy_flat_response_is_wrapped_as_single_item(self):
        parsed = {"meal_name": "Burrito", "calories": 650, "protein_g": 35, "carbs_g": 70, "fat_g": 25}
        result = nutrition_ai._normalize_parse_result(parsed, "burrito")
        self.assertEqual(len(result["items"]), 1)
        self.assertEqual(result["items"][0]["name"], "Burrito")
        self.assertEqual(result["total"]["calories"], 650)

    def test_low_confidence_item_drags_overall_down(self):
        parsed = {
            "items": [
                {"name": "Mystery casserole", "calories": 400, "protein": 20, "carbs": 30, "fat": 20, "confidence": "low"},
                {"name": "Apple", "calories": 95, "protein": 0, "carbs": 25, "fat": 0, "confidence": "high"},
            ],
        }
        result = nutrition_ai._normalize_parse_result(parsed, "dinner")
        self.assertEqual(result["confidence"], "low")

    def test_nameless_items_are_dropped(self):
        parsed = {"items": [{"name": "  ", "calories": 100}, {"name": "Egg", "calories": 70}]}
        result = nutrition_ai._normalize_parse_result(parsed, "eggs")
        self.assertEqual([i["name"] for i in result["items"]], ["Egg"])

    def test_zero_macro_named_items_get_estimated(self):
        parsed = {
            "items": [
                {"name": "Grilled chicken breast", "amount": 150, "unit": "g", "calories": 0, "protein": 0, "carbs": 0, "fat": 0},
            ],
        }
        result = nutrition_ai._normalize_parse_result(parsed, "chicken")
        self.assertEqual(len(result["items"]), 1)
        item = result["items"][0]
        self.assertGreater(item["calories"], 0)
        self.assertGreater(item["protein"], 0)
        self.assertEqual(item["confidence"], "low")
        self.assertGreater(result["total"]["calories"], 0)

    def test_atwater_fills_missing_calories_from_macros(self):
        parsed = {
            "items": [
                {"name": "Whey scoop", "calories": None, "protein": 25, "carbs": 3, "fat": 1},
            ],
        }
        result = nutrition_ai._normalize_parse_result(parsed, "shake")
        self.assertEqual(result["items"][0]["calories"], 25 * 4 + 3 * 4 + 1 * 9)

    def test_legitimate_zero_carbs_preserved(self):
        parsed = {
            "items": [
                {"name": "Chicken breast", "calories": 165, "protein": 31, "carbs": 0, "fat": 4},
            ],
        }
        result = nutrition_ai._normalize_parse_result(parsed, "chicken")
        self.assertEqual(result["items"][0]["carbs"], 0)
        self.assertEqual(result["items"][0]["calories"], 165)

    def test_fallback_parse_never_returns_empty_zeros(self):
        result = nutrition_ai._fallback_parse("chicken and rice")
        self.assertEqual(result["source"], "fallback")
        self.assertTrue(result["items"])
        self.assertGreater(result["total"]["calories"], 0)
        self.assertGreater(result["protein_g"], 0)

    def test_fallback_parse_splits_multi_food_description(self):
        result = nutrition_ai._fallback_parse("eggs and oatmeal")
        self.assertGreaterEqual(len(result["items"]), 1)
        self.assertGreater(sum(i["calories"] for i in result["items"]), 0)


class FdcFoodMappingTests(unittest.TestCase):
    def test_parse_fdc_food_id(self):
        self.assertEqual(fdc_foods.parse_fdc_food_id("fdc:12345"), 12345)
        self.assertEqual(fdc_foods.parse_fdc_food_id("FDC:9"), 9)
        self.assertIsNone(fdc_foods.parse_fdc_food_id("staple-chicken"))
        self.assertIsNone(fdc_foods.parse_fdc_food_id("fdc:abc"))
        self.assertIsNone(fdc_foods.parse_fdc_food_id(None))

    def test_branded_row_scales_per_100g_to_serving(self):
        row = {
            "fdc_id": 123,
            "description": "GREEK YOGURT, PLAIN",
            "brand_name": "Oikos",
            "data_type": "Branded",
            "serving_size": 170,
            "serving_size_unit": "g",
            "household_serving_fulltext": "1 container",
            "calories_per_100g": 59,
            "protein_g_per_100g": 10.2,
            "carbs_g_per_100g": 3.6,
            "fat_g_per_100g": 0.4,
        }
        item = fdc_foods.serialize_food_row(row)
        self.assertEqual(item["id"], "fdc:123")
        self.assertEqual(item["name"], "Greek Yogurt, Plain")  # de-shouted
        self.assertEqual(item["brand"], "Oikos")
        self.assertEqual(item["kcal_per_serving"], round(59 * 1.7, 1))
        self.assertEqual(item["protein_g"], round(10.2 * 1.7, 1))
        self.assertEqual(item["serving_size_g"], 170)
        self.assertIn("1 container", item["serving_size_label"])
        self.assertTrue(item["verified"])

    def test_unbranded_row_presents_per_100g(self):
        row = {
            "fdc_id": 5,
            "description": "Chicken, broilers or fryers, breast, meat only, cooked, roasted",
            "data_type": "SR Legacy",
            "calories_per_100g": 165,
            "protein_g_per_100g": 31,
            "carbs_g_per_100g": 0,
            "fat_g_per_100g": 3.6,
        }
        item = fdc_foods.serialize_food_row(row)
        self.assertEqual(item["kcal_per_serving"], 165)
        self.assertEqual(item["serving_size_g"], 100.0)
        self.assertEqual(item["serving_size_label"], "100 g")
        self.assertIsNone(item["brand"])

    def test_missing_calories_imputed_from_macros(self):
        row = {
            "fdc_id": 99,
            "description": "Whey protein powder",
            "calories_per_100g": None,
            "protein_g_per_100g": 80,
            "carbs_g_per_100g": 8,
            "fat_g_per_100g": 4,
        }
        item = fdc_foods.serialize_food_row(row)
        self.assertEqual(item["kcal_per_serving"], 80 * 4 + 8 * 4 + 4 * 9)
        self.assertFalse(item.get("nutrients_incomplete"))

    def test_fully_empty_nutrients_marked_incomplete(self):
        row = {
            "fdc_id": 1,
            "description": "Mystery powder",
            "calories_per_100g": None,
            "protein_g_per_100g": None,
            "carbs_g_per_100g": None,
            "fat_g_per_100g": None,
        }
        item = fdc_foods.serialize_food_row(row)
        self.assertTrue(item.get("nutrients_incomplete"))
        self.assertIsNone(item["kcal_per_serving"])


class MealPlanAiTests(unittest.TestCase):
    def test_split_across_slots_sums_to_targets(self):
        targets = {"calories": 2400, "protein_g": 180, "carbs_g": 250, "fat_g": 80}
        splits = meal_plan_ai.split_across_slots(targets, ["breakfast", "lunch", "dinner"])
        self.assertEqual([s["slot"] for s in splits], ["breakfast", "lunch", "dinner"])
        self.assertAlmostEqual(sum(s["calories"] for s in splits), 2400, delta=3)
        self.assertAlmostEqual(sum(s["protein_g"] for s in splits), 180, delta=3)
        # lunch/dinner weighted heavier than breakfast
        self.assertGreater(splits[1]["calories"], splits[0]["calories"])

    def test_validate_recipe_structure(self):
        good = {
            "slot": "lunch",
            "name": "Chicken rice bowl",
            "ingredients": [{"item": "chicken breast", "amount": 150, "unit": "g"}],
            "instructions": ["Season the chicken.", "Grill 6 min per side.", "Serve over rice."],
            "servings": 1,
        }
        self.assertTrue(meal_plan_ai.validate_recipe_structure(good))
        self.assertFalse(meal_plan_ai.validate_recipe_structure({**good, "name": "ab"}))
        self.assertFalse(meal_plan_ai.validate_recipe_structure({**good, "ingredients": []}))
        self.assertFalse(
            meal_plan_ai.validate_recipe_structure(
                {**good, "ingredients": [{"item": "rice", "amount": 0, "unit": "g"}]}
            )
        )
        self.assertFalse(meal_plan_ai.validate_recipe_structure({**good, "instructions": []}))
        self.assertFalse(meal_plan_ai.validate_recipe_structure({**good, "servings": 50}))
        self.assertFalse(meal_plan_ai.validate_recipe_structure(None))

    def test_extract_recipes_handles_prose_wrapped_json(self):
        content = 'Sure! Here you go: {"recipes": [{"slot": "lunch"}]} Hope that helps.'
        recipes = meal_plan_ai._extract_recipes(content)
        self.assertEqual(recipes, [{"slot": "lunch"}])
        with self.assertRaises(meal_plan_ai.MealPlanGenerationError):
            meal_plan_ai._extract_recipes("no json here")

    def test_generate_recipes_without_api_key_falls_back(self):
        specs = meal_plan_ai.split_across_slots(
            {"calories": 2000, "protein_g": 150, "carbs_g": 200, "fat_g": 70},
            ["breakfast", "lunch"],
        )
        with mock.patch.dict(os.environ, {"OPENAI_API_KEY": ""}):
            recipes = meal_plan_ai.generate_recipes(specs, [])
        self.assertEqual([r["slot"] for r in recipes], ["breakfast", "lunch"])
        for recipe in recipes:
            self.assertEqual(recipe["source"], "fallback_template")
            self.assertTrue(recipe["ingredients"])

    def test_build_week_plan_shape(self):
        targets = {"calories": 2200, "protein_g": 170, "carbs_g": 220, "fat_g": 75}
        with mock.patch.dict(os.environ, {"OPENAI_API_KEY": ""}):
            plan = meal_plan_ai.build_week_plan(
                targets=targets,
                slots=["breakfast", "lunch", "dinner"],
                restrictions=["no shellfish"],
                week_start="2026-07-13",
                client_id="client-1",
            )
        days = plan["days"]
        self.assertEqual(len(days), 7)
        self.assertEqual(days[0]["day"], "mon")
        self.assertEqual(days[0]["week_start"], "2026-07-13")
        for day in days:
            self.assertEqual(len(day["meals"]), 3)
            for meal in day["meals"]:
                self.assertIn(meal["slot"], ("breakfast", "lunch", "dinner"))
                self.assertTrue(meal["meal_id"].startswith("client-1-2026-07-13-"))
                self.assertIn("recipe", meal)
                self.assertIn("nutrition", meal)
                self.assertTrue(meal["recipe"]["name"])
                self.assertTrue(meal["recipe"]["instructions"])

    def test_offline_week_uses_a_different_menu_each_day(self):
        with mock.patch.dict(os.environ, {"OPENAI_API_KEY": ""}):
            plan = meal_plan_ai.build_week_plan(
                targets={"calories": 2200, "protein_g": 170, "carbs_g": 220, "fat_g": 75},
                slots=["breakfast", "lunch", "dinner"],
                restrictions=[],
                week_start="2026-07-13",
                client_id="client-variety",
            )
        menus = [tuple(meal["recipe"]["name"] for meal in day["meals"]) for day in plan["days"]]
        self.assertEqual(len(set(menus)), 7)
        self.assertEqual(len({menu[0] for menu in menus}), 7)

    def test_offline_generation_preserves_repeated_snack_slots(self):
        specs = meal_plan_ai.split_across_slots(
            {"calories": 2500, "protein_g": 180, "carbs_g": 260, "fat_g": 75},
            ["breakfast", "snack", "lunch", "snack", "dinner"],
        )
        with mock.patch.dict(os.environ, {"OPENAI_API_KEY": ""}):
            recipes = meal_plan_ai.generate_recipes(specs, [])
        self.assertEqual(len(recipes), 5)
        self.assertEqual([recipe["slot"] for recipe in recipes].count("snack"), 2)

    def test_reroll_week_meal_changes_only_the_selected_recipe(self):
        targets = {"calories": 2200, "protein_g": 170, "carbs_g": 220, "fat_g": 75}
        slots = ["breakfast", "lunch", "dinner"]
        with mock.patch.dict(os.environ, {"OPENAI_API_KEY": ""}):
            plan = meal_plan_ai.build_week_plan(
                targets=targets,
                slots=slots,
                restrictions=[],
                week_start="2026-07-13",
                client_id="client-reroll",
            )
            selected = plan["days"][0]["meals"][1]
            before_name = selected["recipe"]["name"]
            next_plan, next_meal = meal_plan_ai.reroll_week_meal(
                plan,
                targets=targets,
                slots=slots,
                restrictions=[],
                day="mon",
                meal_id=selected["meal_id"],
            )
        self.assertNotEqual(next_meal["recipe"]["name"], before_name)
        self.assertEqual(plan["days"][0]["meals"][1]["recipe"]["name"], before_name)
        self.assertEqual(
            next_plan["days"][0]["meals"][0],
            plan["days"][0]["meals"][0],
        )

    def test_generate_recipes_filters_invalid_and_backfills_missing_slots(self):
        specs = meal_plan_ai.split_across_slots(
            {"calories": 1800, "protein_g": 140, "carbs_g": 180, "fat_g": 60},
            ["lunch", "dinner"],
        )
        llm_recipes = [
            {  # valid
                "slot": "lunch",
                "name": "Turkey quinoa bowl",
                "ingredients": [{"item": "ground turkey", "amount": 150, "unit": "g"}],
                "instructions": ["Brown the turkey.", "Simmer quinoa 15 min.", "Combine and serve."],
                "servings": 1,
                "macros_estimate": {"calories": 640, "protein_g": 52, "carbs_g": 60, "fat_g": 18},
            },
            {  # invalid: no ingredients — must be dropped
                "slot": "dinner",
                "name": "Empty dinner",
                "ingredients": [],
                "instructions": ["Serve."],
                "servings": 1,
            },
            {  # unrequested slot — must be dropped
                "slot": "snack",
                "name": "Protein shake",
                "ingredients": [{"item": "whey protein", "amount": 1, "unit": "scoop"}],
                "instructions": ["Shake it."],
                "servings": 1,
            },
        ]
        fake_response = mock.Mock(status_code=200)
        fake_response.json.return_value = {
            "choices": [{"message": {"content": '{"recipes": ' + __import__("json").dumps(llm_recipes) + "}"}}]
        }
        with mock.patch.dict(os.environ, {"OPENAI_API_KEY": "test-key"}):
            with mock.patch("httpx.Client") as client_cls:
                client_cls.return_value.__enter__.return_value.post.return_value = fake_response
                recipes = meal_plan_ai.generate_recipes(specs, [])

        by_slot = {r["slot"]: r for r in recipes}
        self.assertEqual(set(by_slot), {"lunch", "dinner"})
        self.assertEqual(by_slot["lunch"]["name"], "Turkey quinoa bowl")
        self.assertEqual(by_slot["lunch"]["source"], "fitfo_ai")
        # Dinner failed validation, so the fallback template filled it.
        self.assertEqual(by_slot["dinner"]["source"], "fallback_template")

    def test_clean_macros_rejects_zero_when_slot_has_targets(self):
        spec = {"calories": 600, "protein_g": 45, "carbs_g": 55, "fat_g": 18}
        cleaned = meal_plan_ai._clean_macros(
            {"calories": 0, "protein_g": 0, "carbs_g": 0, "fat_g": 0},
            spec,
        )
        self.assertEqual(cleaned["calories"], 600)
        self.assertEqual(cleaned["protein_g"], 45)

    def test_clean_macros_atwater_when_calories_missing(self):
        spec = {"calories": 600, "protein_g": 45, "carbs_g": 55, "fat_g": 18}
        cleaned = meal_plan_ai._clean_macros(
            {"calories": 0, "protein_g": 40, "carbs_g": 50, "fat_g": 15},
            spec,
        )
        self.assertEqual(cleaned["calories"], 40 * 4 + 50 * 4 + 15 * 9)
        self.assertEqual(cleaned["protein_g"], 40)


if __name__ == "__main__":
    unittest.main()
