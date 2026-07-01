from __future__ import annotations

import unittest
from unittest.mock import patch

from app.services import whop_chat


class WhopChatTests(unittest.TestCase):
    def test_create_chat_channel_enables_member_posting_and_attachments(self):
        with patch.object(whop_chat, "company_id", return_value="biz_1"), patch.object(
            whop_chat, "chat_app_id", return_value="app_1"
        ), patch.object(
            whop_chat,
            "_request",
            side_effect=[{"id": "exp_1"}, {"id": "chat_feed_1"}, {}],
        ) as request:
            room = whop_chat.create_chat_channel(name="Coach Chat")

        self.assertEqual(room, {"experience_id": "exp_1", "channel_id": "chat_feed_1"})
        self.assertEqual(
            request.call_args_list[-1].args,
            ("PATCH", "/chat_channels/chat_feed_1"),
        )
        self.assertEqual(
            request.call_args_list[-1].kwargs["json"],
            {
                "who_can_post": "everyone",
                "who_can_react": "everyone",
                "ban_media": False,
                "ban_urls": False,
            },
        )

    def test_create_dm_channel_includes_both_participants(self):
        with patch.object(whop_chat, "company_id", return_value="biz_1"), patch.object(
            whop_chat, "_request", return_value={"id": "dms_feed_1"}
        ) as request:
            channel_id = whop_chat.create_dm_channel(
                user_ids=["user_coach", "user_client", "user_coach"],
                name="Coach Chat",
            )

        self.assertEqual(channel_id, "dms_feed_1")
        request.assert_called_once_with(
            "POST",
            "/dm_channels",
            json={
                "with_user_ids": ["user_coach", "user_client"],
                "company_id": "biz_1",
                "custom_name": "Coach Chat",
            },
        )

    def test_list_messages_uses_a_member_token_and_oldest_first_page(self):
        with patch.object(whop_chat, "create_access_token", return_value="member-token"), patch.object(
            whop_chat,
            "_request",
            return_value={"data": [{"id": "msg_1"}]},
        ) as request:
            messages = whop_chat.list_messages_as_user(
                user_id="user_member", channel_id="dms_feed_1"
            )

        self.assertEqual(messages, [{"id": "msg_1"}])
        request.assert_called_once_with(
            "GET",
            "/messages",
            params={"channel_id": "dms_feed_1", "direction": "asc", "first": 100},
            access_token="member-token",
        )

    def test_sync_user_display_name_patches_company_scoped_name(self):
        with patch.object(whop_chat, "company_id", return_value="biz_1"), patch.object(
            whop_chat, "_request", return_value={}
        ) as request:
            whop_chat.sync_user_display_name(user_id="user_1", name="TNF")
        request.assert_called_once_with(
            "PATCH",
            "/users/user_1",
            json={"name": "TNF"},
            params={"company_id": "biz_1"},
        )

    def test_enrollment_email_maps_internal_placeholder_to_none(self):
        client_id = "92618534-9ab0-44ff-8dd5-39bf8bd342a5"
        out = whop_chat._enrollment_email(f"{client_id}@app.fitfo", client_id)
        self.assertIsNone(out)

    def test_enrollment_email_maps_missing_email_to_none(self):
        out = whop_chat._enrollment_email(None, "client-1")
        self.assertIsNone(out)

    def test_enrollment_email_omits_fitfo_app_coach_inbox(self):
        out = whop_chat._enrollment_email("coach@fitfo.app", "coach-1")
        self.assertIsNone(out)

    def test_enrollment_email_uses_real_inbox_without_plus_alias(self):
        out = whop_chat._enrollment_email("member@example.com", "client-1")
        self.assertEqual(out, "member@example.com")

    def test_ensure_whop_user_with_placeholder_email(self):
        client_id = "92618534-9ab0-44ff-8dd5-39bf8bd342a5"
        with patch.object(whop_chat, "company_id", return_value="biz_1"), patch.object(
            whop_chat, "_request", return_value={"owner_user": {"id": "user_phone"}}
        ) as request, patch.object(whop_chat, "sync_user_display_name"):
            user_id = whop_chat.ensure_whop_user(
                email=f"{client_id}@app.fitfo",
                name="Rohan",
                fitfo_id=client_id,
            )
        self.assertEqual(user_id, "user_phone")
        payload = request.call_args.kwargs["json"]
        self.assertNotIn("email", payload)

    def test_ensure_whop_user_uses_unique_company_title(self):
        with patch.object(whop_chat, "company_id", return_value="biz_1"), patch.object(
            whop_chat, "_request", return_value={"owner_user": {"id": "user_1"}}
        ) as request, patch.object(whop_chat, "sync_user_display_name") as sync_name:
            user_id = whop_chat.ensure_whop_user(
                email="coach@fitfo.app",
                name="Rohan",
                fitfo_id="coach-1",
            )
        self.assertEqual(user_id, "user_1")
        payload = request.call_args.kwargs["json"]
        self.assertEqual(payload["title"], "Rohan · coach1")
        self.assertEqual(payload["metadata"]["fitfo_id"], "coach-1")
        self.assertNotIn("email", payload)
        sync_name.assert_called_once_with(user_id="user_1", name="Rohan")

    def test_company_title_respects_whop_max_length(self):
        long_id = "92618534-9ab0-44ff-8dd5-39bf8bd342a5"
        title = whop_chat._company_title(display_name="Rohan", fitfo_id=long_id)
        self.assertLessEqual(len(title), 40)
        self.assertIn(whop_chat._fitfo_id_slug(long_id), title)

    def test_ensure_whop_user_recovers_duplicate_company_by_fitfo_id(self):
        duplicate = whop_chat.WhopChatError(
            'whop_error_400: {"error":{"message":"You have already created a company with the same name."}}',
            status_code=400,
        )
        with patch.object(whop_chat, "company_id", return_value="biz_1"), patch.object(
            whop_chat,
            "_request",
            side_effect=[
                duplicate,
                {
                    "data": [
                        {
                            "metadata": {"fitfo_id": "client-1"},
                            "owner_user": {"id": "user_existing"},
                        }
                    ],
                    "page_info": {"has_next_page": False},
                },
            ],
        ), patch.object(whop_chat, "sync_user_display_name") as sync_name:
            user_id = whop_chat.ensure_whop_user(
                email="member@fitfo.app",
                name="Rohan",
                fitfo_id="client-1",
            )
        self.assertEqual(user_id, "user_existing")
        sync_name.assert_called_once_with(user_id="user_existing", name="Rohan")


if __name__ == "__main__":
    unittest.main()
