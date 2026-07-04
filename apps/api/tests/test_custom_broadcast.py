from unittest.mock import patch

from app.services.custom_broadcast import run_broadcast


class TestRunBroadcast:
    @patch("app.services.custom_broadcast.expo_push.send_push")
    @patch("app.services.custom_broadcast.list_primary_expo_push_tokens_for_users")
    def test_sends_one_token_per_user(self, mock_tokens, mock_send):
        mock_tokens.return_value = {
            "user-a": "ExponentPushToken[aaa]",
            "user-b": "ExponentPushToken[bbb]",
        }

        sent = run_broadcast(
            user_ids=["user-a", "user-b"],
            title="Hello",
            body="World",
            deep_link=None,
            kind="custom-test",
        )

        assert sent == 2
        assert mock_send.call_count == 1
        chunk = mock_send.call_args.kwargs["expo_push_tokens"]
        assert chunk == ["ExponentPushToken[aaa]", "ExponentPushToken[bbb]"]

    @patch("app.services.custom_broadcast.expo_push.send_push")
    @patch("app.services.custom_broadcast.list_primary_expo_push_tokens_for_users")
    def test_dedupes_identical_tokens(self, mock_tokens, mock_send):
        mock_tokens.return_value = {
            "user-a": "ExponentPushToken[shared]",
            "user-b": "ExponentPushToken[shared]",
        }

        sent = run_broadcast(
            user_ids=["user-a", "user-b"],
            title="Hello",
            body="World",
            deep_link=None,
            kind="custom-test",
        )

        assert sent == 1
        chunk = mock_send.call_args.kwargs["expo_push_tokens"]
        assert chunk == ["ExponentPushToken[shared]"]
