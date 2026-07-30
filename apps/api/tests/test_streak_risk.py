"""Tests for the streak-at-risk evening push (app.services.streak_risk)."""

from __future__ import annotations

import unittest
from datetime import date, datetime, timezone
from typing import Any, Dict, List
from unittest.mock import patch

from app.services import streak_risk
from app.services.push_send_window import (
    STREAK_RISK_END_HOUR,
    STREAK_RISK_START_HOUR,
    is_local_streak_risk_window,
)

# 19:00 UTC — inside the 18:00-20:59 window when the profile timezone is UTC.
IN_WINDOW_MOMENT = datetime(2026, 7, 8, 19, 0, tzinfo=timezone.utc)
# 09:00 UTC — well outside the evening window.
OUT_OF_WINDOW_MOMENT = datetime(2026, 7, 8, 9, 0, tzinfo=timezone.utc)


# ---------------------------------------------------------------------------
# Pure-function tests: window, kind formatting, copy.


class StreakRiskWindowTests(unittest.TestCase):
    def test_true_at_window_edges(self) -> None:
        start = datetime(2026, 7, 8, STREAK_RISK_START_HOUR, 0, tzinfo=timezone.utc)
        self.assertTrue(is_local_streak_risk_window(moment=start, timezone_name="UTC"))

        end_minus_one_minute = datetime(
            2026, 7, 8, STREAK_RISK_END_HOUR - 1, 59, tzinfo=timezone.utc
        )
        self.assertTrue(
            is_local_streak_risk_window(moment=end_minus_one_minute, timezone_name="UTC")
        )

    def test_false_outside_window_edges(self) -> None:
        before_start = datetime(2026, 7, 8, STREAK_RISK_START_HOUR - 1, 59, tzinfo=timezone.utc)
        self.assertFalse(
            is_local_streak_risk_window(moment=before_start, timezone_name="UTC")
        )

        at_end = datetime(2026, 7, 8, STREAK_RISK_END_HOUR, 0, tzinfo=timezone.utc)
        self.assertFalse(is_local_streak_risk_window(moment=at_end, timezone_name="UTC"))

    def test_blank_or_garbage_timezone_falls_back_to_utc(self) -> None:
        moment = datetime(2026, 7, 8, STREAK_RISK_START_HOUR, 30, tzinfo=timezone.utc)
        self.assertTrue(is_local_streak_risk_window(moment=moment, timezone_name=""))
        self.assertTrue(is_local_streak_risk_window(moment=moment, timezone_name="Not/A/Zone"))
        self.assertTrue(is_local_streak_risk_window(moment=moment, timezone_name=None))


class StreakRiskKindTests(unittest.TestCase):
    def test_kind_formatting(self) -> None:
        self.assertEqual(
            streak_risk.streak_risk_kind_for_local_date(date(2026, 7, 29)),
            "streak-at-risk-2026-07-29",
        )


class BuildMessageTests(unittest.TestCase):
    def test_two_to_six_day_band(self) -> None:
        title, body = streak_risk.build_message(4)
        self.assertTrue(title)
        self.assertTrue(body)
        self.assertIn("4", title + body)

    def test_seven_to_twenty_nine_day_band(self) -> None:
        title, body = streak_risk.build_message(10)
        self.assertTrue(title)
        self.assertTrue(body)
        self.assertIn("10", title + body)

    def test_thirty_plus_day_band(self) -> None:
        title, body = streak_risk.build_message(45)
        self.assertTrue(title)
        self.assertTrue(body)
        self.assertIn("45", title + body)


# ---------------------------------------------------------------------------
# fire_streak_risk_pushes — end-to-end sweep behavior.


class FireStreakRiskPushesTests(unittest.TestCase):
    def setUp(self) -> None:
        self.user_ids: List[str] = []
        self.tokens: Dict[str, str] = {}
        self.streaks: Dict[str, int] = {}
        self.timezones: Dict[str, str] = {}
        self.already_sent: set = set()
        self.completed_today: set = set()
        self.raise_for_users: set = set()
        # Behavioral timing inputs: None = unknown habit (fixed-window fallback).
        self.habitual_hours: Dict[str, int] = {}
        self.freeze_balances: Dict[str, int] = {}

        self.push_sends: List[Dict[str, Any]] = []
        self.log_inserts: List[Dict[str, Any]] = []

        self._patches = [
            patch.object(
                streak_risk,
                "list_user_ids_with_push_tokens",
                side_effect=lambda: list(self.user_ids),
            ),
            patch.object(
                streak_risk,
                "list_primary_expo_push_tokens_for_users",
                side_effect=lambda ids: {
                    uid: self.tokens[uid] for uid in ids if uid in self.tokens
                },
            ),
            patch.object(
                streak_risk,
                "fetch_streak_leaderboard",
                side_effect=self._fake_leaderboard,
            ),
            patch.object(
                streak_risk,
                "get_profile_timezone",
                side_effect=lambda uid: self.timezones.get(uid, "UTC"),
            ),
            patch.object(
                streak_risk.subscription_state,
                "has_notification_log",
                side_effect=self._fake_has_log,
            ),
            patch.object(
                streak_risk.subscription_state,
                "insert_notification_log",
                side_effect=self._fake_insert_log,
            ),
            patch.object(
                streak_risk.user_activity,
                "has_completed_workout_on_local_date",
                side_effect=self._fake_completed_today,
            ),
            patch.object(
                streak_risk.expo_push,
                "send_push",
                side_effect=self._fake_send_push,
            ),
            patch.object(
                streak_risk.habitual_training_time,
                "fetch_habitual_local_hour",
                side_effect=lambda uid, **kwargs: self.habitual_hours.get(uid),
            ),
            patch.object(
                streak_risk.streak_freeze,
                "get_balance",
                side_effect=lambda uid: self.freeze_balances.get(uid, 0),
            ),
        ]
        for p in self._patches:
            p.start()

    def tearDown(self) -> None:
        for p in self._patches:
            p.stop()

    def _fake_leaderboard(self, seed_user_id, *, limit=50):
        return [
            {"user_id": uid, "current_streak_days": streak}
            for uid, streak in self.streaks.items()
        ]

    def _fake_has_log(self, *, user_id, kind, subscription_state_id):
        return (user_id, kind) in self.already_sent

    def _fake_insert_log(self, *, user_id, kind, subscription_state_id, sent_payload, expo_response):
        self.log_inserts.append({"user_id": user_id, "kind": kind})
        self.already_sent.add((user_id, kind))
        return {"id": "row-1"}

    def _fake_completed_today(self, user_id, *, local_date, timezone_name):
        return user_id in self.completed_today

    def _fake_send_push(self, *, expo_push_tokens, title, body, data=None, log_label="push"):
        user_id = log_label.split("=", 1)[1] if "=" in log_label else None
        self.push_sends.append(
            {
                "user_id": user_id,
                "title": title,
                "body": body,
                "data": data,
                "tokens": expo_push_tokens,
            }
        )
        if user_id in self.raise_for_users:
            raise RuntimeError("expo blew up")
        return {"data": [{"status": "ok"}]}

    # -- tests --------------------------------------------------------

    def test_sends_once_for_eligible_user(self) -> None:
        self.user_ids = ["user-1"]
        self.tokens = {"user-1": "ExponentPushToken[abc]"}
        self.streaks = {"user-1": 5}

        sent = streak_risk.fire_streak_risk_pushes(now=IN_WINDOW_MOMENT)

        self.assertEqual(sent, 1)
        self.assertEqual(len(self.push_sends), 1)
        self.assertEqual(self.push_sends[0]["data"]["streakDays"], 5)
        self.assertEqual(self.push_sends[0]["data"]["kind"], streak_risk.PUSH_KIND)
        self.assertEqual(len(self.log_inserts), 1)
        self.assertEqual(self.log_inserts[0]["user_id"], "user-1")

    def test_no_send_when_already_trained_today(self) -> None:
        self.user_ids = ["user-1"]
        self.tokens = {"user-1": "ExponentPushToken[abc]"}
        self.streaks = {"user-1": 5}
        self.completed_today = {"user-1"}

        sent = streak_risk.fire_streak_risk_pushes(now=IN_WINDOW_MOMENT)

        self.assertEqual(sent, 0)
        self.assertEqual(len(self.push_sends), 0)
        self.assertEqual(len(self.log_inserts), 0)

    def test_no_send_for_streak_below_minimum(self) -> None:
        self.user_ids = ["user-1", "user-2"]
        self.tokens = {"user-1": "tok-1", "user-2": "tok-2"}
        self.streaks = {"user-1": 1, "user-2": 0}

        sent = streak_risk.fire_streak_risk_pushes(now=IN_WINDOW_MOMENT)

        self.assertEqual(sent, 0)
        self.assertEqual(len(self.push_sends), 0)

    def test_no_send_outside_window(self) -> None:
        self.user_ids = ["user-1"]
        self.tokens = {"user-1": "tok-1"}
        self.streaks = {"user-1": 5}

        sent = streak_risk.fire_streak_risk_pushes(now=OUT_OF_WINDOW_MOMENT)

        self.assertEqual(sent, 0)
        self.assertEqual(len(self.push_sends), 0)

    def test_no_send_when_already_in_notification_log(self) -> None:
        self.user_ids = ["user-1"]
        self.tokens = {"user-1": "tok-1"}
        self.streaks = {"user-1": 5}
        local_day = streak_risk.user_activity.local_calendar_date(
            moment=IN_WINDOW_MOMENT, timezone_name="UTC"
        )
        kind = streak_risk.streak_risk_kind_for_local_date(local_day)
        self.already_sent = {("user-1", kind)}

        sent = streak_risk.fire_streak_risk_pushes(now=IN_WINDOW_MOMENT)

        self.assertEqual(sent, 0)
        self.assertEqual(len(self.push_sends), 0)

    def test_send_push_exception_does_not_abort_sweep(self) -> None:
        self.user_ids = ["user-fail", "user-ok"]
        self.tokens = {"user-fail": "tok-1", "user-ok": "tok-2"}
        self.streaks = {"user-fail": 5, "user-ok": 5}
        self.raise_for_users = {"user-fail"}

        sent = streak_risk.fire_streak_risk_pushes(now=IN_WINDOW_MOMENT)

        self.assertEqual(sent, 1)
        attempted_user_ids = {s["user_id"] for s in self.push_sends}
        self.assertEqual(attempted_user_ids, {"user-fail", "user-ok"})
        self.assertEqual(len(self.log_inserts), 1)
        self.assertEqual(self.log_inserts[0]["user_id"], "user-ok")

    def test_no_send_without_push_token(self) -> None:
        self.user_ids = ["user-1"]
        self.tokens = {}
        self.streaks = {"user-1": 5}

        sent = streak_risk.fire_streak_risk_pushes(now=IN_WINDOW_MOMENT)

        self.assertEqual(sent, 0)
        self.assertEqual(len(self.push_sends), 0)

    def test_morning_trainer_gets_pinged_in_the_morning(self) -> None:
        """Habitual 6am lifter who hasn't trained by 9am hears about it then,
        not at 18:00 — the personal window opened at max(6+2, 9) = 9."""
        self.user_ids = ["user-1"]
        self.tokens = {"user-1": "tok-1"}
        self.streaks = {"user-1": 5}
        self.habitual_hours = {"user-1": 6}

        sent = streak_risk.fire_streak_risk_pushes(now=OUT_OF_WINDOW_MOMENT)

        self.assertEqual(sent, 1)
        # Morning copy: no midnight urgency at 9am.
        self.assertIn("usual training time", self.push_sends[0]["body"])

    def test_unknown_habit_still_waits_for_the_evening_window(self) -> None:
        self.user_ids = ["user-1"]
        self.tokens = {"user-1": "tok-1"}
        self.streaks = {"user-1": 5}

        self.assertEqual(streak_risk.fire_streak_risk_pushes(now=OUT_OF_WINDOW_MOMENT), 0)
        self.assertEqual(streak_risk.fire_streak_risk_pushes(now=IN_WINDOW_MOMENT), 1)

    def test_late_trainer_is_not_pinged_before_their_usual_time(self) -> None:
        """Habitual 20:00 lifter: 19:00 would be noise (they normally train
        later); the clamped personal start (20:00) still leaves a last call."""
        self.user_ids = ["user-1"]
        self.tokens = {"user-1": "tok-1"}
        self.streaks = {"user-1": 5}
        self.habitual_hours = {"user-1": 20}

        at_seven_pm = datetime(2026, 7, 8, 19, 0, tzinfo=timezone.utc)
        self.assertEqual(streak_risk.fire_streak_risk_pushes(now=at_seven_pm), 0)

        at_eight_pm = datetime(2026, 7, 8, 20, 0, tzinfo=timezone.utc)
        self.assertEqual(streak_risk.fire_streak_risk_pushes(now=at_eight_pm), 1)

    def test_freeze_balance_mentioned_for_long_streaks(self) -> None:
        self.user_ids = ["user-1"]
        self.tokens = {"user-1": "tok-1"}
        self.streaks = {"user-1": 14}
        self.freeze_balances = {"user-1": 2}

        streak_risk.fire_streak_risk_pushes(now=IN_WINDOW_MOMENT)

        self.assertIn("streak freeze", self.push_sends[0]["body"].lower())

    def test_no_freeze_mention_without_balance(self) -> None:
        self.user_ids = ["user-1"]
        self.tokens = {"user-1": "tok-1"}
        self.streaks = {"user-1": 14}

        streak_risk.fire_streak_risk_pushes(now=IN_WINDOW_MOMENT)

        self.assertNotIn("freeze", self.push_sends[0]["body"].lower())

    def test_returns_correct_count_across_multiple_users(self) -> None:
        self.user_ids = ["user-1", "user-2", "user-3"]
        self.tokens = {"user-1": "tok-1", "user-2": "tok-2", "user-3": "tok-3"}
        # user-3 is below MIN_STREAK_DAYS and should not count.
        self.streaks = {"user-1": 5, "user-2": 10, "user-3": 1}

        sent = streak_risk.fire_streak_risk_pushes(now=IN_WINDOW_MOMENT)

        self.assertEqual(sent, 2)
        self.assertEqual(len(self.log_inserts), 2)


if __name__ == "__main__":
    unittest.main()
