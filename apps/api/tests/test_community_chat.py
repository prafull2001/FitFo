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
        with patch.object(community_chat, "_can_post", return_value=True), patch.object(
            community_chat, "is_moderator", return_value=False
        ):
            out = community_chat.list_messages("p1")
        self.assertEqual([m["body"] for m in out["messages"]], ["first", "second"])
        self.assertTrue(out["messages"][0]["mine"])
        self.assertEqual(out["messages"][0]["author"]["name"], "Ada")
        self.assertFalse(out["messages"][1]["mine"])
        self.assertEqual(out["current_user_id"], "p1")
        self.assertTrue(out["can_post"])
        self.assertFalse(out["is_moderator"])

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

    @patch.object(community_chat, "is_moderator", return_value=False)
    @patch.object(community_chat, "_supa")
    def test_author_can_hide_own_message(self, supa, _mod):
        table = MagicMock()
        table.select.return_value.eq.return_value.limit.return_value.execute.return_value.data = [
            {
                "id": "m1",
                "author_profile_id": "p1",
                "status": "visible",
            }
        ]
        table.update.return_value.eq.return_value.execute.return_value.data = []
        supa.return_value.table.return_value = table
        out = community_chat.hide_message("p1", "m1")
        self.assertTrue(out["ok"])
        table.update.assert_called()

    @patch.object(community_chat, "is_moderator", return_value=False)
    @patch.object(community_chat, "_get_message")
    def test_non_author_cannot_hide(self, get_msg, _mod):
        get_msg.return_value = {
            "id": "m1",
            "author_profile_id": "other",
            "status": "visible",
        }
        with self.assertRaises(community_chat.ChatForbidden):
            community_chat.hide_message("p1", "m1")

    @patch.object(community_chat, "_supa")
    @patch.object(community_chat.community, "ensure_member")
    @patch.object(community_chat.community, "get_member")
    def test_moderator_can_mute(self, get_member, ensure, supa):
        def _member(pid: str):
            if pid == "mod-1":
                return {"role": "moderator", "status": "active"}
            return {"role": "member", "status": "active"}

        get_member.side_effect = _member
        table = MagicMock()
        table.update.return_value.eq.return_value.execute.return_value.data = []
        supa.return_value.table.return_value = table
        out = community_chat.set_member_chat_status(
            "mod-1", "target-1", status="muted"
        )
        self.assertEqual(out["status"], "muted")
        ensure.assert_not_called()


if __name__ == "__main__":
    unittest.main()
