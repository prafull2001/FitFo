"""Leaderboard API response shape."""

from __future__ import annotations

import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app
from app.routers.deps import require_profile_id


class LeaderboardRouterTests(unittest.TestCase):
    def setUp(self) -> None:
        self.client = TestClient(app)
        app.dependency_overrides[require_profile_id] = lambda: "viewer-id"

    def tearDown(self) -> None:
        app.dependency_overrides.pop(require_profile_id, None)

    @patch("app.routers.leaderboard.supabase_db.fetch_total_user_count", return_value=20_431)
    @patch("app.routers.leaderboard.leaderboard_showcase.apply_streak_showcase")
    @patch("app.routers.leaderboard.supabase_db.fetch_streak_leaderboard")
    def test_streak_leaderboard_includes_total_users(
        self,
        fetch_rows,
        apply_showcase,
        _fetch_total_users,
    ) -> None:
        fetch_rows.return_value = [
            {
                "rank": 1,
                "user_id": "user-1",
                "username": "alpha",
                "full_name": "Alpha",
                "avatar_url": None,
                "current_streak_days": 5,
                "longest_streak_days": 5,
                "total_workouts": 12,
                "is_current_user": False,
                "last_workout_id": None,
                "last_workout_title": None,
                "last_workout_completed_at": None,
                "last_workout_exercise_count": None,
                "total_participants": 42,
            }
        ]
        apply_showcase.return_value = ([], None)

        resp = self.client.get("/leaderboard")

        self.assertEqual(resp.status_code, 200)
        payload = resp.json()
        self.assertEqual(payload["total_users"], 20_431)
        self.assertEqual(payload["total_participants"], 42)


if __name__ == "__main__":
    unittest.main()
