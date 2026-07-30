import unittest
from unittest import mock

from app.services import meal_plan_ai


class GenerateRecipeFromPromptTests(unittest.TestCase):
    def test_builds_hub_meal_from_prompt(self):
        with mock.patch.object(
            meal_plan_ai,
            "generate_recipes",
            return_value=[
                {
                    "name": "Chicken Bowl",
                    "ingredients": [{"item": "chicken", "amount": 200, "unit": "g"}],
                    "instructions": ["Cook chicken", "Serve with rice", "Finish"],
                    "servings": 1,
                    "macros_estimate": {
                        "calories": 500,
                        "protein_g": 45,
                        "carbs_g": 40,
                        "fat_g": 12,
                    },
                }
            ],
        ) as generate:
            meal = meal_plan_ai.generate_recipe_from_prompt(
                "chicken and rice",
                targets={
                    "calories": 2000,
                    "protein_g": 160,
                    "carbs_g": 180,
                    "fat_g": 60,
                },
                restrictions=["dairy-free"],
            )

        self.assertEqual(meal["recipe"]["name"], "Chicken Bowl")
        self.assertEqual(meal["nutrition"]["protein_g"], 45)
        self.assertTrue(str(meal["meal_id"]).startswith("prompt-"))
        hint = generate.call_args.kwargs["variety_hint"]
        self.assertIn("chicken and rice", hint)
        self.assertIn("dairy-free", generate.call_args.args[1])

    def test_rejects_blank_prompt(self):
        with self.assertRaises(ValueError):
            meal_plan_ai.generate_recipe_from_prompt(
                "  ",
                targets={"calories": 2000},
                restrictions=[],
            )


if __name__ == "__main__":
    unittest.main()
