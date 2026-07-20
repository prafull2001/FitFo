"""Regression: diet tier / macro saves must persist even without maintenance_calories."""

from __future__ import annotations

import unittest
from unittest import mock

from app.services import coaching_nutrition_service as cns


class _UpsertResult:
    def __init__(self, data):
        self.data = data


class UpdateTargetsTests(unittest.TestCase):
    def _run_update(self, existing, patch, *, upsert_returns=None):
        captured = {}

        class _Query:
            def execute(self):
                data = upsert_returns if upsert_returns is not None else [captured["row"]]
                return _UpsertResult(data)

        class _Table:
            def upsert(self, row, on_conflict=None):
                captured["row"] = row
                captured["on_conflict"] = on_conflict
                return _Query()

        class _Client:
            def table(self, name):
                self.name = name
                return _Table()

        with (
            mock.patch.object(cns, "ensure_targets", return_value=dict(existing)),
            mock.patch.object(cns, "get_coaching_supabase", return_value=_Client()),
            mock.patch.object(cns, "_weight_lbs_for_client", return_value=180.0),
        ):
            result = cns.update_targets("client-1", patch, source="coach")
        return result, captured["row"]

    def test_tier_switch_infers_maintenance_when_missing(self):
        existing = {
            "client_id": "client-1",
            "calories": 2500,
            "protein_g": 180,
            "carbs_g": 250,
            "fat_g": 70,
            "goal_tier": "maintain",
            "maintenance_calories": None,
            "source": "auto",
        }
        result, row = self._run_update(existing, {"goal_tier": "cut"})

        self.assertEqual(row["goal_tier"], "cut")
        self.assertEqual(row["maintenance_calories"], 2500)
        self.assertEqual(row["calories"], 2000)
        self.assertEqual(result["calories"], 2000)

    def test_tier_switch_from_cut_uses_prior_delta(self):
        existing = {
            "client_id": "client-1",
            "calories": 2000,
            "protein_g": 180,
            "carbs_g": 180,
            "fat_g": 60,
            "goal_tier": "cut",
            "maintenance_calories": None,
            "source": "coach",
        }
        _, row = self._run_update(existing, {"goal_tier": "bulk"})

        self.assertEqual(row["goal_tier"], "bulk")
        self.assertEqual(row["maintenance_calories"], 2500)
        self.assertEqual(row["calories"], 3000)

    def test_explicit_macros_backfill_maintenance_when_missing(self):
        existing = {
            "client_id": "client-1",
            "calories": 2500,
            "protein_g": 180,
            "carbs_g": 250,
            "fat_g": 70,
            "goal_tier": "maintain",
            "maintenance_calories": None,
            "source": "auto",
        }
        _, row = self._run_update(
            existing,
            {
                "calories": 2200,
                "protein_g": 190,
                "carbs_g": 200,
                "fat_g": 65,
                "goal_tier": "cut",
            },
        )

        self.assertEqual(row["calories"], 2200)
        self.assertEqual(row["protein_g"], 190)
        self.assertEqual(row["goal_tier"], "cut")
        self.assertEqual(row["maintenance_calories"], 2700)

    def test_explicit_macros_preserve_existing_maintenance(self):
        existing = {
            "client_id": "client-1",
            "calories": 2000,
            "protein_g": 180,
            "carbs_g": 180,
            "fat_g": 60,
            "goal_tier": "cut",
            "maintenance_calories": 2500,
            "nutrition_markdown": None,
            "meal_plan": None,
            "source": "coach",
        }
        _, row = self._run_update(existing, {"calories": 2100})

        self.assertNotIn("nutrition_markdown", row)
        self.assertNotIn("meal_plan", row)
        self.assertEqual(row["calories"], 2100)
        self.assertEqual(row["maintenance_calories"], 2500)


if __name__ == "__main__":
    unittest.main()
