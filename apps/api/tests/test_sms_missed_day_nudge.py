"""Tests for MyFitnessPal-style missed-workout SMS nudges."""

from __future__ import annotations

import unittest
from datetime import date, datetime, timezone
from unittest.mock import MagicMock, patch

from app.services import sms_missed_day_nudge as nudge
from app.services.engagement_notifications import EngagementContext
from app.services.sms_missed_day_nudge import MissedDayCandidate


class MissedDayCopyTests(unittest.TestCase):
    def test_missed_workout_copy(self) -> None:
        body = nudge.build_missed_workout_sms(name="Arjun")
        self.assertIn("Arjun", body)
        self.assertIn("haven't logged today's workout", body)
        self.assertIn("STOP", body)

    def test_idle_copy(self) -> None:
        body = nudge.build_idle_3d_sms(name="Sam")
        self.assertIn("Sam", body)
        self.assertIn("few days", body)

    def test_kind_includes_local_date(self) -> None:
        self.assertEqual(
            nudge.missed_workout_kind_for_local_date(date(2026, 7, 10)),
            "sms-missed-workout-2026-07-10",
        )


class MissedDaySchedulerTests(unittest.TestCase):
    def test_fire_missed_workout_sms_sends_when_no_log_today(self) -> None:
        now = datetime(2026, 7, 10, 22, 0, tzinfo=timezone.utc)  # 18:00 ET
        candidate = MissedDayCandidate(
            client_id="client-1",
            profile_id="user-1",
            phone="+15551234567",
            display_name="Arjun",
            timezone_name="America/New_York",
        )

        with (
            patch.object(nudge.twilio_sms, "sms_configured", return_value=True),
            patch.object(nudge, "list_missed_day_candidates", return_value=[candidate]),
            patch.object(nudge, "_already_sent", return_value=False),
            patch.object(
                nudge.user_activity,
                "build_engagement_context",
                return_value=EngagementContext(completed_count=4, saved_count=1),
            ),
            patch.object(
                nudge.user_activity,
                "has_completed_workout_on_local_date",
                return_value=False,
            ),
            patch.object(
                nudge.twilio_sms,
                "send_sms",
                return_value=MagicMock(sid="SM123"),
            ) as send_sms,
            patch.object(nudge, "_log_sms"),
            patch.object(nudge, "_record_notification_log") as record,
        ):
            sent = nudge.fire_missed_workout_sms(now=now)

        self.assertEqual(sent, 1)
        send_sms.assert_called_once()
        record.assert_called_once()
        self.assertEqual(
            record.call_args.kwargs["kind"],
            "sms-missed-workout-2026-07-10",
        )

    def test_skips_when_already_logged_today(self) -> None:
        now = datetime(2026, 7, 10, 22, 0, tzinfo=timezone.utc)
        candidate = MissedDayCandidate(
            client_id="client-1",
            profile_id="user-1",
            phone="+15551234567",
            display_name="Arjun",
            timezone_name="America/New_York",
        )

        with (
            patch.object(nudge.twilio_sms, "sms_configured", return_value=True),
            patch.object(nudge, "list_missed_day_candidates", return_value=[candidate]),
            patch.object(nudge, "_already_sent", return_value=False),
            patch.object(
                nudge.user_activity,
                "build_engagement_context",
                return_value=EngagementContext(completed_count=4),
            ),
            patch.object(
                nudge.user_activity,
                "has_completed_workout_on_local_date",
                return_value=True,
            ),
            patch.object(nudge.twilio_sms, "send_sms") as send_sms,
        ):
            sent = nudge.fire_missed_workout_sms(now=now)

        self.assertEqual(sent, 0)
        send_sms.assert_not_called()

    def test_skips_outside_evening_window(self) -> None:
        now = datetime(2026, 7, 10, 15, 0, tzinfo=timezone.utc)  # 11:00 ET
        candidate = MissedDayCandidate(
            client_id="client-1",
            profile_id="user-1",
            phone="+15551234567",
            display_name="Arjun",
            timezone_name="America/New_York",
        )

        with (
            patch.object(nudge.twilio_sms, "sms_configured", return_value=True),
            patch.object(nudge, "list_missed_day_candidates", return_value=[candidate]),
            patch.object(nudge.twilio_sms, "send_sms") as send_sms,
        ):
            sent = nudge.fire_missed_workout_sms(now=now)

        self.assertEqual(sent, 0)
        send_sms.assert_not_called()


class LocalWorkoutDayTests(unittest.TestCase):
    def test_local_calendar_date_uses_timezone(self) -> None:
        from app.services import user_activity

        # 2026-07-10 02:00 UTC == 2026-07-09 22:00 America/New_York
        moment = datetime(2026, 7, 10, 2, 0, tzinfo=timezone.utc)
        self.assertEqual(
            user_activity.local_calendar_date(
                moment=moment,
                timezone_name="America/New_York",
            ),
            date(2026, 7, 9),
        )


if __name__ == "__main__":
    unittest.main()
