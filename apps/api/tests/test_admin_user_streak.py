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

    def test_backfill_prefers_forward_extension(self) -> None:
        days = {date(2026, 7, day) for day in range(5, 15)}
        missing = admin_user_streak.days_to_backfill_for_target_streak(
            days,
            today=date(2026, 7, 15),
            target_days=11,
        )
        self.assertEqual(missing, [date(2026, 7, 15)])

        simulated = set(days)
        simulated.update(missing)
        after = admin_user_streak.streak_stats(simulated, today=date(2026, 7, 15))
        self.assertEqual(after["current_days"], 11)

    def test_fresh_restart_from_broken_streak(self) -> None:
        """Broken streak (0 current) can still be set to the exact target."""
        days = {
            date(2026, 6, 1),
            date(2026, 6, 2),
            date(2026, 6, 10),
        }
        missing = admin_user_streak.days_to_backfill_for_target_streak(
            days,
            today=date(2026, 7, 17),
            target_days=15,
        )
        self.assertEqual(len(missing), 15)
        self.assertEqual(missing[0], date(2026, 7, 3))
        self.assertEqual(missing[-1], date(2026, 7, 17))

        simulated = set(days)
        simulated.update(missing)
        after = admin_user_streak.streak_stats(simulated, today=date(2026, 7, 17))
        self.assertEqual(after["current_days"], 15)

    def test_backfill_fills_gaps_in_target_window(self) -> None:
        days = {date(2026, 7, 4)} | {date(2026, 7, day) for day in range(6, 16)}
        missing = admin_user_streak.days_to_backfill_for_target_streak(
            days,
            today=date(2026, 7, 15),
            target_days=11,
        )
        self.assertEqual(missing, [date(2026, 7, 5)])

        simulated = set(days)
        simulated.update(missing)
        after = admin_user_streak.streak_stats(simulated, today=date(2026, 7, 15))
        # Window-fill ignores whether older workouts connect: filling Jul 5
        # bridges into the pre-existing Jul 4, so the real chain is 12 days
        # even though the target window itself is 11.
        self.assertEqual(after["current_days"], 12)

    def test_backfill_extends_backward_one_day_at_a_time(self) -> None:
        days = {date(2026, 7, day) for day in range(10, 15)}
        missing = admin_user_streak.days_to_backfill_for_target_streak(
            days,
            today=date(2026, 7, 14),
            target_days=6,
        )
        self.assertEqual(missing, [date(2026, 7, 9)])

        simulated = set(days)
        simulated.update(missing)
        after = admin_user_streak.streak_stats(simulated, today=date(2026, 7, 14))
        self.assertEqual(after["current_days"], 6)

    def test_backfill_when_streak_already_met(self) -> None:
        days = {
            date(2026, 7, 11),
            date(2026, 7, 12),
            date(2026, 7, 13),
        }
        missing = admin_user_streak.days_to_backfill_for_target_streak(
            days,
            today=date(2026, 7, 13),
            target_days=3,
        )
        self.assertEqual(missing, [])

    def test_admin_streak_workout_plan_includes_blocks(self) -> None:
        plan = admin_user_streak.ADMIN_STREAK_WORKOUT_PLAN
        self.assertIn("blocks", plan)
        self.assertEqual(plan["blocks"], [])
        self.assertEqual(plan["workout_type"], "admin_streak_restore")


if __name__ == "__main__":
    unittest.main()
