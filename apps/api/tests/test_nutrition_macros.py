"""Macro imputation: Atwater, staples, heuristics — never ship empty zeros."""

from __future__ import annotations

import unittest

from app.services import nutrition_macros


class NutritionMacrosTests(unittest.TestCase):
    def test_atwater(self):
        self.assertEqual(nutrition_macros.atwater_calories(25, 3, 1), 121)

    def test_impute_fills_missing_calories(self):
        out = nutrition_macros.impute_macros(calories=None, protein=30, carbs=0, fat=0)
        self.assertEqual(out["calories"], 120)
        self.assertEqual(out["protein"], 30)
        self.assertEqual(out["carbs"], 0)

    def test_impute_replaces_incomplete_db_calories(self):
        out = nutrition_macros.impute_macros(calories=20, protein=30, carbs=40, fat=10)
        self.assertEqual(out["calories"], 30 * 4 + 40 * 4 + 10 * 9)

    def test_match_staple_chicken_rice(self):
        guess = nutrition_macros.match_staple("chicken & rice bowl")
        self.assertIsNotNone(guess)
        assert guess is not None
        self.assertGreater(guess["calories"], 400)

    def test_match_food_heuristic_egg(self):
        guess = nutrition_macros.match_food_heuristic("3 scrambled eggs")
        self.assertIsNotNone(guess)
        assert guess is not None
        self.assertGreater(guess["protein"], 0)

    def test_estimate_item_never_all_zero_for_named_food(self):
        out = nutrition_macros.estimate_item_macros("mystery casserole")
        self.assertGreater(out["calories"], 0)

    def test_estimate_from_description_staple(self):
        items = nutrition_macros.estimate_from_description("protein shake")
        self.assertTrue(items)
        self.assertGreater(items[0]["calories"], 0)

    def test_impute_per_100g(self):
        out = nutrition_macros.impute_per_100g(
            {"calories": None, "protein_g": 31, "carbs_g": 0, "fat_g": 3.6}
        )
        # fat 3.6 rounds to 4 before Atwater
        self.assertEqual(out["calories"], 31 * 4 + 4 * 9)


if __name__ == "__main__":
    unittest.main()
