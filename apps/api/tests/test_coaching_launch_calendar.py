"""Unit tests for coach launch calendar playbook + reminder gating."""

from __future__ import annotations

import unittest
from datetime import datetime
from unittest import mock
from zoneinfo import ZoneInfo

from app.services import coaching_launch_calendar as cal

_ET = ZoneInfo("America/New_York")


class LaunchCalendarEligibilityTests(unittest.TestCase):
    def test_jesse_handles_eligible(self):
        self.assertTrue(cal.coach_eligible_for_launch_calendar({"handle": "jesse"}))
        self.assertTrue(cal.coach_eligible_for_launch_calendar({"handle": "@Jesse_Wilson7"}))
        self.assertFalse(cal.coach_eligible_for_launch_calendar({"handle": "jacob"}))

    def test_calendar_hidden_outside_window(self):
        coach = {"id": "c1", "handle": "jesse"}
        with mock.patch.object(cal, "_load_completions", return_value={}):
            before = cal.get_launch_calendar(
                coach, now=datetime(2026, 7, 9, 12, tzinfo=_ET)
            )
            after = cal.get_launch_calendar(
                coach, now=datetime(2026, 7, 22, 12, tzinfo=_ET)
            )
        self.assertIsNone(before)
        self.assertIsNone(after)

    def test_due_today_and_progress(self):
        coach = {"id": "c1", "handle": "jesse"}
        with mock.patch.object(cal, "_load_completions", return_value={"announcement": "2026-07-10T15:00:00+00:00"}):
            payload = cal.get_launch_calendar(
                coach, now=datetime(2026, 7, 12, 10, tzinfo=_ET)
            )
        assert payload is not None
        self.assertEqual(payload["completed_count"], 1)
        self.assertEqual(payload["total_count"], 6)
        self.assertFalse(payload["all_done"])
        by_id = {t["id"]: t for t in payload["tasks"]}
        self.assertEqual(by_id["announcement"]["status"], "done")
        self.assertEqual(by_id["natural_1"]["status"], "due_today")
        self.assertEqual(by_id["vsl"]["status"], "upcoming")
        self.assertEqual(payload["next_due"]["id"], "natural_1")

    def test_overdue_next_due(self):
        coach = {"id": "c1", "handle": "jesse"}
        with mock.patch.object(cal, "_load_completions", return_value={}):
            payload = cal.get_launch_calendar(
                coach, now=datetime(2026, 7, 13, 10, tzinfo=_ET)
            )
        assert payload is not None
        self.assertEqual(payload["next_due"]["id"], "announcement")
        self.assertEqual(payload["next_due"]["status"], "overdue")

    def test_reminder_window_and_idempotency(self):
        coach = {
            "id": "c1",
            "handle": "jesse",
            "profile_id": "p1",
        }
        calendar = {
            "all_done": False,
            "total_count": 6,
            "completed_count": 0,
            "next_due": {"title": "Announcement post", "status": "due_today"},
        }
        with (
            mock.patch.object(cal, "_campaign_active", return_value=True),
            mock.patch.object(cal, "_eligible_coaches", return_value=[coach]),
            mock.patch.object(cal, "get_launch_calendar", return_value=calendar),
            mock.patch.object(cal, "_already_reminded_today", return_value=False),
            mock.patch(
                "app.services.coaching_notifications.notify_coach_launch_calendar"
            ) as notify,
        ):
            # Outside morning window
            sent = cal.fire_launch_calendar_reminders(
                now=datetime(2026, 7, 10, 14, tzinfo=_ET)
            )
            self.assertEqual(sent, 0)
            notify.assert_not_called()

            sent = cal.fire_launch_calendar_reminders(
                now=datetime(2026, 7, 10, 9, 30, tzinfo=_ET)
            )
            self.assertEqual(sent, 1)
            notify.assert_called_once()


if __name__ == "__main__":
    unittest.main()
