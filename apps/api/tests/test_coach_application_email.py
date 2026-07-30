from __future__ import annotations

import unittest
from unittest.mock import patch

from app.services import coach_application_email


class CoachApplicationEmailTests(unittest.TestCase):
    def test_v2_application_emails_support_with_reply_to(self) -> None:
        application = {
            "id": "app-1",
            "full_name": "Jane Coach",
            "email": "jane@example.com",
            "phone": "+15555550123",
            "handle": "janecoach",
            "other_handles": "@janecoach on TikTok",
            "combined_following": "25K–100K",
            "interest_level": "Ready to launch now",
            "monthly_estimate": "50–150",
            "plans_offered": "1:1 coaching and a group program for beginners.",
            "unique_value": "I help busy parents get strong without living in the gym.",
            "anything_else": "Happy to hop on a call this week.",
            "source": "applications_v2",
            "created_at": "2026-07-30T05:00:00+00:00",
        }

        with patch.object(coach_application_email, "send_email") as send:
            coach_application_email.send_coach_application_email(
                application=application
            )

        kwargs = send.call_args.kwargs
        self.assertEqual(kwargs["to"], "support@fitfo.app")
        self.assertEqual(kwargs["reply_to"], "jane@example.com")
        self.assertIn("Jane Coach", kwargs["subject"])
        self.assertIn("janecoach", kwargs["text"])
        self.assertIn("1:1 coaching", kwargs["text"])
        self.assertIn("jane@example.com", kwargs["html"])

    def test_legacy_application_includes_social_fields(self) -> None:
        application = {
            "id": "app-2",
            "full_name": "Alex Creator",
            "email": "alex@example.com",
            "instagram": "@alexcreator",
            "niche": "Strength training",
            "community_size": "10K–50K",
            "why_fitfo": "I want a home for my community with billing built in.",
            "community_plan": "Launch a paid group and 1:1 tier in month one.",
        }

        with patch.object(coach_application_email, "send_email") as send:
            coach_application_email.send_coach_application_email(
                application=application
            )

        kwargs = send.call_args.kwargs
        self.assertEqual(kwargs["to"], "support@fitfo.app")
        self.assertIn("@alexcreator", kwargs["text"])
        self.assertIn("Strength training", kwargs["text"])


if __name__ == "__main__":
    unittest.main()
