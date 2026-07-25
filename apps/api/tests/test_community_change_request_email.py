from __future__ import annotations

import unittest
from unittest.mock import patch

from app.services import community_change_request_email


class CommunityChangeRequestEmailTests(unittest.TestCase):
    def test_email_contains_member_message_program_and_photos(self) -> None:
        request = {
            "id": "request-1",
            "user_id": "profile-1",
            "created_at": "2026-07-25T12:00:00+00:00",
            "message": "Replace bench press and add more back work.",
            "photo_urls": ["https://cdn.example.com/form.jpg"],
            "program_snapshot": {
                "split_name": "Upper / Lower / Full Body",
                "template_id": "template-1",
                "split_code": "UL_FB",
                "completed_sessions": 4,
                "deload_active": False,
                "days": [
                    {
                        "scheduled_weekday": "monday",
                        "day_name": "Upper",
                        "exercises": [
                            {
                                "name": "Barbell Bench Press",
                                "sets": 2,
                                "rep_range": "4-6",
                                "prescribed_weight": 135,
                                "disabled": False,
                            }
                        ],
                    }
                ],
            },
        }
        profile = {
            "full_name": "FitFo Member",
            "username": "fitfomember",
            "email": "member@example.com",
            "phone": "+15555550123",
        }

        with patch.object(
            community_change_request_email, "send_email"
        ) as send:
            community_change_request_email.send_community_change_request_email(
                request_row=request,
                profile=profile,
            )

        kwargs = send.call_args.kwargs
        self.assertEqual(kwargs["to"], "support@fitfo.app")
        self.assertEqual(kwargs["reply_to"], "member@example.com")
        self.assertIn("Replace bench press", kwargs["text"])
        self.assertIn("Barbell Bench Press", kwargs["text"])
        self.assertIn("https://cdn.example.com/form.jpg", kwargs["text"])
        self.assertIn("member@example.com", kwargs["html"])


if __name__ == "__main__":
    unittest.main()
