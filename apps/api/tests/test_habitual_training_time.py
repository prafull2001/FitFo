"""Tests for the habitual-training-hour derivation and personal push windows."""

from __future__ import annotations

import unittest
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from app.services import habitual_training_time
from app.services.push_send_window import (
    STREAK_RISK_PERSONAL_MAX_START_HOUR,
    STREAK_RISK_PERSONAL_MIN_START_HOUR,
    personal_streak_risk_start_hour,
)

UTC = ZoneInfo("UTC")
NOW = datetime(2026, 7, 29, 12, 0, tzinfo=timezone.utc)


def _row(days_ago: int, hour: int, *, tags: list[str] | None = None) -> dict:
    completed = (NOW - timedelta(days=days_ago)).replace(hour=hour, minute=30)
    return {
        "completed_at": completed.isoformat(),
        "tags": tags or [],
        "workout_plan": {"workout_type": "strength"},
    }


class HabitualLocalHourTests(unittest.TestCase):
    def test_modal_hour_wins(self) -> None:
        rows = [
            _row(1, 6),
            _row(3, 6),
            _row(5, 6),
            _row(7, 6),
            _row(9, 18),
        ]
        self.assertEqual(
            habitual_training_time.habitual_local_hour_from_rows(rows, UTC, now=NOW),
            6,
        )

    def test_below_min_samples_returns_none(self) -> None:
        rows = [_row(1, 6), _row(2, 6), _row(3, 6)]
        self.assertIsNone(
            habitual_training_time.habitual_local_hour_from_rows(rows, UTC, now=NOW)
        )

    def test_synthetic_rows_are_excluded(self) -> None:
        # Rest days / freezes sit at local noon; they must not create a habit.
        rows = [
            _row(1, 12, tags=["rest_day"]),
            _row(2, 12, tags=["streak_freeze"]),
            _row(3, 12, tags=["rest_day"]),
            _row(4, 12, tags=["streak_freeze"]),
            _row(5, 7),
            _row(6, 7),
            _row(7, 7),
            _row(8, 7),
        ]
        self.assertEqual(
            habitual_training_time.habitual_local_hour_from_rows(rows, UTC, now=NOW),
            7,
        )

    def test_recent_sessions_outweigh_older_habit(self) -> None:
        # 4 old evening sessions vs 3 recent (double-weighted) morning ones:
        # 3 * 2.0 = 6.0 beats 4 * 1.0.
        rows = [
            _row(2, 7),
            _row(4, 7),
            _row(6, 7),
            _row(20, 19),
            _row(25, 19),
            _row(30, 19),
            _row(35, 19),
        ]
        self.assertEqual(
            habitual_training_time.habitual_local_hour_from_rows(rows, UTC, now=NOW),
            7,
        )

    def test_rows_outside_lookback_are_ignored(self) -> None:
        rows = [
            _row(habitual_training_time.LOOKBACK_DAYS + 5, 6),
            _row(habitual_training_time.LOOKBACK_DAYS + 6, 6),
            _row(habitual_training_time.LOOKBACK_DAYS + 7, 6),
            _row(habitual_training_time.LOOKBACK_DAYS + 8, 6),
        ]
        self.assertIsNone(
            habitual_training_time.habitual_local_hour_from_rows(rows, UTC, now=NOW)
        )

    def test_local_timezone_shifts_the_hour(self) -> None:
        # 13:30 UTC == 06:30 in Los Angeles (July, UTC-7).
        rows = [_row(1, 13), _row(2, 13), _row(3, 13), _row(4, 13)]
        self.assertEqual(
            habitual_training_time.habitual_local_hour_from_rows(
                rows, ZoneInfo("America/Los_Angeles"), now=NOW
            ),
            6,
        )


class PersonalStartHourTests(unittest.TestCase):
    def test_grace_after_usual_hour(self) -> None:
        self.assertEqual(personal_streak_risk_start_hour(12), 14)

    def test_clamped_to_morning_floor(self) -> None:
        self.assertEqual(
            personal_streak_risk_start_hour(5), STREAK_RISK_PERSONAL_MIN_START_HOUR
        )

    def test_clamped_to_evening_ceiling(self) -> None:
        self.assertEqual(
            personal_streak_risk_start_hour(22), STREAK_RISK_PERSONAL_MAX_START_HOUR
        )


if __name__ == "__main__":
    unittest.main()
