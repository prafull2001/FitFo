"""Apple-shipping stress / regression suite for nutrition logging.

Designed to catch the class of bugs that ship blockers catch:
partial batches, cross-client leaks, HealthKit wipe races, date bleed,
payload clamping, and fidelity round-trips under load.
"""

from __future__ import annotations

import unittest
from datetime import date, timedelta
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app
from app.routers.deps import require_profile_id
from app.services import coaching_nutrition_service as cns
from tests.coaching_fakes import FakeSupabase


class StepsMaxWinsStressTests(unittest.TestCase):
    def setUp(self):
        self.db = FakeSupabase()
        self.patcher = patch.object(cns, "get_coaching_supabase", return_value=self.db)
        self.patcher.start()

    def tearDown(self):
        self.patcher.stop()

    def test_interleaved_health_and_manual_never_decreases(self):
        sequence = [
            ("apple_health", 1200),
            ("manual", 5000),
            ("apple_health", 2500),  # must not wipe
            ("apple_health", 7000),
            ("manual", 6500),  # must not undercount
            ("apple_health", 9000),
        ]
        final = None
        for source, steps in sequence:
            final = cns.sync_steps("c1", steps, source=source, on_date="2026-07-11")
        assert final is not None
        self.assertEqual(final["steps"], 9000)
        self.assertEqual(final["source"], "apple_health")

    def test_same_day_independent_of_other_days(self):
        cns.sync_steps("c1", 10000, source="manual", on_date="2026-07-10")
        cns.sync_steps("c1", 100, source="apple_health", on_date="2026-07-11")
        today = cns._steps_for_date("c1", "2026-07-11")
        yesterday = cns._steps_for_date("c1", "2026-07-10")
        self.assertEqual(today["steps"], 100)
        self.assertEqual(yesterday["steps"], 10000)


class BatchStressTests(unittest.TestCase):
    def setUp(self):
        self.db = FakeSupabase()
        self.patcher = patch.object(cns, "get_coaching_supabase", return_value=self.db)
        self.patcher.start()

    def tearDown(self):
        self.patcher.stop()

    def test_batch_40_items_preserves_order_and_food_ids(self):
        entries = [
            {
                "date": "2026-07-11",
                "meal_name": "Bulk lunch",
                "meal_type": "lunch",
                "food_id": f"fdc:{i}",
                "food_name": f"Food {i}",
                "portion_g": 10 + i,
                "calories": i + 1,
                "protein_g": 1,
                "carbs_g": 1,
                "fat_g": 1,
            }
            for i in range(40)
        ]
        rows = cns.log_meals_batch("c1", entries)
        self.assertEqual(len(rows), 40)
        stored = self.db.tables["coaching_nutrition_logs"]
        self.assertEqual([r["food_id"] for r in stored], [f"fdc:{i}" for i in range(40)])
        self.assertEqual(sum(r["calories"] for r in stored), sum(range(1, 41)))

    def test_batch_rejects_41(self):
        with self.assertRaises(ValueError):
            cns.log_meals_batch(
                "c1",
                [{"food_name": f"x{i}", "calories": 1} for i in range(41)],
            )

    def test_batch_invalid_meal_types_dropped_per_row(self):
        rows = cns.log_meals_batch(
            "c1",
            [
                {"food_name": "A", "meal_type": "brunch", "calories": 10},
                {"food_name": "B", "meal_type": "dinner", "calories": 20},
            ],
        )
        self.assertNotIn("meal_type", rows[0])
        self.assertEqual(rows[1]["meal_type"], "dinner")


class IsolationAndFidelityStressTests(unittest.TestCase):
    def setUp(self):
        self.db = FakeSupabase()
        self.patcher = patch.object(cns, "get_coaching_supabase", return_value=self.db)
        self.patcher.start()

    def tearDown(self):
        self.patcher.stop()

    def test_cross_client_delete_and_update_isolation(self):
        a = cns.log_meal("alice", {"date": "2026-07-11", "food_id": "fdc:1", "food_name": "A", "calories": 100})
        b = cns.log_meal("bob", {"date": "2026-07-11", "food_id": "fdc:2", "food_name": "B", "calories": 200})
        self.assertIsNone(cns.update_log("bob", a["id"], {"calories": 1}))
        self.assertFalse(cns.delete_log("bob", a["id"]))
        self.assertEqual(cns._logs_for_date("alice", "2026-07-11")[0]["calories"], 100)
        self.assertTrue(cns.delete_log("bob", b["id"]))
        self.assertEqual(len(cns._logs_for_date("bob", "2026-07-11")), 0)
        self.assertEqual(len(cns._logs_for_date("alice", "2026-07-11")), 1)

    def test_copy_yesterday_style_round_trip_keeps_food_id(self):
        yesterday = (date.today() - timedelta(days=1)).isoformat()
        today = date.today().isoformat()
        cns.log_meals_batch(
            "c1",
            [
                {
                    "date": yesterday,
                    "meal_name": "Dinner",
                    "meal_type": "dinner",
                    "food_id": "fdc:99",
                    "food_name": "Salmon",
                    "portion_g": 180,
                    "calories": 350,
                    "protein_g": 40,
                    "carbs_g": 0,
                    "fat_g": 20,
                },
                {
                    "date": yesterday,
                    "meal_name": "Dinner",
                    "meal_type": "dinner",
                    "food_id": "fdc:100",
                    "food_name": "Rice",
                    "portion_g": 150,
                    "calories": 200,
                    "protein_g": 4,
                    "carbs_g": 44,
                    "fat_g": 0,
                },
            ],
        )
        prior = cns._logs_for_date("c1", yesterday)
        payloads = [
            {
                "date": today,
                "meal_name": row.get("meal_name"),
                "meal_type": row.get("meal_type"),
                "food_id": row.get("food_id"),
                "food_name": row.get("food_name"),
                "portion_g": row.get("portion_g"),
                "calories": row.get("calories"),
                "protein_g": row.get("protein_g"),
                "carbs_g": row.get("carbs_g"),
                "fat_g": row.get("fat_g"),
            }
            for row in prior
        ]
        copied = cns.log_meals_batch("c1", payloads)
        self.assertEqual([r["food_id"] for r in copied], ["fdc:99", "fdc:100"])
        self.assertEqual(sum(r["calories"] for r in copied), 550)

    def test_water_cannot_go_negative(self):
        cns.add_water("c1", glasses_delta=1, on_date="2026-07-11")
        result = cns.add_water("c1", glasses_delta=-5, on_date="2026-07-11")
        self.assertEqual(result["glasses"], 0)
        self.assertEqual(result["oz"], 0)

    def test_logs_for_date_does_not_bleed_adjacent_days(self):
        cns.log_meal("c1", {"date": "2026-07-10", "food_name": "Y", "calories": 1, "food_id": "fdc:y"})
        cns.log_meal("c1", {"date": "2026-07-11", "food_name": "T", "calories": 2, "food_id": "fdc:t"})
        cns.log_meal("c1", {"date": "2026-07-12", "food_name": "N", "calories": 3, "food_id": "fdc:n"})
        logs = cns._logs_for_date("c1", "2026-07-11")
        self.assertEqual(len(logs), 1)
        self.assertEqual(logs[0]["food_id"], "fdc:t")


class SavedMealsStressTests(unittest.TestCase):
    def setUp(self):
        self.db = FakeSupabase()
        self.patcher = patch.object(cns, "get_coaching_supabase", return_value=self.db)
        self.patcher.start()

    def tearDown(self):
        self.patcher.stop()

    def test_many_saved_meals_list_and_touch(self):
        ids = []
        for i in range(12):
            saved = cns.save_meal(
                "c1",
                {
                    "name": f"Meal {i}",
                    "meal_type": "lunch" if i % 2 == 0 else "dinner",
                    "items": [{"food_name": f"Item {i}", "calories": 100 + i}],
                },
            )
            ids.append(saved["id"])
        listed = cns.list_saved_meals("c1")
        self.assertEqual(len(listed), 12)
        touched = cns.touch_saved_meal("c1", ids[0])
        assert touched is not None
        self.assertEqual(touched["use_count"], 1)
        self.assertIsNone(cns.touch_saved_meal("other", ids[0]))


class NutritionApiStressTests(unittest.TestCase):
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

    def test_batch_endpoint_accepts_40(self):
        entries = [
            {
                "date": "2026-07-11",
                "meal_name": "Stress",
                "meal_type": "snack",
                "food_name": f"Item {i}",
                "calories": 1,
                "protein_g": 0,
                "carbs_g": 0,
                "fat_g": 0,
            }
            for i in range(40)
        ]
        with self._link(), patch(
            "app.routers.coaching_client.coaching_nutrition_service.log_meals_batch",
            return_value=[{"id": str(i)} for i in range(40)],
        ) as batch:
            resp = self.client.post(
                "/coaching/client/nutrition/log/batch",
                json={"entries": entries},
            )
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(len(resp.json()["logs"]), 40)
        self.assertEqual(len(batch.call_args.args[1]), 40)

    def test_batch_endpoint_rejects_empty_and_oversize_validation(self):
        with self._link():
            empty = self.client.post("/coaching/client/nutrition/log/batch", json={"entries": []})
            oversize = self.client.post(
                "/coaching/client/nutrition/log/batch",
                json={
                    "entries": [
                        {"food_name": f"x{i}", "calories": 1} for i in range(41)
                    ]
                },
            )
        self.assertEqual(empty.status_code, 422)
        self.assertEqual(oversize.status_code, 422)

    def test_patch_then_delete_happy_path(self):
        with self._link(), patch(
            "app.routers.coaching_client.coaching_nutrition_service.update_log",
            return_value={"id": "log-1", "calories": 120},
        ), patch(
            "app.routers.coaching_client.coaching_nutrition_service.delete_log",
            return_value=True,
        ):
            patched = self.client.patch(
                "/coaching/client/nutrition/log/log-1",
                json={"calories": 120},
            )
            deleted = self.client.delete("/coaching/client/nutrition/log/log-1")
        self.assertEqual(patched.status_code, 200)
        self.assertEqual(deleted.status_code, 200)


if __name__ == "__main__":
    unittest.main()
