"""Unit tests for community_notifications.py (no DB, no network).

Mirrors the mocking idiom in test_viral_social_feed.py: patch.object() on the
module's imported names (supabase_db, expo_push, local_hour) rather than
hitting real services.
"""

from __future__ import annotations

import unittest
from unittest.mock import patch

from app.services import community_notifications as cn


AWAKE_HOUR = 12
QUIET_HOUR = 23


def _patch_awake(hour: int = AWAKE_HOUR):
    return patch.object(cn, "local_hour", return_value=hour)


def _patch_timezones(mapping=None):
    return patch.object(
        cn.supabase_db,
        "list_profile_timezones_for_users",
        return_value=mapping or {},
    )


def _patch_tokens(mapping=None):
    return patch.object(
        cn.supabase_db,
        "list_primary_expo_push_tokens_for_users",
        return_value=mapping if mapping is not None else {"recipient-1": "ExponentPushToken[abc]"},
    )


def _patch_actor_profile(profile=None):
    return patch.object(
        cn.supabase_db,
        "get_profile_by_id",
        return_value=profile if profile is not None else {"full_name": "Jamie Lee", "username": "jlee"},
    )


class _BaseNotificationTest(unittest.TestCase):
    def setUp(self):
        # The reaction cooldown dict is module-level state; each test starts clean.
        cn._recent_post_reaction_pushes.clear()


class SelfNotifyGuardTests(_BaseNotificationTest):
    """Reacting/commenting on your own stuff must be totally silent."""

    def test_post_reaction_self_notify_is_noop(self):
        with patch.object(cn.expo_push, "send_push") as send:
            cn.notify_post_reaction(
                "user-1", actor_id="user-1", post_id="post-1", kind="fire"
            )
        send.assert_not_called()

    def test_post_comment_self_notify_is_noop(self):
        with patch.object(cn.expo_push, "send_push") as send:
            cn.notify_post_comment(
                "user-1",
                actor_id="user-1",
                post_id="post-1",
                comment_id="c-1",
                preview="hi",
            )
        send.assert_not_called()

    def test_comment_reply_self_notify_is_noop(self):
        with patch.object(cn.expo_push, "send_push") as send:
            cn.notify_comment_reply(
                "user-1",
                actor_id="user-1",
                post_id="post-1",
                comment_id="c-1",
                preview="hi",
            )
        send.assert_not_called()

    def test_comment_reaction_self_notify_is_noop(self):
        with patch.object(cn.expo_push, "send_push") as send:
            cn.notify_comment_reaction(
                "user-1",
                actor_id="user-1",
                post_id="post-1",
                comment_id="c-1",
                kind="fire",
            )
        send.assert_not_called()


class BlankIdGuardTests(_BaseNotificationTest):
    def test_blank_recipient_is_noop(self):
        with patch.object(cn.expo_push, "send_push") as send:
            cn.notify_post_reaction("", actor_id="user-2", post_id="post-1", kind="fire")
            cn.notify_post_comment(
                None, actor_id="user-2", post_id="post-1", comment_id="c-1", preview="hi"
            )
        send.assert_not_called()

    def test_blank_actor_is_noop(self):
        with patch.object(cn.expo_push, "send_push") as send:
            cn.notify_comment_reply(
                "user-1", actor_id="  ", post_id="post-1", comment_id="c-1", preview="hi"
            )
            cn.notify_comment_reaction(
                "user-1", actor_id="", post_id="post-1", comment_id="c-1", kind="fire"
            )
        send.assert_not_called()


class HappyPathTests(_BaseNotificationTest):
    def test_post_reaction_sends_expected_payload(self):
        with _patch_awake(), _patch_timezones(), _patch_tokens(), _patch_actor_profile(), patch.object(
            cn.expo_push, "send_push"
        ) as send:
            cn.notify_post_reaction(
                "recipient-1", actor_id="actor-1", post_id="post-1", kind="fire"
            )
        send.assert_called_once()
        kwargs = send.call_args.kwargs
        self.assertEqual(kwargs["expo_push_tokens"], ["ExponentPushToken[abc]"])
        self.assertEqual(kwargs["title"], "Jamie Lee reacted to your post")
        self.assertIn("🔥", kwargs["body"])
        self.assertEqual(
            kwargs["data"],
            {
                "kind": cn.POST_REACTION_KIND,
                "friendUserId": "actor-1",
                "postId": "post-1",
                "dedupeKey": f"{cn.POST_REACTION_KIND}:post-1:actor-1",
            },
        )

    def test_post_comment_sends_expected_payload(self):
        with _patch_awake(), _patch_timezones(), _patch_tokens(), _patch_actor_profile(), patch.object(
            cn.expo_push, "send_push"
        ) as send:
            cn.notify_post_comment(
                "recipient-1",
                actor_id="actor-1",
                post_id="post-1",
                comment_id="comment-1",
                preview="Great set today!",
            )
        send.assert_called_once()
        kwargs = send.call_args.kwargs
        self.assertEqual(kwargs["title"], "Jamie Lee commented on your post")
        self.assertEqual(kwargs["body"], "Great set today!")
        self.assertEqual(
            kwargs["data"],
            {
                "kind": cn.POST_COMMENT_KIND,
                "friendUserId": "actor-1",
                "postId": "post-1",
                "commentId": "comment-1",
                "dedupeKey": f"{cn.POST_COMMENT_KIND}:comment-1",
            },
        )

    def test_comment_reply_sends_expected_payload(self):
        with _patch_awake(), _patch_timezones(), _patch_tokens(), _patch_actor_profile(), patch.object(
            cn.expo_push, "send_push"
        ) as send:
            cn.notify_comment_reply(
                "recipient-1",
                actor_id="actor-1",
                post_id="post-1",
                comment_id="comment-1",
                preview="Nice work!",
            )
        send.assert_called_once()
        kwargs = send.call_args.kwargs
        self.assertEqual(kwargs["title"], "Jamie Lee replied to your comment")
        self.assertEqual(kwargs["body"], "Nice work!")
        self.assertEqual(
            kwargs["data"],
            {
                "kind": cn.COMMENT_REPLY_KIND,
                "friendUserId": "actor-1",
                "postId": "post-1",
                "commentId": "comment-1",
                "dedupeKey": f"{cn.COMMENT_REPLY_KIND}:comment-1",
            },
        )

    def test_comment_reaction_sends_expected_payload(self):
        with _patch_awake(), _patch_timezones(), _patch_tokens(), _patch_actor_profile(), patch.object(
            cn.expo_push, "send_push"
        ) as send:
            cn.notify_comment_reaction(
                "recipient-1",
                actor_id="actor-1",
                post_id="post-1",
                comment_id="comment-1",
                kind="clap",
            )
        send.assert_called_once()
        kwargs = send.call_args.kwargs
        self.assertEqual(kwargs["title"], "Jamie Lee reacted to your comment")
        self.assertIn("👏", kwargs["body"])
        self.assertEqual(
            kwargs["data"],
            {
                "kind": cn.COMMENT_REACTION_KIND,
                "friendUserId": "actor-1",
                "postId": "post-1",
                "commentId": "comment-1",
                "dedupeKey": f"{cn.COMMENT_REACTION_KIND}:comment-1:actor-1",
            },
        )

    def test_actor_name_falls_back_to_username_then_someone(self):
        with _patch_awake(), _patch_timezones(), _patch_tokens(), patch.object(
            cn.supabase_db, "get_profile_by_id", return_value={"username": "jlee"}
        ), patch.object(cn.expo_push, "send_push") as send:
            cn.notify_post_reaction(
                "recipient-1", actor_id="actor-1", post_id="post-1", kind="fire"
            )
        self.assertEqual(send.call_args.kwargs["title"], "jlee reacted to your post")

        with _patch_awake(), _patch_timezones(), _patch_tokens(
            {"recipient-2": "ExponentPushToken[def]"}
        ), patch.object(
            cn.supabase_db, "get_profile_by_id", return_value=None
        ), patch.object(cn.expo_push, "send_push") as send2:
            cn.notify_post_reaction(
                "recipient-2", actor_id="actor-1", post_id="post-2", kind="fire"
            )
        self.assertEqual(send2.call_args.kwargs["title"], "Someone reacted to your post")


class NoPushTokenTests(_BaseNotificationTest):
    def test_no_token_means_no_send_and_no_exception(self):
        with _patch_awake(), _patch_timezones(), _patch_tokens({}), _patch_actor_profile(), patch.object(
            cn.expo_push, "send_push"
        ) as send:
            cn.notify_post_reaction(
                "recipient-1", actor_id="actor-1", post_id="post-1", kind="fire"
            )
            cn.notify_post_comment(
                "recipient-1",
                actor_id="actor-1",
                post_id="post-1",
                comment_id="c-1",
                preview="hi",
            )
            cn.notify_comment_reply(
                "recipient-1",
                actor_id="actor-1",
                post_id="post-1",
                comment_id="c-1",
                preview="hi",
            )
            cn.notify_comment_reaction(
                "recipient-1",
                actor_id="actor-1",
                post_id="post-1",
                comment_id="c-1",
                kind="fire",
            )
        send.assert_not_called()


class QuietHoursTests(_BaseNotificationTest):
    def test_quiet_hours_suppress_all_four(self):
        with _patch_awake(QUIET_HOUR), _patch_timezones(), _patch_tokens(), _patch_actor_profile(), patch.object(
            cn.expo_push, "send_push"
        ) as send:
            cn.notify_post_reaction(
                "recipient-1", actor_id="actor-1", post_id="post-1", kind="fire"
            )
            cn.notify_post_comment(
                "recipient-1",
                actor_id="actor-1",
                post_id="post-1",
                comment_id="c-1",
                preview="hi",
            )
            cn.notify_comment_reply(
                "recipient-1",
                actor_id="actor-1",
                post_id="post-1",
                comment_id="c-1",
                preview="hi",
            )
            cn.notify_comment_reaction(
                "recipient-1",
                actor_id="actor-1",
                post_id="post-1",
                comment_id="c-1",
                kind="fire",
            )
        send.assert_not_called()


class ExceptionSwallowedTests(_BaseNotificationTest):
    def test_send_push_exception_does_not_propagate(self):
        with _patch_awake(), _patch_timezones(), _patch_tokens(), _patch_actor_profile(), patch.object(
            cn.expo_push, "send_push", side_effect=Exception("expo is down")
        ):
            try:
                cn.notify_post_reaction(
                    "recipient-1", actor_id="actor-1", post_id="post-1", kind="fire"
                )
            except Exception as exc:  # pragma: no cover - test failure path
                self.fail(f"notify_post_reaction raised: {exc}")

    def test_unexpected_lookup_failure_does_not_propagate(self):
        with patch.object(
            cn.supabase_db,
            "list_profile_timezones_for_users",
            side_effect=RuntimeError("db offline"),
        ):
            try:
                cn.notify_post_comment(
                    "recipient-1",
                    actor_id="actor-1",
                    post_id="post-1",
                    comment_id="c-1",
                    preview="hi",
                )
            except Exception as exc:  # pragma: no cover - test failure path
                self.fail(f"notify_post_comment raised: {exc}")


class UnknownReactionKindTests(_BaseNotificationTest):
    def test_unknown_kind_does_not_raise_and_still_sends(self):
        with _patch_awake(), _patch_timezones(), _patch_tokens(), _patch_actor_profile(), patch.object(
            cn.expo_push, "send_push"
        ) as send:
            cn.notify_post_reaction(
                "recipient-1", actor_id="actor-1", post_id="post-1", kind="some-new-kind"
            )
        send.assert_called_once()
        self.assertEqual(send.call_args.kwargs["body"], "Reacted to your post.")

    def test_unknown_kind_on_comment_reaction(self):
        with _patch_awake(), _patch_timezones(), _patch_tokens(), _patch_actor_profile(), patch.object(
            cn.expo_push, "send_push"
        ) as send:
            cn.notify_comment_reaction(
                "recipient-1",
                actor_id="actor-1",
                post_id="post-1",
                comment_id="c-1",
                kind="not-a-real-kind",
            )
        send.assert_called_once()
        self.assertEqual(send.call_args.kwargs["body"], "Reacted to your comment.")


class PreviewHelperTests(unittest.TestCase):
    def test_none_returns_empty_string(self):
        self.assertEqual(cn._preview(None), "")

    def test_collapses_internal_whitespace(self):
        self.assertEqual(cn._preview("hello   \n\n  world"), "hello world")

    def test_short_text_is_unchanged(self):
        self.assertEqual(cn._preview("nice lift"), "nice lift")

    def test_truncates_at_120_chars_with_ellipsis(self):
        long_text = "x" * 200
        result = cn._preview(long_text)
        self.assertEqual(len(result), 120)
        self.assertTrue(result.endswith("…"))
        self.assertEqual(result, "x" * 119 + "…")

    def test_exactly_120_chars_is_not_truncated(self):
        text = "y" * 120
        self.assertEqual(cn._preview(text), text)


class ReactionCooldownTests(_BaseNotificationTest):
    def test_second_identical_reaction_within_window_is_suppressed(self):
        with _patch_awake(), _patch_timezones(), _patch_tokens(), _patch_actor_profile(), patch.object(
            cn.expo_push, "send_push"
        ) as send:
            cn.notify_post_reaction(
                "recipient-1", actor_id="actor-1", post_id="post-1", kind="fire"
            )
            cn.notify_post_reaction(
                "recipient-1", actor_id="actor-1", post_id="post-1", kind="fire"
            )
        self.assertEqual(send.call_count, 1)

    def test_different_post_is_not_suppressed(self):
        with _patch_awake(), _patch_timezones(), _patch_tokens(), _patch_actor_profile(), patch.object(
            cn.expo_push, "send_push"
        ) as send:
            cn.notify_post_reaction(
                "recipient-1", actor_id="actor-1", post_id="post-1", kind="fire"
            )
            cn.notify_post_reaction(
                "recipient-1", actor_id="actor-1", post_id="post-2", kind="fire"
            )
        self.assertEqual(send.call_count, 2)

    def test_cooldown_expires_after_window(self):
        from datetime import datetime, timedelta, timezone

        key = ("recipient-1", "actor-1", "post-1")
        long_ago = datetime.now(timezone.utc) - timedelta(hours=7)
        cn._recent_post_reaction_pushes[key] = long_ago

        with _patch_awake(), _patch_timezones(), _patch_tokens(), _patch_actor_profile(), patch.object(
            cn.expo_push, "send_push"
        ) as send:
            cn.notify_post_reaction(
                "recipient-1", actor_id="actor-1", post_id="post-1", kind="fire"
            )
        send.assert_called_once()
        # The stale entry should have been evicted and replaced with a fresh one.
        self.assertGreater(
            cn._recent_post_reaction_pushes[key], datetime.now(timezone.utc) - timedelta(minutes=1)
        )


if __name__ == "__main__":
    unittest.main()
