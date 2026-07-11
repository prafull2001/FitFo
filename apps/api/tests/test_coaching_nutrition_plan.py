import unittest
from unittest import mock

from app.services import coaching_nutrition_service as cns


class NutritionStatusTests(unittest.TestCase):
    def test_nutrition_status_none_when_empty(self):
        status = cns.nutrition_status_from_row(None)
        self.assertEqual(status["status"], "none")

    def test_nutrition_status_meal_plan_wins(self):
        status = cns.nutrition_status_from_row(
            {
                "calories": 2200,
                "nutrition_markdown": "# Plan",
                "meal_plan": {"days": [{}, {}, {}]},
            }
        )
        self.assertEqual(status["status"], "meal_plan")
        self.assertEqual(status["meal_plan_days"], 3)

    def test_nutrition_status_guidance_without_meal_plan(self):
        status = cns.nutrition_status_from_row(
            {"calories": 2000, "nutrition_markdown": "Eat protein first."}
        )
        self.assertEqual(status["status"], "guidance")
        self.assertTrue(status["has_guidance"])


class GenerateClientNutritionPlanTests(unittest.TestCase):
    def test_generate_persists_targets_and_markdown(self):
        fake_client = {"id": "client-1", "name": "Noah"}
        with (
            mock.patch.object(cns, "_client_by_id", return_value=fake_client),
            mock.patch(
                "app.services.coaching_plan_delivery.build_snapshot_for_client",
                return_value={"goal": "fat_loss"},
            ),
            mock.patch(
                "app.services.coaching_plan_delivery.generate_nutrition_plan",
                return_value=(
                    {"calories": 2100, "protein_g": 180, "carbs_g": 180, "fat_g": 70},
                    "# Noah nutrition plan",
                ),
            ),
            mock.patch.object(cns, "update_targets", return_value={"client_id": "client-1"}) as update,
            mock.patch.object(
                cns,
                "get_client_nutrition_plan",
                return_value={"client_id": "client-1", "status": {"status": "guidance"}},
            ),
        ):
            result = cns.generate_client_nutrition_plan("client-1")
        update.assert_called_once()
        patch = update.call_args.args[1]
        self.assertEqual(patch["calories"], 2100)
        self.assertEqual(patch["nutrition_markdown"], "# Noah nutrition plan")
        self.assertEqual(result["status"]["status"], "guidance")


if __name__ == "__main__":
    unittest.main()
