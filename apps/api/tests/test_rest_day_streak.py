from __future__ import annotations

import unittest
from unittest.mock import patch

from app.services import rest_day_streak


class RestDayClassificationTests(unittest.TestCase):
    def test_rest_day_by_type_and_tag(self) -> None:
        self.assertTrue(
            rest_day_streak.is_rest_day_row(
                {"tags": ["rest_day"], "workout_plan": {"workout_type": "rest_day"}}
            )
        )
        self.assertFalse(
            rest_day_streak.is_rest_day_row(
                {"tags": [], "workout_plan": {"workout_type": "strength"}}
            )
        )

    def test_admin_restore_is_not_real_workout(self) -> None:
        self.assertFalse(
            rest_day_streak.is_real_workout_row(
                {
                    "tags": ["admin_streak_restore"],
                    "workout_plan": {"workout_type": "admin_streak_restore"},
                }
            )
        )


class RestDayLogTests(unittest.TestCase):
    @patch("app.services.rest_day_streak.create_completed_workout")
    @patch("app.services.rest_day_streak.list_completed_workouts")
    @patch("app.services.rest_day_streak.get_profile_timezone", return_value="America/New_York")
    def test_creates_rest_day_when_empty_today(
        self, _tz, list_cw, create_cw
    ) -> None:
        list_cw.return_value = []
        create_cw.return_value = {"id": "r1", "title": "Rest day", "tags": ["rest_day"]}
        row = rest_day_streak.log_rest_day("user-1")
        self.assertEqual(row["id"], "r1")
        create_cw.assert_called_once()
        kwargs = create_cw.call_args.kwargs
        self.assertEqual(kwargs["title"], "Rest day")
        self.assertEqual(kwargs["exercises"], [])
        self.assertEqual(kwargs["tags"], ["rest_day"])
        self.assertEqual(kwargs["workout_plan"]["workout_type"], "rest_day")

    @patch("app.services.rest_day_streak.create_completed_workout")
    @patch("app.services.rest_day_streak.list_completed_workouts")
    @patch("app.services.rest_day_streak.get_profile_timezone", return_value="UTC")
    def test_idempotent_when_rest_day_exists(
        self, _tz, list_cw, create_cw
    ) -> None:
        from datetime import datetime, timezone

        today_noon = datetime.now(timezone.utc).replace(
            hour=12, minute=0, second=0, microsecond=0
        ).isoformat()
        existing = {
            "id": "existing",
            "tags": ["rest_day"],
            "workout_plan": {"workout_type": "rest_day"},
            "completed_at": today_noon,
        }
        list_cw.return_value = [existing]
        row = rest_day_streak.log_rest_day("user-1")
        self.assertEqual(row["id"], "existing")
        create_cw.assert_not_called()

    @patch("app.services.rest_day_streak.create_completed_workout")
    @patch("app.services.rest_day_streak.list_completed_workouts")
    @patch("app.services.rest_day_streak.get_profile_timezone", return_value="UTC")
    def test_rejects_when_real_workout_today(
        self, _tz, list_cw, create_cw
    ) -> None:
        from datetime import datetime, timezone

        today_noon = datetime.now(timezone.utc).replace(
            hour=12, minute=0, second=0, microsecond=0
        ).isoformat()
        list_cw.return_value = [
            {
                "id": "w1",
                "tags": [],
                "workout_plan": {"workout_type": "strength"},
                "completed_at": today_noon,
            }
        ]
        with self.assertRaises(rest_day_streak.RestDayError) as ctx:
            rest_day_streak.log_rest_day("user-1")
        self.assertEqual(ctx.exception.code, "real_workout_exists")
        create_cw.assert_not_called()


from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.routers import completed_workouts
from app.routers.deps import require_profile_id
from app.services.rest_day_streak import RestDayError


def _client() -> TestClient:
    app = FastAPI()
    app.include_router(completed_workouts.router)
    app.dependency_overrides[require_profile_id] = lambda: "user-1"
    return TestClient(app)


class RestDayRouterTests(unittest.TestCase):
    @patch("app.routers.completed_workouts.rest_day_streak.log_rest_day")
    def test_rest_day_ok(self, log_fn) -> None:
        log_fn.return_value = {
            "id": "r1",
            "user_id": "user-1",
            "workout_id": None,
            "job_id": None,
            "source_url": None,
            "title": "Rest day",
            "description": None,
            "summary": "Rest day",
            "exercises": [],
            "workout_plan": {"title": "Rest day", "workout_type": "rest_day", "equipment": [], "blocks": [], "notes": None},
            "notes": "rest_day",
            "calories": None,
            "difficulty": None,
            "tags": ["rest_day"],
            "average_rest_seconds": None,
            "started_at": "2026-07-17T16:00:00+00:00",
            "completed_at": "2026-07-17T16:00:00+00:00",
            "created_at": None,
            "updated_at": None,
        }
        res = _client().post("/completed-workouts/rest-day")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()["title"], "Rest day")

    @patch("app.routers.completed_workouts.rest_day_streak.log_rest_day")
    def test_rest_day_conflict(self, log_fn) -> None:
        log_fn.side_effect = RestDayError("real_workout_exists", "already logged")
        res = _client().post("/completed-workouts/rest-day")
        self.assertEqual(res.status_code, 409)
