from __future__ import annotations

import unittest
from unittest import mock

from app.services import coaching_nutrition_ai as nutrition_ai
from app.services import coaching_plan_delivery
from tests.coaching_fakes import FakeSupabase


def _meal_plan() -> dict:
    return {
        "source": "test",
        "days": [
            {
                "day": "mon",
                "meals": [
                    {
                        "slot": "breakfast",
                        "recipe": {"name": "Oats"},
                        "nutrition": {"calories": 800},
                    }
                ],
            }
        ],
    }


class PlanReviewMealGenerationRaceTests(unittest.TestCase):
    def _job(self) -> dict:
        plan = {
            "calories": 2600,
            "protein_g": 150,
            "carbs_g": 399,
            "fat_g": 45,
            "meals_per_day": 3,
        }
        return {
            "id": "job-1",
            "client_id": "client-1",
            "coach_id": "coach-1",
            "status": "pending_review",
            "nutrition_plan": plan,
            "nutrition_skeleton": nutrition_ai.default_skeleton(3),
            "meal_plan": None,
            "meal_plan_fingerprint": None,
            "input_snapshot": {},
            "updated_at": "2026-07-20T12:00:00+00:00",
        }

    def test_macro_edit_rejects_an_inflight_stale_recipe_result(self):
        db = FakeSupabase({"coaching_plan_jobs": [self._job()]})

        def generate_then_edit(**_kwargs):
            row = db.tables["coaching_plan_jobs"][0]
            row["nutrition_plan"] = {**row["nutrition_plan"], "calories": 2500}
            row["meal_plan_fingerprint"] = None
            row["updated_at"] = "2026-07-20T12:00:01+00:00"
            return _meal_plan()

        with (
            mock.patch.object(
                coaching_plan_delivery, "get_coaching_supabase", return_value=db
            ),
            mock.patch.object(
                coaching_plan_delivery, "_ensure_job_nutrition", side_effect=lambda job: job
            ),
            mock.patch(
                "app.services.coaching_nutrition_service.build_week_meal_plan_payload",
                side_effect=generate_then_edit,
            ),
        ):
            result = coaching_plan_delivery.generate_job_meal_plan(
                "job-1", coach_id="coach-1"
            )

        row = db.tables["coaching_plan_jobs"][0]
        self.assertEqual(result["status"], "superseded")
        self.assertEqual(row["nutrition_plan"]["calories"], 2500)
        self.assertIsNone(row["meal_plan"])
        self.assertIsNone(row["meal_plan_fingerprint"])

    def test_unchanged_review_accepts_recipe_result(self):
        db = FakeSupabase({"coaching_plan_jobs": [self._job()]})
        with (
            mock.patch.object(
                coaching_plan_delivery, "get_coaching_supabase", return_value=db
            ),
            mock.patch.object(
                coaching_plan_delivery, "_ensure_job_nutrition", side_effect=lambda job: job
            ),
            mock.patch(
                "app.services.coaching_nutrition_service.build_week_meal_plan_payload",
                return_value=_meal_plan(),
            ),
        ):
            result = coaching_plan_delivery.generate_job_meal_plan(
                "job-1", coach_id="coach-1"
            )

        row = db.tables["coaching_plan_jobs"][0]
        self.assertEqual(result["status"], "completed")
        self.assertEqual(row["nutrition_plan"]["calories"], 2600)
        self.assertEqual(row["meal_plan"]["days"][0]["day"], "mon")
        self.assertEqual(row["meal_plan_fingerprint"], result["meal_plan_fingerprint"])


if __name__ == "__main__":
    unittest.main()
