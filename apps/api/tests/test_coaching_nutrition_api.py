"""HTTP-level regression tests for client nutrition routes."""

from __future__ import annotations

import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app
from app.routers.deps import require_profile_id


class NutritionClientApiTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)
        app.dependency_overrides[require_profile_id] = lambda: "prof-1"
        self.linked = {"id": "client-1", "profile_id": "prof-1"}

    def tearDown(self):
        app.dependency_overrides.pop(require_profile_id, None)

    def _link(self):
        return patch(
            "app.routers.coaching_client.coaching_client.get_client_by_profile",
            return_value=self.linked,
        )

    def test_log_meal(self):
        with self._link(), patch(
            "app.routers.coaching_client.coaching_nutrition_service.log_meal",
            return_value={"id": "log-1", "food_id": "fdc:1", "calories": 250},
        ) as log_meal:
            resp = self.client.post(
                "/coaching/client/nutrition/log",
                json={
                    "date": "2026-07-10",
                    "meal_name": "Lunch",
                    "meal_type": "lunch",
                    "food_id": "fdc:1",
                    "food_name": "Chicken",
                    "portion_g": 150,
                    "calories": 250,
                    "protein_g": 45,
                    "carbs_g": 0,
                    "fat_g": 5,
                },
            )
        self.assertEqual(resp.status_code, 200)
        self.assertTrue(resp.json()["ok"])
        self.assertEqual(resp.json()["log"]["food_id"], "fdc:1")
        self.assertEqual(log_meal.call_args.args[0], "client-1")
        self.assertEqual(log_meal.call_args.args[1]["food_id"], "fdc:1")

    def test_log_batch(self):
        with self._link(), patch(
            "app.routers.coaching_client.coaching_nutrition_service.log_meals_batch",
            return_value=[
                {"id": "a", "food_name": "Chicken", "calories": 250},
                {"id": "b", "food_name": "Rice", "calories": 130},
            ],
        ) as batch:
            resp = self.client.post(
                "/coaching/client/nutrition/log/batch",
                json={
                    "entries": [
                        {
                            "date": "2026-07-10",
                            "meal_name": "Lunch",
                            "meal_type": "lunch",
                            "food_name": "Chicken",
                            "calories": 250,
                            "protein_g": 45,
                            "carbs_g": 0,
                            "fat_g": 5,
                        },
                        {
                            "date": "2026-07-10",
                            "meal_name": "Lunch",
                            "meal_type": "lunch",
                            "food_name": "Rice",
                            "calories": 130,
                            "protein_g": 3,
                            "carbs_g": 28,
                            "fat_g": 0,
                        },
                    ]
                },
            )
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertTrue(body["ok"])
        self.assertEqual(len(body["logs"]), 2)
        self.assertEqual(len(batch.call_args.args[1]), 2)

    def test_log_batch_requires_entries(self):
        with self._link():
            resp = self.client.post("/coaching/client/nutrition/log/batch", json={"entries": []})
        self.assertEqual(resp.status_code, 422)

    def test_patch_log(self):
        with self._link(), patch(
            "app.routers.coaching_client.coaching_nutrition_service.update_log",
            return_value={"id": "log-1", "calories": 300},
        ) as update:
            resp = self.client.patch(
                "/coaching/client/nutrition/log/log-1",
                json={"calories": 300, "protein_g": 50},
            )
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["log"]["calories"], 300)
        self.assertEqual(update.call_args.args[0], "client-1")
        self.assertEqual(update.call_args.args[1], "log-1")

    def test_patch_log_not_found(self):
        with self._link(), patch(
            "app.routers.coaching_client.coaching_nutrition_service.update_log",
            return_value=None,
        ):
            resp = self.client.patch(
                "/coaching/client/nutrition/log/missing",
                json={"calories": 1},
            )
        self.assertEqual(resp.status_code, 404)

    def test_delete_log(self):
        with self._link(), patch(
            "app.routers.coaching_client.coaching_nutrition_service.delete_log",
            return_value=True,
        ):
            resp = self.client.delete("/coaching/client/nutrition/log/log-1")
        self.assertEqual(resp.status_code, 200)
        self.assertTrue(resp.json()["ok"])

    def test_water_passes_date(self):
        with self._link(), patch(
            "app.routers.coaching_client.coaching_nutrition_service.add_water",
            return_value={"glasses": 3, "oz": 24},
        ) as add_water:
            resp = self.client.post(
                "/coaching/client/nutrition/water",
                json={"glasses_delta": 1, "date": "2026-07-09"},
            )
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(add_water.call_args.kwargs["on_date"], "2026-07-09")

    def test_steps_passes_date(self):
        with self._link(), patch(
            "app.routers.coaching_client.coaching_nutrition_service.sync_steps",
            return_value={"steps": 5000, "source": "apple_health"},
        ) as sync:
            resp = self.client.post(
                "/coaching/client/nutrition/steps",
                json={"steps": 5000, "source": "apple_health", "date": "2026-07-09"},
            )
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(sync.call_args.kwargs["on_date"], "2026-07-09")

    def test_reroll_suggested_meal(self):
        replacement = {
            "meal_id": "mon-lunch-2",
            "slot": "lunch",
            "recipe": {
                "name": "Chicken Burrito Bowl",
                "ingredients": [{"item": "chicken breast", "amount": 6, "unit": "oz"}],
                "instructions": ["Cook the chicken.", "Assemble the bowl."],
                "servings": 1,
            },
            "nutrition": {"calories": 640, "protein_g": 52, "carbs_g": 68, "fat_g": 18},
        }
        meal_plan = {"days": [{"day": "mon", "meals": [replacement]}]}
        with self._link(), patch(
            "app.routers.coaching_client.coaching_nutrition_service.reroll_client_meal",
            return_value={"status": "completed", "meal": replacement, "meal_plan": meal_plan},
        ) as reroll:
            resp = self.client.post(
                "/coaching/client/nutrition/reroll-meal",
                json={"day": "mon", "meal_id": "mon-lunch-1", "slot": "lunch"},
            )

        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["meal"]["recipe"]["name"], "Chicken Burrito Bowl")
        reroll.assert_called_once_with(
            "client-1",
            day="mon",
            meal_id="mon-lunch-1",
            slot="lunch",
        )

    def test_saved_meals_crud(self):
        with self._link(), patch(
            "app.routers.coaching_client.coaching_nutrition_service.list_saved_meals",
            return_value=[{"id": "m1", "name": "Bowl"}],
        ):
            listed = self.client.get("/coaching/client/nutrition/saved-meals")
        self.assertEqual(listed.status_code, 200)
        self.assertEqual(listed.json()["meals"][0]["name"], "Bowl")

        with self._link(), patch(
            "app.routers.coaching_client.coaching_nutrition_service.save_meal",
            return_value={"id": "m2", "name": "Gym lunch"},
        ):
            created = self.client.post(
                "/coaching/client/nutrition/saved-meals",
                json={
                    "name": "Gym lunch",
                    "meal_type": "lunch",
                    "items": [{"food_name": "Chicken", "calories": 250}],
                    "total_calories": 250,
                },
            )
        self.assertEqual(created.status_code, 200)
        self.assertEqual(created.json()["meal"]["id"], "m2")

        with self._link(), patch(
            "app.routers.coaching_client.coaching_nutrition_service.touch_saved_meal",
            return_value={"id": "m2", "use_count": 2},
        ):
            touched = self.client.post("/coaching/client/nutrition/saved-meals/m2/touch")
        self.assertEqual(touched.status_code, 200)
        self.assertEqual(touched.json()["meal"]["use_count"], 2)

        with self._link(), patch(
            "app.routers.coaching_client.coaching_nutrition_service.delete_saved_meal",
            return_value=True,
        ):
            deleted = self.client.delete("/coaching/client/nutrition/saved-meals/m2")
        self.assertEqual(deleted.status_code, 200)

    def test_nutrition_requires_link(self):
        with patch(
            "app.routers.coaching_client.coaching_client.ensure_nutrition_client_for_profile",
            return_value=None,
        ):
            resp = self.client.post(
                "/coaching/client/nutrition/log",
                json={"food_name": "Apple", "calories": 95},
            )
        self.assertEqual(resp.status_code, 403)


if __name__ == "__main__":
    unittest.main()
