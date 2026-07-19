from __future__ import annotations

import unittest
from unittest.mock import patch

from app.schemas.leaderboard import LeaderboardEntry
from app.services import leaderboard_showcase


def _entry(
    rank: int,
    user_id: str,
    *,
    streak: int = 10,
    is_current_user: bool = False,
) -> LeaderboardEntry:
    return LeaderboardEntry(
        rank=rank,
        user_id=user_id,
        username=f"user{rank}",
        full_name=f"User {rank}",
        current_streak_days=streak,
        longest_streak_days=streak,
        total_workouts=streak,
        is_current_user=is_current_user,
    )


class TestLeaderboardShowcase(unittest.TestCase):
    def setUp(self):
        leaderboard_showcase._jacob_profile.cache_clear()

    @patch("app.services.leaderboard_showcase.jacob_showcase_user_id", return_value="jacob-id")
    @patch(
        "app.services.leaderboard_showcase._jacob_profile",
        return_value={
            "id": "jacob-id",
            "username": "jacoboestreichercoaching",
            "full_name": "Jacob Oestreicher",
            "avatar_url": "/assets/team/jacob1.jpeg",
        },
    )
    def test_pins_jacob_at_one_and_renumbers_rest(self, *_mocks):
        entries = [
            _entry(1, "alice-id", streak=20),
            _entry(2, "jacob-id", streak=18),
            _entry(3, "bob-id", streak=15),
        ]

        result, pinned = leaderboard_showcase.apply_streak_showcase(
            entries,
            None,
            viewer_id="viewer-id",
            limit=10,
        )

        self.assertIsNone(pinned)
        self.assertEqual(len(result), 3)
        self.assertEqual(result[0].rank, 1)
        self.assertEqual(result[0].user_id, "jacob-id")
        self.assertEqual(result[0].current_streak_days, 50)
        self.assertTrue(
            result[0].avatar_url.endswith("/assets/team/jacob1.jpeg"),
        )
        self.assertTrue(result[0].avatar_url.startswith("https://"))
        self.assertEqual(result[1].user_id, "alice-id")
        self.assertEqual(result[1].rank, 2)
        self.assertEqual(result[2].user_id, "bob-id")
        self.assertEqual(result[2].rank, 3)

    @patch("app.services.leaderboard_showcase.jacob_showcase_user_id", return_value="jacob-id")
    @patch(
        "app.services.leaderboard_showcase._jacob_profile",
        return_value={"id": "jacob-id", "full_name": "Jacob Oestreicher"},
    )
    def test_viewing_as_jacob_clears_pinned_row(self, *_mocks):
        pinned = _entry(12, "jacob-id", streak=12, is_current_user=True)
        entries = [_entry(1, "alice-id", streak=20)]

        result, current = leaderboard_showcase.apply_streak_showcase(
            entries,
            pinned,
            viewer_id="jacob-id",
            limit=10,
        )

        self.assertIsNone(current)
        self.assertEqual(result[0].user_id, "jacob-id")
        self.assertTrue(result[0].is_current_user)
        self.assertEqual(result[0].current_streak_days, 50)

    @patch("app.services.leaderboard_showcase.jacob_showcase_user_id", return_value="jacob-id")
    @patch(
        "app.services.leaderboard_showcase._jacob_profile",
        return_value={"id": "jacob-id"},
    )
    def test_pinned_viewer_rank_is_shifted_down_one(self, *_mocks):
        pinned = _entry(18, "viewer-id", streak=4, is_current_user=True)
        entries = [_entry(1, "alice-id", streak=20)]

        _, current = leaderboard_showcase.apply_streak_showcase(
            entries,
            pinned,
            viewer_id="viewer-id",
            limit=10,
        )

        self.assertIsNotNone(current)
        self.assertEqual(current.rank, 19)

    @patch("app.services.leaderboard_showcase.jacob_showcase_enabled", return_value=False)
    def test_disabled_leaves_rows_unchanged(self, *_mocks):
        entries = [_entry(1, "alice-id", streak=20)]
        result, pinned = leaderboard_showcase.apply_streak_showcase(
            entries,
            None,
            viewer_id="viewer-id",
            limit=10,
        )
        self.assertEqual(result, entries)
        self.assertIsNone(pinned)

    @patch("app.services.leaderboard_showcase.jacob_showcase_user_id", return_value="jacob-id")
    @patch(
        "app.services.leaderboard_showcase._jacob_profile",
        return_value={"id": "jacob-id", "full_name": "Jacob Oestreicher"},
    )
    def test_viewer_at_limit_is_kept_as_pinned_when_jacob_inserted(self, *_mocks):
        """Viewer at rank==limit was sliced out of the top list after Jacob pin."""
        entries = [
            _entry(rank, f"user-{rank}", streak=100 - rank)
            for rank in range(1, 10)
        ] + [_entry(10, "viewer-id", streak=1, is_current_user=True)]

        result, pinned = leaderboard_showcase.apply_streak_showcase(
            entries,
            None,
            viewer_id="viewer-id",
            limit=10,
        )

        self.assertTrue(any(entry.user_id == "jacob-id" for entry in result))
        self.assertFalse(any(entry.user_id == "viewer-id" for entry in result))
        self.assertIsNotNone(pinned)
        self.assertEqual(pinned.user_id, "viewer-id")
        self.assertEqual(pinned.rank, 11)

    def test_resolve_avatar_url_absolutizes_relative_paths(self):
        resolved = leaderboard_showcase._resolve_avatar_url(
            "/assets/team/jacob1.jpeg",
        )
        self.assertTrue(resolved.startswith("https://"))
        self.assertTrue(resolved.endswith("/assets/team/jacob1.jpeg"))
        self.assertEqual(
            leaderboard_showcase._resolve_avatar_url(
                "https://cdn.example.com/jacob.jpg",
            ),
            "https://cdn.example.com/jacob.jpg",
        )


if __name__ == "__main__":
    unittest.main()
