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


if __name__ == "__main__":
    unittest.main()
