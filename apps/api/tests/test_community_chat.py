"""Global free-community chat service."""

from __future__ import annotations

import unittest
from unittest.mock import MagicMock, patch

from app.services import community_chat


class CommunityChatTests(unittest.TestCase):
    @patch.object(community_chat, "_supa")
    def test_list_messages_oldest_first(self, supa):
        table = MagicMock()
        table.select.return_value.eq.return_value.order.return_value.limit.return_value.execute.return_value.data = [
            {
                "id": "m2",
                "author_profile_id": "p2",
                "author_name": "Bob",
                "author_handle": "bob",
                "author_avatar_url": None,
                "author_role": "member",
                "body": "second",
                "created_at": "2026-07-18T12:01:00Z",
            },
            {
                "id": "m1",
                "author_profile_id": "p1",
                "author_name": "Ada",
                "author_handle": "ada",
                "author_avatar_url": None,
                "author_role": "member",
                "body": "first",
                "created_at": "2026-07-18T12:00:00Z",
            },
        ]
        supa.return_value.table.return_value = table
        with patch.object(community_chat, "_can_post", return_value=True):
            out = community_chat.list_messages("p1")
        self.assertEqual([m["body"] for m in out["messages"]], ["first", "second"])
        self.assertTrue(out["messages"][0]["mine"])
        self.assertEqual(out["messages"][0]["author"]["name"], "Ada")
        self.assertFalse(out["messages"][1]["mine"])
        self.assertEqual(out["current_user_id"], "p1")
        self.assertTrue(out["can_post"])

    @patch.object(community_chat.community, "track")
    @patch.object(community_chat.community, "_bump_last_active")
    @patch.object(community_chat.community, "ensure_member")
    @patch.object(community_chat.community, "get_member", return_value=None)
    @patch.object(
        community_chat.supabase_db,
        "get_profile_by_id",
        return_value={"full_name": "Ada", "username": "ada", "avatar_url": None},
    )
    @patch.object(community_chat, "_rate_limited", return_value=False)
    @patch.object(community_chat, "_supa")
    def test_send_joins_and_returns_message(
        self, supa, _rate, _prof, _get, ensure, _bump, _track
    ):
        ensure.return_value = {"role": "member", "status": "active"}
        table = MagicMock()
        table.insert.return_value.execute.return_value.data = [
            {
                "id": "m1",
                "author_profile_id": "p1",
                "author_name": "Ada",
                "author_handle": "ada",
                "author_avatar_url": None,
                "author_role": "member",
                "body": "Fire",
                "created_at": "2026-07-18T12:00:00Z",
            }
        ]
        supa.return_value.table.return_value = table
        out = community_chat.send_message("p1", "  Fire  ")
        ensure.assert_called_once_with("p1")
        self.assertEqual(out["message"]["body"], "Fire")
        self.assertTrue(out["message"]["mine"])

    @patch.object(
        community_chat.community,
        "get_member",
        return_value={"role": "member", "status": "muted"},
    )
    def test_muted_cannot_post(self, _member):
        with self.assertRaises(community_chat.ChatForbidden):
            community_chat.send_message("p1", "hello")

    def test_empty_body_rejected(self):
        with self.assertRaises(community_chat.ChatValidation):
            community_chat.send_message("p1", "   ")


if __name__ == "__main__":
    unittest.main()
