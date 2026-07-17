"""Announcement / community chat push fan-out."""

from __future__ import annotations

import unittest
from unittest.mock import patch

from tests.coaching_fakes import FakeSupabase


class AnnouncementPushTests(unittest.TestCase):
    def test_announcement_fans_out_to_full_community(self):
        from app.services import coaching_chat_notifications as svc

        db = FakeSupabase(
            {
                "coaching_coaches": [
                    {
                        "id": "coach-jacob",
                        "name": "Jacob",
                        "brand_name": "Jacob",
                        "profile_id": "prof-jacob",
                    }
                ],
                "coaching_clients": [
                    {
                        "id": "c1",
                        "coach_id": "coach-jacob",
                        "profile_id": "prof-a",
                        "status": "active",
                    },
                    {
                        "id": "c2",
                        "coach_id": "coach-nuno",
                        "profile_id": "prof-b",
                        "status": "active",
                    },
                    {
                        "id": "c3",
                        "coach_id": "coach-nuno",
                        "profile_id": "prof-paused",
                        "status": "paused",
                    },
                    {
                        "id": "c4",
                        "coach_id": "coach-jacob",
                        "profile_id": "prof-gone",
                        "status": "cancelled",
                    },
                ],
            }
        )

        sent: list[dict] = []

        def fake_send_push(**kwargs):
            sent.append(kwargs)
            return None

        with patch(
            "app.services.coaching_chat_notifications.get_coaching_supabase",
            return_value=db,
        ), patch(
            "app.services.coaching_public.community_member_coach_ids",
            return_value=["coach-jacob", "coach-nuno"],
        ), patch(
            "app.services.supabase_db.list_primary_expo_push_tokens_for_users",
            return_value={
                "prof-a": "ExponentPushToken[aaa]",
                "prof-b": "ExponentPushToken[bbb]",
                "prof-paused": "ExponentPushToken[ccc]",
            },
        ), patch(
            "app.services.expo_push.send_push",
            side_effect=fake_send_push,
        ):
            svc.notify_new_chat_message(
                coach_id="coach-jacob",
                chat_kind="announcement",
                author_name="Jacob",
                content="Community call tonight at 7pm PST",
                message_id="msg-1",
                sender_is_coach=True,
            )

        self.assertEqual(len(sent), 1)
        tokens = set(sent[0]["expo_push_tokens"])
        self.assertEqual(
            tokens,
            {
                "ExponentPushToken[aaa]",
                "ExponentPushToken[bbb]",
                "ExponentPushToken[ccc]",
            },
        )
        self.assertEqual(sent[0]["title"], "Jacob · Announcements")
        self.assertIn("Community call", sent[0]["body"])
        self.assertEqual(sent[0]["data"]["chatKind"], "announcement")
        self.assertEqual(sent[0]["data"]["messageId"], "msg-1")

    def test_community_member_profile_ids_dedupes_and_skips_gone(self):
        from app.services import coaching_chat_notifications as svc

        db = FakeSupabase(
            {
                "coaching_clients": [
                    {
                        "id": "c1",
                        "coach_id": "coach-1",
                        "profile_id": "prof-a",
                        "status": "active",
                    },
                    {
                        "id": "c2",
                        "coach_id": "coach-2",
                        "profile_id": "prof-a",
                        "status": "active",
                    },
                    {
                        "id": "c3",
                        "coach_id": "coach-2",
                        "profile_id": "prof-b",
                        "status": "archived",
                    },
                ],
            }
        )

        with patch(
            "app.services.coaching_chat_notifications.get_coaching_supabase",
            return_value=db,
        ), patch(
            "app.services.coaching_public.community_member_coach_ids",
            return_value=["coach-1", "coach-2"],
        ):
            ids = svc._community_member_profile_ids("coach-1")

        self.assertEqual(ids, ["prof-a"])

    def test_general_does_not_fan_out_to_community(self):
        from app.services import coaching_chat_notifications as svc

        db = FakeSupabase(
            {
                "coaching_coaches": [
                    {
                        "id": "coach-1",
                        "name": "Coach",
                        "brand_name": "Coach",
                        "profile_id": "prof-coach",
                    }
                ],
                "coaching_clients": [
                    {
                        "id": "c1",
                        "coach_id": "coach-1",
                        "profile_id": "prof-a",
                        "status": "active",
                    }
                ],
            }
        )
        sent: list[dict] = []

        with patch(
            "app.services.coaching_chat_notifications.get_coaching_supabase",
            return_value=db,
        ), patch(
            "app.services.coaching_public.community_member_coach_ids",
            return_value=["coach-1"],
        ), patch.object(
            svc,
            "_push_to_profile",
            side_effect=lambda *a, **k: sent.append(k or {}),
        ), patch.object(
            svc,
            "_push_announcement_to_community",
            side_effect=AssertionError("should not fan out general"),
        ):
            svc.notify_new_chat_message(
                coach_id="coach-1",
                chat_kind="general",
                author_name="Coach",
                content="hey everyone",
                sender_is_coach=True,
            )

        self.assertEqual(sent, [])


if __name__ == "__main__":
    unittest.main()
