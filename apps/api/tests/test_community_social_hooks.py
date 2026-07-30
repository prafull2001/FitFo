"""Unit tests for the community social-notification hooks and feed floor.

Covers:
  * toggle_reaction / create_comment / toggle_comment_reaction returning the
    fields the router needs to decide who (if anyone) gets pushed, including
    the reply-to-a-reply subtlety in create_comment.
  * get_feed's "validation floor" — a known member's zero-reaction post gets
    lifted near the top once it's had a little time to be seen.
  * The router's background-task dispatch: notifications + PostHog growth
    events fire (or don't) based on what the service returned.
"""

from __future__ import annotations

import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient

from app.main import app
from app.routers import community as community_router
from app.routers.deps import require_profile_id
from app.services import community

NOW = datetime(2026, 7, 29, 12, 0, 0, tzinfo=timezone.utc)


def _iso(minutes_ago: float) -> str:
    return (NOW - timedelta(minutes=minutes_ago)).isoformat()


def _row(
    post_id: str,
    *,
    author_id,
    created_at: str,
    pinned: bool = False,
    author_role: str = "member",
):
    return {
        "id": post_id,
        "kind": "text",
        "body": "hey",
        "media_urls": [],
        "workout_summary": None,
        "place_label": None,
        "place_lat": None,
        "place_lng": None,
        "pinned": pinned,
        "status": "open",
        "author_profile_id": author_id,
        "author_name": "Someone",
        "author_handle": "someone",
        "author_avatar_url": None,
        "author_role": author_role,
        "comment_count": 0,
        "created_at": created_at,
    }


def _reactions_stub(totals):
    """Fake `_reactions_for`: {post_id: total_reaction_count} -> the real shape."""

    def _fn(_profile_id, post_ids):
        out = {}
        for pid in post_ids:
            total = totals.get(pid, 0)
            counts = {k: 0 for k in community._REACTION_KINDS}
            if total:
                counts[community._DEFAULT_REACTION] = total
            out[pid] = {"counts": counts, "mine": []}
        return out

    return _fn


# --- toggle_reaction ---------------------------------------------------------


class ToggleReactionNotifyTests(unittest.TestCase):
    def _table(self, *, existing_reaction: bool):
        table = MagicMock()
        table.select.return_value.eq.return_value.eq.return_value.eq.return_value.limit.return_value.execute.return_value.data = (
            [{"id": "reaction-1"}] if existing_reaction else []
        )
        return table

    @patch.object(community, "track")
    @patch.object(
        community,
        "_reactions_for",
        return_value={"post-1": {"counts": {}, "mine": ["fire"]}},
    )
    @patch.object(
        community,
        "_get_post_or_raise",
        return_value={"id": "post-1", "author_profile_id": "author-1"},
    )
    def test_notify_true_on_add_by_someone_else(self, _post, _reactions, _track):
        table = self._table(existing_reaction=False)
        with patch.object(
            community, "_supa", return_value=MagicMock(table=MagicMock(return_value=table))
        ):
            result = community.toggle_reaction("actor-1", "post-1", "fire")
        self.assertTrue(result["reacted"])
        self.assertTrue(result["notify"])
        self.assertEqual(result["post_author_id"], "author-1")

    @patch.object(community, "track")
    @patch.object(
        community,
        "_reactions_for",
        return_value={"post-1": {"counts": {}, "mine": []}},
    )
    @patch.object(
        community,
        "_get_post_or_raise",
        return_value={"id": "post-1", "author_profile_id": "author-1"},
    )
    def test_notify_false_on_unreact(self, _post, _reactions, _track):
        table = self._table(existing_reaction=True)
        with patch.object(
            community, "_supa", return_value=MagicMock(table=MagicMock(return_value=table))
        ):
            result = community.toggle_reaction("actor-1", "post-1", "fire")
        self.assertFalse(result["reacted"])
        self.assertFalse(result["notify"])
        # post_author_id is always carried, even on un-react.
        self.assertEqual(result["post_author_id"], "author-1")

    @patch.object(community, "track")
    @patch.object(
        community,
        "_reactions_for",
        return_value={"post-1": {"counts": {}, "mine": ["fire"]}},
    )
    @patch.object(
        community,
        "_get_post_or_raise",
        return_value={"id": "post-1", "author_profile_id": "actor-1"},
    )
    def test_notify_false_on_self_react(self, _post, _reactions, _track):
        table = self._table(existing_reaction=False)
        with patch.object(
            community, "_supa", return_value=MagicMock(table=MagicMock(return_value=table))
        ):
            result = community.toggle_reaction("actor-1", "post-1", "fire")
        self.assertTrue(result["reacted"])
        self.assertFalse(result["notify"])
        self.assertEqual(result["post_author_id"], "actor-1")


# --- create_comment -----------------------------------------------------------


class CreateCommentNotifyFieldsTests(unittest.TestCase):
    def _patches(self, *, post_author="post-author"):
        return [
            patch.object(
                community,
                "_get_post_or_raise",
                return_value={
                    "id": "post-1",
                    "comment_count": 0,
                    "status": "open",
                    "author_profile_id": post_author,
                },
            ),
            patch.object(community, "_assert_can_comment", return_value={"role": "member"}),
            patch.object(community, "_comment_rate_limited", return_value=False),
            patch.object(
                community.supabase_db,
                "get_profile_by_id",
                return_value={"full_name": "Actor", "username": "actor"},
            ),
            patch.object(community, "_bump_reply_count"),
            patch.object(community, "_sync_comment_count", return_value=1),
            patch.object(community, "track"),
        ]

    def _run(self, patches, fn):
        for p in patches:
            p.start()
        try:
            return fn()
        finally:
            for p in patches:
                p.stop()

    def test_top_level_comment_has_no_parent_author(self):
        table = MagicMock()
        table.insert.return_value.execute.return_value.data = [
            {
                "id": "c1",
                "post_id": "post-1",
                "parent_comment_id": None,
                "author_profile_id": "actor-1",
                "body": "hi",
            }
        ]
        patches = self._patches() + [
            patch.object(
                community, "_supa", return_value=MagicMock(table=MagicMock(return_value=table))
            )
        ]
        result = self._run(
            patches,
            lambda: community.create_comment("actor-1", "post-1", body="hi"),
        )
        self.assertEqual(result["post_author_id"], "post-author")
        self.assertIsNone(result["parent_author_id"])
        self.assertEqual(result["comment_id"], "c1")

    def test_reply_to_top_level_comment_targets_its_author(self):
        table = MagicMock()
        table.insert.return_value.execute.return_value.data = [
            {
                "id": "c2",
                "post_id": "post-1",
                "parent_comment_id": "top-1",
                "author_profile_id": "actor-1",
                "body": "reply",
            }
        ]
        patches = self._patches() + [
            patch.object(
                community,
                "_get_comment_or_raise",
                return_value={
                    "id": "top-1",
                    "post_id": "post-1",
                    "parent_comment_id": None,
                    "author_profile_id": "top-author",
                },
            ),
            patch.object(
                community, "_supa", return_value=MagicMock(table=MagicMock(return_value=table))
            ),
        ]
        result = self._run(
            patches,
            lambda: community.create_comment(
                "actor-1", "post-1", body="reply", parent_comment_id="top-1"
            ),
        )
        self.assertEqual(result["parent_author_id"], "top-author")

    def test_reply_to_a_reply_targets_the_immediate_parent_not_the_grandparent(self):
        """The subtle case: a reply-to-a-reply is re-parented onto the
        top-level comment for storage/threading, but the notification must
        still target the reply's own author (who the user actually tapped
        "reply" on), not the top-level comment's author.
        """
        table = MagicMock()
        table.insert.return_value.execute.return_value.data = [
            {
                "id": "c3",
                "post_id": "post-1",
                "parent_comment_id": "top-1",
                "author_profile_id": "actor-1",
                "body": "reply to reply",
            }
        ]
        patches = self._patches() + [
            # `parent_comment_id` points at a REPLY (it has its own
            # parent_comment_id set), authored by someone other than the
            # top-level comment's author.
            patch.object(
                community,
                "_get_comment_or_raise",
                return_value={
                    "id": "reply-1",
                    "post_id": "post-1",
                    "parent_comment_id": "top-1",
                    "author_profile_id": "reply-author",
                },
            ),
            patch.object(
                community, "_supa", return_value=MagicMock(table=MagicMock(return_value=table))
            ),
        ]
        result = self._run(
            patches,
            lambda: community.create_comment(
                "actor-1", "post-1", body="reply to reply", parent_comment_id="reply-1"
            ),
        )
        # Notification targets the immediate parent (the reply's own author)...
        self.assertEqual(result["parent_author_id"], "reply-author")
        # ...even though storage re-parented the new row onto the top-level
        # comment, not the reply.
        stored_row = table.insert.call_args[0][0]
        self.assertEqual(stored_row["parent_comment_id"], "top-1")


# --- toggle_comment_reaction ---------------------------------------------------


class ToggleCommentReactionNotifyTests(unittest.TestCase):
    def _table(self, *, existing_reaction: bool):
        table = MagicMock()
        table.select.return_value.eq.return_value.eq.return_value.eq.return_value.limit.return_value.execute.return_value.data = (
            [{"id": "cr-1"}] if existing_reaction else []
        )
        return table

    @patch.object(community, "track")
    @patch.object(
        community,
        "_comment_reactions_for",
        return_value={"c1": {"counts": {}, "mine": ["like"]}},
    )
    @patch.object(
        community,
        "_get_comment_or_raise",
        return_value={
            "id": "c1",
            "status": "visible",
            "author_profile_id": "comment-author",
            "post_id": "post-1",
        },
    )
    def test_notify_true_on_add(self, _comment, _reactions, _track):
        table = self._table(existing_reaction=False)
        with patch.object(
            community, "_supa", return_value=MagicMock(table=MagicMock(return_value=table))
        ):
            result = community.toggle_comment_reaction("actor-1", "c1", "like")
        self.assertTrue(result["notify"])
        self.assertEqual(result["comment_author_id"], "comment-author")
        self.assertEqual(result["post_id"], "post-1")

    @patch.object(community, "track")
    @patch.object(
        community,
        "_comment_reactions_for",
        return_value={"c1": {"counts": {}, "mine": []}},
    )
    @patch.object(
        community,
        "_get_comment_or_raise",
        return_value={
            "id": "c1",
            "status": "visible",
            "author_profile_id": "comment-author",
            "post_id": "post-1",
        },
    )
    def test_notify_false_on_unreact(self, _comment, _reactions, _track):
        table = self._table(existing_reaction=True)
        with patch.object(
            community, "_supa", return_value=MagicMock(table=MagicMock(return_value=table))
        ):
            result = community.toggle_comment_reaction("actor-1", "c1", "like")
        self.assertFalse(result["notify"])

    @patch.object(community, "track")
    @patch.object(
        community,
        "_comment_reactions_for",
        return_value={"c1": {"counts": {}, "mine": ["like"]}},
    )
    @patch.object(
        community,
        "_get_comment_or_raise",
        return_value={
            "id": "c1",
            "status": "visible",
            "author_profile_id": "actor-1",
            "post_id": "post-1",
        },
    )
    def test_notify_false_on_self_react(self, _comment, _reactions, _track):
        table = self._table(existing_reaction=False)
        with patch.object(
            community, "_supa", return_value=MagicMock(table=MagicMock(return_value=table))
        ):
            result = community.toggle_comment_reaction("actor-1", "c1", "like")
        self.assertFalse(result["notify"])


# --- get_feed validation floor --------------------------------------------------


class KnownPeopleTests(unittest.TestCase):
    def test_unions_followers_and_added_friends(self):
        with patch.object(
            community.supabase_db, "list_friend_follower_ids", return_value=["f1", "f2"]
        ), patch.object(
            community.supabase_db,
            "list_user_friends",
            return_value=[{"user_id": "f2"}, {"user_id": "f3"}],
        ):
            known = community._known_people("viewer-1")
        self.assertEqual(known, {"f1", "f2", "f3"})

    def test_lookup_failure_falls_back_to_empty_set(self):
        with patch.object(
            community.supabase_db,
            "list_friend_follower_ids",
            side_effect=RuntimeError("db down"),
        ):
            known = community._known_people("viewer-1")
        self.assertEqual(known, set())


class ValidationFloorTests(unittest.TestCase):
    def _run(self, rows, *, viewer="viewer-1", known=None, reaction_totals=None):
        known = set() if known is None else known
        reaction_totals = reaction_totals or {}
        table = MagicMock()
        table.select.return_value.eq.return_value.in_.return_value.order.return_value.limit.return_value.execute.return_value.data = (
            rows
        )
        with patch.object(community, "_now", return_value=NOW), patch.object(
            community, "_channel_by_key", return_value={"id": "ch-1", "key": "general"}
        ), patch.object(community, "_attach_missing_lifts"), patch.object(
            community, "_known_people", return_value=known
        ), patch.object(
            community, "_reactions_for", side_effect=_reactions_stub(reaction_totals)
        ), patch.object(
            community, "_supa", return_value=MagicMock(table=MagicMock(return_value=table))
        ):
            return community.get_feed(viewer, "general")

    def test_zero_reaction_friend_post_outranks_newer_reacted_friend_post(self):
        rows = [
            _row("new-with-reactions", author_id="friend-1", created_at=_iso(10)),
            _row("old-zero", author_id="friend-1", created_at=_iso(45)),
        ]
        posts = self._run(
            rows,
            known={"friend-1"},
            reaction_totals={"new-with-reactions": 3, "old-zero": 0},
        )
        self.assertEqual(
            [p["id"] for p in posts], ["old-zero", "new-with-reactions"]
        )
        by_id = {p["id"]: p for p in posts}
        self.assertTrue(by_id["old-zero"]["needs_validation"])
        self.assertFalse(by_id["new-with-reactions"]["needs_validation"])

    def test_non_friend_zero_reaction_post_is_not_floored(self):
        rows = [_row("stranger-post", author_id="stranger-1", created_at=_iso(45))]
        posts = self._run(
            rows, known={"friend-1"}, reaction_totals={"stranger-post": 0}
        )
        self.assertFalse(posts[0]["needs_validation"])

    def test_own_zero_reaction_post_is_not_floored(self):
        rows = [_row("my-post", author_id="viewer-1", created_at=_iso(45))]
        posts = self._run(
            rows, viewer="viewer-1", known={"viewer-1"}, reaction_totals={"my-post": 0}
        )
        self.assertFalse(posts[0]["needs_validation"])

    def test_ten_minute_old_post_is_not_floored(self):
        rows = [_row("too-new", author_id="friend-1", created_at=_iso(10))]
        posts = self._run(rows, known={"friend-1"}, reaction_totals={"too-new": 0})
        self.assertFalse(posts[0]["needs_validation"])

    def test_thirty_hour_old_post_is_not_floored(self):
        rows = [_row("stale", author_id="friend-1", created_at=_iso(30 * 60))]
        posts = self._run(rows, known={"friend-1"}, reaction_totals={"stale": 0})
        self.assertFalse(posts[0]["needs_validation"])

    def test_pinned_still_beats_a_floored_post(self):
        rows = [
            _row("floored", author_id="friend-1", created_at=_iso(45)),
            _row(
                "pinned-old",
                author_id="friend-1",
                created_at=_iso(24 * 60),
                pinned=True,
            ),
        ]
        posts = self._run(
            rows,
            known={"friend-1"},
            reaction_totals={"floored": 0, "pinned-old": 0},
        )
        self.assertEqual(posts[0]["id"], "pinned-old")

    def test_friends_lookup_failure_does_not_break_the_feed(self):
        rows = [_row("p1", author_id="friend-1", created_at=_iso(45))]
        table = MagicMock()
        table.select.return_value.eq.return_value.in_.return_value.order.return_value.limit.return_value.execute.return_value.data = (
            rows
        )
        with patch.object(community, "_now", return_value=NOW), patch.object(
            community, "_channel_by_key", return_value={"id": "ch-1", "key": "general"}
        ), patch.object(community, "_attach_missing_lifts"), patch.object(
            community.supabase_db,
            "list_friend_follower_ids",
            side_effect=RuntimeError("boom"),
        ), patch.object(
            community, "_reactions_for", side_effect=_reactions_stub({"p1": 0})
        ), patch.object(
            community, "_supa", return_value=MagicMock(table=MagicMock(return_value=table))
        ):
            posts = community.get_feed("viewer-1", "general")
        self.assertEqual(len(posts), 1)
        self.assertFalse(posts[0]["needs_validation"])


# --- router wiring --------------------------------------------------------------


class ReactRouterTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)
        app.dependency_overrides[require_profile_id] = lambda: "actor-1"

    def tearDown(self):
        app.dependency_overrides.pop(require_profile_id, None)

    def test_react_dispatches_notification_and_growth_event_on_add(self):
        with patch.object(
            community,
            "toggle_reaction",
            return_value={
                "post_id": "post-1",
                "reacted": True,
                "reaction_counts": {},
                "reaction_count": 1,
                "my_reactions": ["fire"],
                "post_author_id": "author-1",
                "notify": True,
            },
        ), patch.object(community_router, "community_notifications") as notif, patch.object(
            community_router, "posthog_server"
        ) as ph:
            resp = self.client.post("/community/posts/post-1/react", json={"kind": "fire"})
        self.assertEqual(resp.status_code, 200)
        notif.notify_post_reaction.assert_called_once_with(
            "author-1", actor_id="actor-1", post_id="post-1", kind="fire"
        )
        ph.capture.assert_called_once()
        self.assertEqual(ph.capture.call_args.args[0], "community_reaction_given")

    def test_react_skips_notification_on_self_react_but_still_captures_growth_event(self):
        with patch.object(
            community,
            "toggle_reaction",
            return_value={
                "post_id": "post-1",
                "reacted": True,
                "reaction_counts": {},
                "reaction_count": 1,
                "my_reactions": ["fire"],
                "post_author_id": "actor-1",
                "notify": False,
            },
        ), patch.object(community_router, "community_notifications") as notif, patch.object(
            community_router, "posthog_server"
        ) as ph:
            resp = self.client.post("/community/posts/post-1/react", json={"kind": "fire"})
        self.assertEqual(resp.status_code, 200)
        notif.notify_post_reaction.assert_not_called()
        ph.capture.assert_called_once()
        self.assertTrue(ph.capture.call_args.kwargs["properties"]["is_own_post"])

    def test_react_skips_both_on_unreact(self):
        with patch.object(
            community,
            "toggle_reaction",
            return_value={
                "post_id": "post-1",
                "reacted": False,
                "reaction_counts": {},
                "reaction_count": 0,
                "my_reactions": [],
                "post_author_id": "author-1",
                "notify": False,
            },
        ), patch.object(community_router, "community_notifications") as notif, patch.object(
            community_router, "posthog_server"
        ) as ph:
            resp = self.client.post("/community/posts/post-1/react", json={"kind": "fire"})
        self.assertEqual(resp.status_code, 200)
        notif.notify_post_reaction.assert_not_called()
        ph.capture.assert_not_called()


class CreateCommentRouterTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)
        app.dependency_overrides[require_profile_id] = lambda: "actor-1"

    def tearDown(self):
        app.dependency_overrides.pop(require_profile_id, None)

    def test_top_level_comment_only_notifies_the_post_author(self):
        with patch.object(
            community,
            "create_comment",
            return_value={
                "comment": {"id": "c3", "body": "love this"},
                "comment_count": 1,
                "post_author_id": "post-author",
                "parent_author_id": None,
                "comment_id": "c3",
            },
        ), patch.object(community_router, "community_notifications") as notif, patch.object(
            community_router, "posthog_server"
        ) as ph:
            resp = self.client.post(
                "/community/posts/post-1/comments", json={"body": "love this"}
            )
        self.assertEqual(resp.status_code, 201)
        notif.notify_comment_reply.assert_not_called()
        notif.notify_post_comment.assert_called_once_with(
            "post-author",
            actor_id="actor-1",
            post_id="post-1",
            comment_id="c3",
            preview="love this",
        )
        ph.capture.assert_called_once()

    def test_reply_notifies_the_parent_author_and_the_post_author_separately(self):
        with patch.object(
            community,
            "create_comment",
            return_value={
                "comment": {"id": "c1", "body": "nice"},
                "comment_count": 2,
                "post_author_id": "post-author",
                "parent_author_id": "parent-author",
                "comment_id": "c1",
            },
        ), patch.object(community_router, "community_notifications") as notif, patch.object(
            community_router, "posthog_server"
        ):
            resp = self.client.post("/community/posts/post-1/comments", json={"body": "nice"})
        self.assertEqual(resp.status_code, 201)
        notif.notify_comment_reply.assert_called_once_with(
            "parent-author",
            actor_id="actor-1",
            post_id="post-1",
            comment_id="c1",
            preview="nice",
        )
        notif.notify_post_comment.assert_called_once_with(
            "post-author",
            actor_id="actor-1",
            post_id="post-1",
            comment_id="c1",
            preview="nice",
        )

    def test_reply_where_post_author_equals_parent_author_pushes_only_once(self):
        with patch.object(
            community,
            "create_comment",
            return_value={
                "comment": {"id": "c2", "body": "thanks"},
                "comment_count": 3,
                "post_author_id": "same-author",
                "parent_author_id": "same-author",
                "comment_id": "c2",
            },
        ), patch.object(community_router, "community_notifications") as notif, patch.object(
            community_router, "posthog_server"
        ):
            resp = self.client.post("/community/posts/post-1/comments", json={"body": "thanks"})
        self.assertEqual(resp.status_code, 201)
        notif.notify_comment_reply.assert_called_once_with(
            "same-author",
            actor_id="actor-1",
            post_id="post-1",
            comment_id="c2",
            preview="thanks",
        )
        notif.notify_post_comment.assert_not_called()

    def test_reply_to_own_comment_does_not_notify_yourself(self):
        with patch.object(
            community,
            "create_comment",
            return_value={
                "comment": {"id": "c4", "body": "adding on"},
                "comment_count": 2,
                "post_author_id": "post-author",
                "parent_author_id": "actor-1",
                "comment_id": "c4",
            },
        ), patch.object(community_router, "community_notifications") as notif, patch.object(
            community_router, "posthog_server"
        ):
            resp = self.client.post(
                "/community/posts/post-1/comments", json={"body": "adding on"}
            )
        self.assertEqual(resp.status_code, 201)
        notif.notify_comment_reply.assert_not_called()
        notif.notify_post_comment.assert_called_once_with(
            "post-author",
            actor_id="actor-1",
            post_id="post-1",
            comment_id="c4",
            preview="adding on",
        )


class CommentReactRouterTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)
        app.dependency_overrides[require_profile_id] = lambda: "actor-1"

    def tearDown(self):
        app.dependency_overrides.pop(require_profile_id, None)

    def test_comment_react_dispatches_notification_on_add(self):
        with patch.object(
            community,
            "toggle_comment_reaction",
            return_value={
                "comment_id": "c1",
                "reacted": True,
                "reaction_counts": {},
                "reaction_count": 1,
                "my_reactions": ["like"],
                "comment_author_id": "comment-author",
                "post_id": "post-1",
                "notify": True,
            },
        ), patch.object(community_router, "community_notifications") as notif, patch.object(
            community_router, "posthog_server"
        ) as ph:
            resp = self.client.post("/community/comments/c1/react", json={"kind": "like"})
        self.assertEqual(resp.status_code, 200)
        notif.notify_comment_reaction.assert_called_once_with(
            "comment-author",
            actor_id="actor-1",
            post_id="post-1",
            comment_id="c1",
            kind="like",
        )
        ph.capture.assert_called_once()

    def test_comment_react_skips_notification_on_self_react(self):
        with patch.object(
            community,
            "toggle_comment_reaction",
            return_value={
                "comment_id": "c1",
                "reacted": True,
                "reaction_counts": {},
                "reaction_count": 1,
                "my_reactions": ["like"],
                "comment_author_id": "actor-1",
                "post_id": "post-1",
                "notify": False,
            },
        ), patch.object(community_router, "community_notifications") as notif, patch.object(
            community_router, "posthog_server"
        ) as ph:
            resp = self.client.post("/community/comments/c1/react", json={"kind": "like"})
        self.assertEqual(resp.status_code, 200)
        notif.notify_comment_reaction.assert_not_called()
        ph.capture.assert_called_once()

    def test_comment_react_skips_both_on_unreact(self):
        with patch.object(
            community,
            "toggle_comment_reaction",
            return_value={
                "comment_id": "c1",
                "reacted": False,
                "reaction_counts": {},
                "reaction_count": 0,
                "my_reactions": [],
                "comment_author_id": "comment-author",
                "post_id": "post-1",
                "notify": False,
            },
        ), patch.object(community_router, "community_notifications") as notif, patch.object(
            community_router, "posthog_server"
        ) as ph:
            resp = self.client.post("/community/comments/c1/react", json={"kind": "like"})
        self.assertEqual(resp.status_code, 200)
        notif.notify_comment_reaction.assert_not_called()
        ph.capture.assert_not_called()


if __name__ == "__main__":
    unittest.main()
