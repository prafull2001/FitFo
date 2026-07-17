"""Tests for re-engagement push copy + scheduler send loop."""

from __future__ import annotations

import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

from app.services import engagement_notifications, engagement_scheduler, user_activity
from app.services.engagement_notifications import EngagementContext


class EngagementNotificationCopyTests(unittest.TestCase):
    def test_day_1_default_copy_matches_strava_style(self) -> None:
        message = engagement_notifications.build_day_1_message(EngagementContext())
        self.assertEqual(message.title, "Day 1: let's go! 🙌")
        self.assertIn("TikTok", message.body)

    def test_day_1_saved_workout_copy(self) -> None:
        message = engagement_notifications.build_day_1_message(
            EngagementContext(saved_count=2, scheduled_count=0)
        )
        self.assertIn("2", message.body)
        self.assertEqual(message.kind, "engagement-day-1")

    def test_idle_copy(self) -> None:
        message = engagement_notifications.build_idle_7d_message(EngagementContext())
        self.assertEqual(message.kind, "engagement-idle-7d")
        self.assertIn("miss you", message.title.lower())


class EngagementSchedulerTests(unittest.TestCase):
    def test_fire_signup_milestone_sends_once(self) -> None:
        now = datetime(2026, 6, 16, 12, tzinfo=timezone.utc)
        created = now - timedelta(hours=24)
        user_id = "user-abc"

        with (
            patch.object(
                engagement_scheduler,
                "list_profile_ids_created_between",
                return_value=[user_id],
            ),
            patch.object(
                engagement_scheduler,
                "list_expo_push_tokens_for_user_delivery",
                return_value=["ExponentPushToken[test]"],
            ),
            patch.object(engagement_scheduler, "_already_sent", return_value=False),
            patch.object(
                engagement_scheduler,
                "get_profile_timezone",
                return_value="UTC",
            ),
            patch.object(
                user_activity,
                "build_engagement_context",
                return_value=EngagementContext(),
            ),
            patch.object(engagement_scheduler.expo_push, "send_push") as send_push,
            patch.object(engagement_scheduler, "_record_send") as record_send,
        ):
            sent = engagement_scheduler._fire_signup_milestone(
                kind="engagement-day-1",
                min_hours=20,
                max_hours=28,
                now=now,
            )

        self.assertEqual(sent, 1)
        send_push.assert_called_once()
        msg = send_push.call_args.kwargs
        self.assertEqual(msg["title"], "Day 1: let's go! 🙌")
        self.assertEqual(msg["data"]["kind"], engagement_scheduler.ENGAGEMENT_NOTIFICATION_KIND)
        self.assertEqual(msg["data"]["screen"], "import")
        record_send.assert_called_once()

    def test_fire_signup_milestone_defers_outside_local_daytime(self) -> None:
        now = datetime(2026, 6, 16, 3, tzinfo=timezone.utc)
        user_id = "user-abc"

        with (
            patch.object(
                engagement_scheduler,
                "list_profile_ids_created_between",
                return_value=[user_id],
            ),
            patch.object(
                engagement_scheduler,
                "get_profile_timezone",
                return_value="UTC",
            ),
            patch.object(engagement_scheduler, "_already_sent", return_value=False),
            patch.object(
                user_activity,
                "build_engagement_context",
                return_value=EngagementContext(),
            ),
            patch.object(engagement_scheduler.expo_push, "send_push") as send_push,
            patch.object(engagement_scheduler, "_record_send") as record_send,
        ):
            sent = engagement_scheduler._fire_signup_milestone(
                kind="engagement-day-1",
                min_hours=20,
                max_hours=52,
                now=now,
            )

        self.assertEqual(sent, 0)
        send_push.assert_not_called()
        record_send.assert_not_called()

    def test_fire_signup_milestone_skips_without_tokens(self) -> None:
        now = datetime(2026, 6, 16, 12, tzinfo=timezone.utc)
        user_id = "user-abc"

        with (
            patch.object(
                engagement_scheduler,
                "list_profile_ids_created_between",
                return_value=[user_id],
            ),
            patch.object(
                engagement_scheduler,
                "list_expo_push_tokens_for_user_delivery",
                return_value=[],
            ),
            patch.object(engagement_scheduler, "_already_sent", return_value=False),
            patch.object(
                engagement_scheduler,
                "get_profile_timezone",
                return_value="UTC",
            ),
            patch.object(
                user_activity,
                "build_engagement_context",
                return_value=EngagementContext(),
            ),
            patch.object(engagement_scheduler.expo_push, "send_push") as send_push,
            patch.object(engagement_scheduler, "_record_send") as record_send,
        ):
            sent = engagement_scheduler._fire_signup_milestone(
                kind="engagement-day-1",
                min_hours=20,
                max_hours=28,
                now=now,
            )

        self.assertEqual(sent, 0)
        send_push.assert_not_called()
        record_send.assert_called_once()

    def test_fire_idle_milestone_requires_prior_activity(self) -> None:
        now = datetime(2026, 6, 16, 12, tzinfo=timezone.utc)
        user_id = "user-idle"
        last_activity = now - timedelta(days=7, hours=2)

        with (
            patch.object(
                engagement_scheduler,
                "list_user_ids_with_push_tokens",
                return_value=[user_id],
            ),
            patch.object(engagement_scheduler, "_already_sent", return_value=False),
            patch.object(
                user_activity,
                "get_last_activity_at",
                return_value=last_activity,
            ),
            patch.object(
                user_activity,
                "build_engagement_context",
                return_value=EngagementContext(saved_count=0, completed_count=0),
            ),
            patch.object(engagement_scheduler.expo_push, "send_push") as send_push,
        ):
            sent = engagement_scheduler._fire_idle_milestone(
                kind="engagement-idle-7d",
                idle_days=7,
                window_hours=12,
                now=now,
            )

        self.assertEqual(sent, 0)
        send_push.assert_not_called()


if __name__ == "__main__":
    unittest.main()
