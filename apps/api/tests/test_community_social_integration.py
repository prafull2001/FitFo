"""End-to-end wiring for community social pushes.

The unit tests either side of this seam pass independently: the router tests
assert that a background task was scheduled, and the notifier tests assert the
payload shape given a direct call. Neither proves the two halves actually fit —
a renamed kwarg or a dropped key would sail through both and only surface as a
silent no-op in production, which is exactly how the current feed ended up
sending nothing at all.

So these tests drive the real router with a real BackgroundTasks run (Starlette
executes them after the response), mock only the database and the Expo HTTP
call, and assert on the `data` dict that actually reaches the wire — the same
dict apps/mobile/src/lib/notificationInbox.ts switches on.
"""

from __future__ import annotations

import unittest
from unittest.mock import MagicMock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.routers import community as community_router
from app.routers.deps import require_profile_id
from app.services import community_notifications

ACTOR = "11111111-1111-1111-1111-111111111111"
AUTHOR = "22222222-2222-2222-2222-222222222222"
POST_ID = "33333333-3333-3333-3333-333333333333"
COMMENT_ID = "44444444-4444-4444-4444-444444444444"


def _client() -> TestClient:
    app = FastAPI()
    app.include_router(community_router.router)
    app.dependency_overrides[require_profile_id] = lambda: ACTOR
    return TestClient(app)


class SocialPushWiringTests(unittest.TestCase):
    """Router -> service -> notifier -> expo_push, with only the edges mocked."""

    def setUp(self) -> None:
        # The notifier keeps a per-process reaction cooldown; a leftover entry
        # from another test would suppress the send we are trying to observe.
        community_notifications._recent_post_reaction_pushes.clear()

    def _run_react(self, *, author: str):
        """POST a reaction and return the captured send_push kwargs (or None)."""
        service_result = {
            "post_id": POST_ID,
            "reacted": True,
            "reaction_counts": {"fire": 1},
            "reaction_count": 1,
            "my_reactions": ["fire"],
            "post_author_id": author,
            "notify": author != ACTOR,
        }
        with patch.object(
            community_router.community, "toggle_reaction", return_value=service_result
        ), patch.object(
            community_notifications.supabase_db,
            "list_primary_expo_push_tokens_for_users",
            return_value={author: "ExponentPushToken[test]"},
        ), patch.object(
            community_notifications.supabase_db,
            "get_profile_by_id",
            return_value={"full_name": "Dana Lifts", "timezone": "UTC"},
        ), patch.object(
            community_notifications, "local_hour", return_value=12
        ), patch.object(
            community_notifications.expo_push, "send_push"
        ) as send_push:
            resp = _client().post(
                f"/community/posts/{POST_ID}/react", json={"kind": "fire"}
            )
        self.assertEqual(resp.status_code, 200, resp.text)
        return send_push

    def test_reaction_reaches_expo_with_the_mobile_contract_payload(self) -> None:
        send_push = self._run_react(author=AUTHOR)

        send_push.assert_called_once()
        data = send_push.call_args.kwargs["data"]

        # These four keys are read by inboxItemFromPushPayload on the client.
        # `kind` missing => the item is dropped entirely; `postId` missing =>
        # the tap degrades to the feed tab instead of the post.
        self.assertEqual(data["kind"], "community-reaction")
        self.assertEqual(data["friendUserId"], ACTOR)
        self.assertEqual(data["postId"], POST_ID)
        self.assertEqual(data["dedupeKey"], f"community-reaction:{POST_ID}:{ACTOR}")

        # The push must be addressed to the author, not the actor.
        self.assertEqual(
            send_push.call_args.kwargs["expo_push_tokens"], ["ExponentPushToken[test]"]
        )
        self.assertIn("Dana Lifts", send_push.call_args.kwargs["title"])

    def test_reacting_to_your_own_post_sends_nothing(self) -> None:
        send_push = self._run_react(author=ACTOR)
        send_push.assert_not_called()

    def test_comment_notifies_post_author_with_comment_payload(self) -> None:
        service_result = {
            "comment": {"id": COMMENT_ID, "body": "big lift"},
            "comment_count": 1,
            "post_author_id": AUTHOR,
            "parent_author_id": None,
            "comment_id": COMMENT_ID,
        }
        with patch.object(
            community_router.community, "create_comment", return_value=service_result
        ), patch.object(
            community_notifications.supabase_db,
            "list_primary_expo_push_tokens_for_users",
            return_value={AUTHOR: "ExponentPushToken[test]"},
        ), patch.object(
            community_notifications.supabase_db,
            "get_profile_by_id",
            return_value={"full_name": "Dana Lifts", "timezone": "UTC"},
        ), patch.object(
            community_notifications, "local_hour", return_value=12
        ), patch.object(
            community_notifications.expo_push, "send_push"
        ) as send_push:
            resp = _client().post(
                f"/community/posts/{POST_ID}/comments", json={"body": "big lift"}
            )

        self.assertEqual(resp.status_code, 201, resp.text)
        send_push.assert_called_once()
        data = send_push.call_args.kwargs["data"]
        self.assertEqual(data["kind"], "community-comment")
        self.assertEqual(data["postId"], POST_ID)
        self.assertEqual(data["commentId"], COMMENT_ID)
        self.assertEqual(data["friendUserId"], ACTOR)

    def test_reply_on_your_own_post_fires_exactly_one_push(self) -> None:
        """Post author == parent comment author: the reply push wins, once."""
        service_result = {
            "comment": {"id": COMMENT_ID, "body": "thanks"},
            "comment_count": 2,
            "post_author_id": AUTHOR,
            "parent_author_id": AUTHOR,
            "comment_id": COMMENT_ID,
        }
        with patch.object(
            community_router.community, "create_comment", return_value=service_result
        ), patch.object(
            community_notifications.supabase_db,
            "list_primary_expo_push_tokens_for_users",
            return_value={AUTHOR: "ExponentPushToken[test]"},
        ), patch.object(
            community_notifications.supabase_db,
            "get_profile_by_id",
            return_value={"full_name": "Dana Lifts", "timezone": "UTC"},
        ), patch.object(
            community_notifications, "local_hour", return_value=12
        ), patch.object(
            community_notifications.expo_push, "send_push"
        ) as send_push:
            resp = _client().post(
                f"/community/posts/{POST_ID}/comments",
                json={"body": "thanks", "parent_comment_id": COMMENT_ID},
            )

        self.assertEqual(resp.status_code, 201, resp.text)
        self.assertEqual(send_push.call_count, 1)
        self.assertEqual(send_push.call_args.kwargs["data"]["kind"], "community-reply")

    def test_expo_failure_does_not_fail_the_request(self) -> None:
        """A dead Expo endpoint must never turn a reaction into a 500."""
        service_result = {
            "post_id": POST_ID,
            "reacted": True,
            "reaction_counts": {"fire": 1},
            "reaction_count": 1,
            "my_reactions": ["fire"],
            "post_author_id": AUTHOR,
            "notify": True,
        }
        with patch.object(
            community_router.community, "toggle_reaction", return_value=service_result
        ), patch.object(
            community_notifications.supabase_db,
            "list_primary_expo_push_tokens_for_users",
            side_effect=RuntimeError("supabase down"),
        ), patch.object(
            community_notifications.expo_push, "send_push"
        ) as send_push:
            resp = _client().post(
                f"/community/posts/{POST_ID}/react", json={"kind": "fire"}
            )

        self.assertEqual(resp.status_code, 200, resp.text)
        send_push.assert_not_called()


class ValidationFloorFeedTests(unittest.TestCase):
    """The floor must survive a real get_feed call, not just a unit harness."""

    def test_unreacted_friend_post_is_lifted_above_a_newer_reacted_one(self) -> None:
        from datetime import datetime, timedelta, timezone

        from app.services import community

        now = datetime.now(timezone.utc)
        rows = [
            {
                "id": "newer-with-reactions",
                "author_profile_id": AUTHOR,
                "author_name": "Dana",
                "author_role": "member",
                "created_at": (now - timedelta(minutes=5)).isoformat(),
                "reaction_count": 3,
                "status": "open",
            },
            {
                "id": "older-ignored",
                "author_profile_id": AUTHOR,
                "author_name": "Dana",
                "author_role": "member",
                "created_at": (now - timedelta(minutes=45)).isoformat(),
                "reaction_count": 0,
                "status": "open",
            },
        ]
        table = MagicMock()
        (
            table.select.return_value.eq.return_value.in_.return_value.order.return_value.limit.return_value.execute.return_value
        ).data = rows

        with patch.object(
            community, "_channel_by_key", return_value={"id": "ch-1", "key": "general"}
        ), patch.object(community, "_reactions_for", return_value={}), patch.object(
            community, "_attach_missing_lifts", lambda posts: None
        ), patch.object(
            community, "_supa", return_value=MagicMock(table=MagicMock(return_value=table))
        ), patch.object(
            community.supabase_db, "list_friend_follower_ids", return_value=[AUTHOR]
        ), patch.object(
            community.supabase_db, "list_user_friends", return_value=[]
        ):
            posts = community.get_feed(ACTOR, "general")

        self.assertEqual(
            [p["id"] for p in posts], ["older-ignored", "newer-with-reactions"]
        )
        self.assertTrue(posts[0]["needs_validation"])
        self.assertFalse(posts[1]["needs_validation"])


if __name__ == "__main__":
    unittest.main()
