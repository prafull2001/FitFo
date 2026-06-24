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


if __name__ == "__main__":
    unittest.main()
