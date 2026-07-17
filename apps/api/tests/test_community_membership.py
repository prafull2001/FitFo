"""Free community must not auto-join on browse / feed / wins."""

from __future__ import annotations

import unittest
from unittest.mock import MagicMock, patch

from app.services import community


class CommunityNoAutoJoinTests(unittest.TestCase):
    @patch.object(community, "_bump_last_active")
    @patch.object(community, "get_member", return_value=None)
    @patch.object(community.supabase_db, "fetch_total_user_count", return_value=42)
    def test_get_me_does_not_create_membership(self, _count, get_member, bump):
        with patch.object(community, "ensure_member") as ensure:
            out = community.get_me("profile-1")
        ensure.assert_not_called()
        bump.assert_not_called()
        get_member.assert_called_once_with("profile-1")
        self.assertFalse(out["joined"])
        self.assertIsNone(out["member"])
        self.assertEqual(out["total_members"], 42)

    @patch.object(community, "_channel_by_key", return_value={"id": "ch-1", "key": "general"})
    @patch.object(community, "_reactions_for", return_value={})
    @patch.object(community, "ensure_member")
    def test_get_feed_does_not_create_membership(self, ensure, _react, _ch):
        table = MagicMock()
        table.select.return_value.eq.return_value.in_.return_value.order.return_value.limit.return_value.execute.return_value.data = (
            []
        )
        with patch.object(community, "_supa", return_value=MagicMock(table=MagicMock(return_value=table))):
            posts = community.get_feed("profile-1", "general")
        ensure.assert_not_called()
        self.assertEqual(posts, [])

    @patch.object(
        community,
        "_channel_by_key",
        return_value={"id": "ch-wins", "key": "wins", "post_min_role": "member"},
    )
    @patch.object(community, "get_member", return_value=None)
    @patch.object(community, "ensure_member")
    @patch.object(
        community.supabase_db,
        "get_profile_by_id",
        return_value={"full_name": "Ada", "username": "ada"},
    )
    def test_auto_win_post_does_not_join(self, _prof, ensure, _member, _ch):
        table = MagicMock()
        table.select.return_value.eq.return_value.limit.return_value.execute.return_value.data = (
            []
        )
        table.insert.return_value.execute.return_value.data = [
            {
                "id": "p1",
                "kind": "pr",
                "body": "PR",
                "media_urls": [],
                "workout_summary": {"title": "Push"},
                "pinned": False,
                "status": "open",
                "author_profile_id": "profile-1",
                "author_name": "Ada",
                "author_handle": "ada",
                "author_avatar_url": None,
                "author_role": "member",
                "comment_count": 0,
                "created_at": "2026-01-01T00:00:00Z",
            }
        ]
        with patch.object(community, "_supa", return_value=MagicMock(table=MagicMock(return_value=table))):
            with patch.object(community, "track"):
                community.create_post(
                    "profile-1",
                    channel_key="wins",
                    kind="pr",
                    body="PR",
                    workout_summary={"title": "Push", "pr": "Bench"},
                    seed_key="win:profile-1:w1",
                )
        ensure.assert_not_called()


if __name__ == "__main__":
    unittest.main()
