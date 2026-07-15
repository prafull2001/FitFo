from __future__ import annotations

import unittest
from datetime import date

from app.services import admin_user_streak


class AdminUserStreakTests(unittest.TestCase):
    def test_streak_stats_current_and_longest(self) -> None:
        days = {
            date(2026, 7, 1),
            date(2026, 7, 2),
            date(2026, 7, 3),
            date(2026, 7, 10),
            date(2026, 7, 11),
        }
        stats = admin_user_streak.streak_stats(days, today=date(2026, 7, 11))
        self.assertEqual(stats["current_days"], 2)
        self.assertEqual(stats["longest_days"], 3)

    def test_missing_days_for_target_streak(self) -> None:
        days = {
            date(2026, 7, 13),
            date(2026, 7, 15),
        }
        missing = admin_user_streak.missing_days_for_target_streak(
            days,
            target_days=5,
            anchor_day=date(2026, 7, 15),
        )
        self.assertEqual(
            missing,
            [
                date(2026, 7, 11),
                date(2026, 7, 12),
                date(2026, 7, 14),
            ],
        )

    def test_missing_days_when_streak_already_met(self) -> None:
        days = {
            date(2026, 7, 11),
            date(2026, 7, 12),
            date(2026, 7, 13),
        }
        missing = admin_user_streak.missing_days_for_target_streak(
            days,
            target_days=3,
            anchor_day=date(2026, 7, 13),
        )
        self.assertEqual(missing, [])


if __name__ == "__main__":
    unittest.main()
