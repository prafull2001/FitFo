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
    @patch("app.routers.leaderboard.supabase_db.fetch_fitfo_score_leaderboard")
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
                "fitfo_score": 420,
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
        fetch_rows.assert_called_once_with("viewer-id", limit=50)

    @patch("app.routers.leaderboard.supabase_db.fetch_total_user_count", return_value=20_431)
    @patch("app.routers.leaderboard.leaderboard_showcase.apply_streak_showcase")
    @patch("app.routers.leaderboard.supabase_db.fetch_streak_leaderboard_with_scores")
    def test_leaderboard_metric_streak_uses_streak_ranker(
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
                "current_streak_days": 12,
                "longest_streak_days": 12,
                "total_workouts": 20,
                "fitfo_score": 300,
                "is_current_user": False,
                "total_participants": 10,
            }
        ]
        apply_showcase.return_value = ([], None)

        resp = self.client.get("/leaderboard?metric=streak")

        self.assertEqual(resp.status_code, 200)
        fetch_rows.assert_called_once_with("viewer-id", limit=50)

    @patch("app.routers.leaderboard.can_view_community_leaderboard", return_value=False)
    def test_community_leaderboard_forbidden_for_non_member(self, _is_member) -> None:
        resp = self.client.get("/leaderboard/community?community_id=comm-1")
        self.assertEqual(resp.status_code, 403)

    @patch("app.routers.leaderboard.can_view_community_leaderboard", return_value=True)
    @patch("app.routers.leaderboard.supabase_db.fetch_community_streak_leaderboard")
    def test_community_leaderboard_returns_member_ranks(
        self,
        fetch_rows,
        _is_member,
    ) -> None:
        fetch_rows.return_value = [
            {
                "rank": 1,
                "user_id": "viewer-id",
                "username": "vivaan",
                "full_name": "Vivaan",
                "avatar_url": None,
                "current_streak_days": 6,
                "longest_streak_days": 10,
                "total_workouts": 20,
                "fitfo_score": 880,
                "is_current_user": True,
                "last_workout_id": None,
                "last_workout_title": "Back Builder",
                "last_workout_completed_at": None,
                "last_workout_exercise_count": None,
            }
        ]
        resp = self.client.get("/leaderboard/community?community_id=comm-1&limit=10")
        self.assertEqual(resp.status_code, 200)
        payload = resp.json()
        self.assertEqual(len(payload["entries"]), 1)
        self.assertEqual(payload["entries"][0]["username"], "vivaan")
        fetch_rows.assert_called_once_with(
            "viewer-id", "comm-1", limit=10, metric="score"
        )


if __name__ == "__main__":
    unittest.main()
