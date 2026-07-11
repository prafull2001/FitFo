"""Regression tests for coaching nutrition logging fidelity.

Covers the prod-critical paths that previously broke trust:
- food_id round-trip on log reads
- multi-item batch insert
- meal_type validation
- PATCH update
- saved meals CRUD
- water/steps keyed by date
"""

from __future__ import annotations

import unittest
from datetime import date
from unittest.mock import patch

from app.services import coaching_nutrition_service as cns
from tests.coaching_fakes import FakeSupabase


class LogPayloadTests(unittest.TestCase):
    def test_payload_keeps_food_id_portion_and_meal_type(self):
        payload = cns._log_payload(
            "client-1",
            {
                "date": "2026-07-10",
                "meal_name": "Lunch",
                "meal_type": "lunch",
                "food_id": "fdc:123",
                "food_name": "Chicken",
                "portion_g": 150.5,
                "portion_label": "150 g",
                "calories": 248,
                "protein_g": 46,
                "carbs_g": 0,
                "fat_g": 5,
            },
        )
        self.assertEqual(payload["client_id"], "client-1")
        self.assertEqual(payload["date"], "2026-07-10")
        self.assertEqual(payload["food_id"], "fdc:123")
        self.assertEqual(payload["meal_type"], "lunch")
        self.assertEqual(payload["portion_g"], 150.5)
        self.assertEqual(payload["calories"], 248)

    def test_invalid_meal_type_is_dropped(self):
        payload = cns._log_payload(
            "client-1",
            {"meal_type": "brunch", "food_name": "Eggs", "calories": 100},
        )
        self.assertNotIn("meal_type", payload)
        self.assertEqual(payload["food_name"], "Eggs")

    def test_negative_macros_clamped_to_zero(self):
        payload = cns._log_payload(
            "client-1",
            {"calories": -10, "protein_g": -1, "carbs_g": 5, "fat_g": 2},
        )
        self.assertEqual(payload["calories"], 0)
        self.assertEqual(payload["protein_g"], 0)
        self.assertEqual(payload["carbs_g"], 5)


class LogWriteTests(unittest.TestCase):
    def setUp(self):
        self.db = FakeSupabase()
        self.patcher = patch.object(cns, "get_coaching_supabase", return_value=self.db)
        self.patcher.start()

    def tearDown(self):
        self.patcher.stop()

    def test_log_meal_inserts_one_row(self):
        row = cns.log_meal(
            "c1",
            {
                "date": "2026-07-10",
                "meal_name": "Snack",
                "meal_type": "snack",
                "food_id": "fdc:9",
                "food_name": "Apple",
                "portion_g": 182,
                "calories": 95,
                "protein_g": 0,
                "carbs_g": 25,
                "fat_g": 0,
            },
        )
        self.assertEqual(row["food_id"], "fdc:9")
        self.assertEqual(len(self.db.tables["coaching_nutrition_logs"]), 1)

    def test_log_meal_defaults_date_to_today_when_omitted(self):
        row = cns.log_meal("c1", {"food_name": "Apple", "calories": 95})
        self.assertEqual(row["date"], date.today().isoformat())
        self.assertEqual(row["food_name"], "Apple")

    def test_log_meals_batch_inserts_all_rows_atomically(self):
        rows = cns.log_meals_batch(
            "c1",
            [
                {
                    "date": "2026-07-10",
                    "meal_name": "Lunch",
                    "meal_type": "lunch",
                    "food_id": "fdc:1",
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
                    "food_id": "fdc:2",
                    "food_name": "Rice",
                    "calories": 130,
                    "protein_g": 3,
                    "carbs_g": 28,
                    "fat_g": 0,
                },
            ],
        )
        self.assertEqual(len(rows), 2)
        self.assertEqual(
            [r["food_name"] for r in self.db.tables["coaching_nutrition_logs"]],
            ["Chicken", "Rice"],
        )
        self.assertEqual(
            sum(r["calories"] for r in self.db.tables["coaching_nutrition_logs"]),
            380,
        )

    def test_log_meals_batch_empty_returns_empty(self):
        self.assertEqual(cns.log_meals_batch("c1", []), [])

    def test_log_meals_batch_rejects_oversized(self):
        with self.assertRaises(ValueError):
            cns.log_meals_batch("c1", [{"food_name": f"x{i}", "calories": 1} for i in range(41)])

    def test_update_log_patches_owned_row(self):
        created = cns.log_meal(
            "c1",
            {"date": "2026-07-10", "food_name": "Apple", "calories": 95, "meal_type": "snack"},
        )
        updated = cns.update_log(
            "c1",
            created["id"],
            {"calories": 110, "portion_g": 200, "meal_type": "breakfast"},
        )
        self.assertIsNotNone(updated)
        assert updated is not None
        self.assertEqual(updated["calories"], 110)
        self.assertEqual(updated["portion_g"], 200.0)
        self.assertEqual(updated["meal_type"], "breakfast")

    def test_update_log_ignores_other_client(self):
        created = cns.log_meal("c1", {"food_name": "Apple", "calories": 95})
        missing = cns.update_log("other", created["id"], {"calories": 1})
        self.assertIsNone(missing)
        self.assertEqual(self.db.tables["coaching_nutrition_logs"][0]["calories"], 95)

    def test_delete_log_scoped_to_client(self):
        created = cns.log_meal("c1", {"food_name": "Apple", "calories": 95})
        self.assertFalse(cns.delete_log("other", created["id"]))
        self.assertTrue(cns.delete_log("c1", created["id"]))
        self.assertEqual(self.db.tables["coaching_nutrition_logs"], [])


class LogReadFidelityTests(unittest.TestCase):
    def setUp(self):
        self.db = FakeSupabase(
            {
                "coaching_nutrition_logs": [
                    {
                        "id": "log-1",
                        "client_id": "c1",
                        "date": "2026-07-10",
                        "meal_name": "Snack",
                        "meal_type": "snack",
                        "food_id": "fdc:99",
                        "food_name": "Apple",
                        "portion_g": 182,
                        "portion_label": "182 g",
                        "calories": 95,
                        "protein_g": 0,
                        "carbs_g": 25,
                        "fat_g": 0,
                        "notes": None,
                        "logged_at": "2026-07-10T12:00:00Z",
                    },
                    {
                        "id": "log-2",
                        "client_id": "c1",
                        "date": "2026-07-09",
                        "food_id": "fdc:1",
                        "food_name": "Other day",
                        "calories": 10,
                        "protein_g": 0,
                        "carbs_g": 0,
                        "fat_g": 0,
                        "logged_at": "2026-07-09T12:00:00Z",
                    },
                ]
            }
        )
        self.patcher = patch.object(cns, "get_coaching_supabase", return_value=self.db)
        self.patcher.start()

    def tearDown(self):
        self.patcher.stop()

    def test_logs_for_date_includes_food_id(self):
        logs = cns._logs_for_date("c1", "2026-07-10")
        self.assertEqual(len(logs), 1)
        self.assertEqual(logs[0]["food_id"], "fdc:99")
        self.assertEqual(logs[0]["meal_type"], "snack")
        self.assertEqual(logs[0]["portion_g"], 182)

    def test_sum_logs(self):
        totals = cns._sum_logs(
            [
                {"calories": 100, "protein_g": 10, "carbs_g": 5, "fat_g": 2},
                {"calories": 50, "protein_g": 5, "carbs_g": 1, "fat_g": 1},
            ]
        )
        self.assertEqual(totals, {"calories": 150, "protein_g": 15, "carbs_g": 6, "fat_g": 3})


class WaterStepsDateTests(unittest.TestCase):
    def setUp(self):
        self.db = FakeSupabase()
        self.patcher = patch.object(cns, "get_coaching_supabase", return_value=self.db)
        self.patcher.start()

    def tearDown(self):
        self.patcher.stop()

    def test_add_water_uses_explicit_date(self):
        result = cns.add_water("c1", glasses_delta=2, on_date="2026-07-09")
        self.assertEqual(result, {"glasses": 2, "oz": 16})
        row = self.db.tables["coaching_water_logs"][0]
        self.assertEqual(row["date"], "2026-07-09")
        self.assertEqual(row["glasses"], 2)

        again = cns.add_water("c1", glasses_delta=1, on_date="2026-07-09")
        self.assertEqual(again["glasses"], 3)
        self.assertEqual(len(self.db.tables["coaching_water_logs"]), 1)

    def test_sync_steps_uses_explicit_date(self):
        result = cns.sync_steps("c1", 8421, source="apple_health", on_date="2026-07-09")
        self.assertEqual(result["steps"], 8421)
        self.assertEqual(result["source"], "apple_health")
        self.assertEqual(self.db.tables["coaching_steps_logs"][0]["date"], "2026-07-09")

    def test_sync_steps_max_wins_health_cannot_wipe_higher_manual(self):
        cns.sync_steps("c1", 10000, source="manual", on_date="2026-07-09")
        result = cns.sync_steps("c1", 4000, source="apple_health", on_date="2026-07-09")
        self.assertEqual(result["steps"], 10000)
        self.assertEqual(result["source"], "manual")
        self.assertEqual(self.db.tables["coaching_steps_logs"][0]["steps"], 10000)

    def test_sync_steps_max_wins_allows_health_to_catch_up(self):
        cns.sync_steps("c1", 3000, source="apple_health", on_date="2026-07-09")
        result = cns.sync_steps("c1", 8000, source="apple_health", on_date="2026-07-09")
        self.assertEqual(result["steps"], 8000)
        self.assertEqual(result["source"], "apple_health")

    def test_sync_steps_max_wins_manual_can_raise_above_health(self):
        cns.sync_steps("c1", 8000, source="apple_health", on_date="2026-07-09")
        result = cns.sync_steps("c1", 12000, source="manual", on_date="2026-07-09")
        self.assertEqual(result["steps"], 12000)
        self.assertEqual(result["source"], "manual")

    def test_sync_steps_lower_manual_does_not_undercount_health(self):
        cns.sync_steps("c1", 8000, source="apple_health", on_date="2026-07-09")
        result = cns.sync_steps("c1", 5000, source="manual", on_date="2026-07-09")
        self.assertEqual(result["steps"], 8000)
        self.assertEqual(result["source"], "apple_health")


class SavedMealsTests(unittest.TestCase):
    def setUp(self):
        self.db = FakeSupabase()
        self.patcher = patch.object(cns, "get_coaching_supabase", return_value=self.db)
        self.patcher.start()

    def tearDown(self):
        self.patcher.stop()

    def test_save_list_touch_delete(self):
        saved = cns.save_meal(
            "c1",
            {
                "name": "Gym lunch",
                "meal_type": "lunch",
                "items": [
                    {
                        "food_id": "fdc:1",
                        "food_name": "Chicken",
                        "calories": 250,
                        "protein_g": 45,
                        "carbs_g": 0,
                        "fat_g": 5,
                    }
                ],
                "total_calories": 250,
                "total_protein_g": 45,
                "total_carbs_g": 0,
                "total_fat_g": 5,
            },
        )
        self.assertEqual(saved["name"], "Gym lunch")
        self.assertEqual(saved["meal_type"], "lunch")

        listed = cns.list_saved_meals("c1")
        self.assertEqual(len(listed), 1)

        touched = cns.touch_saved_meal("c1", saved["id"])
        self.assertIsNotNone(touched)
        assert touched is not None
        self.assertEqual(touched["use_count"], 1)

        self.assertTrue(cns.delete_saved_meal("c1", saved["id"]))
        self.assertEqual(cns.list_saved_meals("c1"), [])

    def test_save_meal_computes_totals_from_items(self):
        saved = cns.save_meal(
            "c1",
            {
                "name": "Bowl",
                "items": [
                    {"calories": 100, "protein_g": 10, "carbs_g": 5, "fat_g": 2},
                    {"calories": 50, "protein_g": 5, "carbs_g": 10, "fat_g": 1},
                ],
            },
        )
        self.assertEqual(saved["total_calories"], 150)
        self.assertEqual(saved["total_protein_g"], 15)


if __name__ == "__main__":
    unittest.main()
