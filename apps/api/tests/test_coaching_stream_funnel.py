"""Tests for first-stream coaching live funnel pushes."""

from __future__ import annotations

import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

from app.services import coaching_stream_funnel


class CoachingStreamFunnelTests(unittest.TestCase):
    def test_send_first_stream_offer_uses_coaching20_copy(self) -> None:
        user_id = "user-first-stream"

        with (
            patch.object(
                coaching_stream_funnel,
                "_user_has_pro_or_trial",
                return_value=False,
            ),
            patch.object(coaching_stream_funnel, "_already_sent", return_value=False),
            patch.object(
                coaching_stream_funnel,
                "get_profile_timezone",
                return_value="UTC",
            ),
            patch.object(
                coaching_stream_funnel,
                "list_expo_push_tokens_for_user_delivery",
                return_value=["ExponentPushToken[abc]"],
            ),
            patch.object(coaching_stream_funnel.expo_push, "send_push") as send_push,
            patch.object(coaching_stream_funnel, "_record_send") as record_send,
        ):
            sent = coaching_stream_funnel.send_first_stream_offer(user_id)

        self.assertTrue(sent)
        send_push.assert_called_once()
        kwargs = send_push.call_args.kwargs
        self.assertIn("COACHING20", kwargs["body"])
        self.assertEqual(
            kwargs["data"]["kind"],
            coaching_stream_funnel.COACHING_FIRST_STREAM_KIND,
        )
        self.assertEqual(kwargs["data"]["promoCode"], "COACHING20")
        record_send.assert_called_once()

    def test_followup_targets_opens_about_two_days_ago_without_pro(self) -> None:
        now = datetime(2026, 7, 17, 12, tzinfo=timezone.utc)
        user_id = "user-followup"

        with (
            patch.object(
                coaching_stream_funnel.notification_events,
                "list_user_ids_opened_between",
                return_value=[user_id],
            ) as list_opens,
            patch.object(
                coaching_stream_funnel,
                "_user_has_pro_or_trial",
                return_value=False,
            ),
            patch.object(coaching_stream_funnel, "_already_sent", return_value=False),
            patch.object(
                coaching_stream_funnel,
                "get_profile_timezone",
                return_value="UTC",
            ),
            patch.object(
                coaching_stream_funnel,
                "list_expo_push_tokens_for_user_delivery",
                return_value=["ExponentPushToken[abc]"],
            ),
            patch.object(coaching_stream_funnel.expo_push, "send_push") as send_push,
            patch.object(coaching_stream_funnel, "_record_send"),
        ):
            sent = coaching_stream_funnel.fire_coaching_stream_followups(now=now)

        self.assertEqual(sent, 1)
        list_opens.assert_called_once()
        call_kwargs = list_opens.call_args.kwargs
        self.assertEqual(
            call_kwargs["kind"],
            coaching_stream_funnel.COACHING_FIRST_STREAM_KIND,
        )
        expected_after = now - timedelta(hours=coaching_stream_funnel.FOLLOWUP_MAX_HOURS)
        expected_before = now - timedelta(hours=coaching_stream_funnel.FOLLOWUP_MIN_HOURS)
        self.assertEqual(call_kwargs["opened_after"], expected_after)
        self.assertEqual(call_kwargs["opened_before"], expected_before)
        self.assertIn("COACHING1W", send_push.call_args.kwargs["body"])
        self.assertEqual(
            send_push.call_args.kwargs["data"]["kind"],
            coaching_stream_funnel.COACHING_ONE_WEEK_KIND,
        )

    def test_followup_skips_users_with_pro(self) -> None:
        now = datetime(2026, 7, 17, 12, tzinfo=timezone.utc)

        with (
            patch.object(
                coaching_stream_funnel.notification_events,
                "list_user_ids_opened_between",
                return_value=["user-paid"],
            ),
            patch.object(
                coaching_stream_funnel,
                "_user_has_pro_or_trial",
                return_value=True,
            ),
            patch.object(coaching_stream_funnel.expo_push, "send_push") as send_push,
        ):
            sent = coaching_stream_funnel.fire_coaching_stream_followups(now=now)

        self.assertEqual(sent, 0)
        send_push.assert_not_called()


if __name__ == "__main__":
    unittest.main()
