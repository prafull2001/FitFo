import unittest

from app.services.openai_http_errors import (
    response_indicates_insufficient_quota,
    user_message_for_openai_chat_error,
)


class OpenAiHttpErrorsTests(unittest.TestCase):
    def test_insufficient_quota_detected_from_json(self) -> None:
        body = (
            '{"error":{"message":"You exceeded your current quota","type":"insufficient_quota",'
            '"code":"insufficient_quota"}}'
        )
        self.assertTrue(response_indicates_insufficient_quota(body))

    def test_rate_limit_not_treated_as_quota(self) -> None:
        body = '{"error":{"message":"Rate limit reached","code":"rate_limit_exceeded"}}'
        self.assertFalse(response_indicates_insufficient_quota(body))

    def test_user_message_for_quota(self) -> None:
        body = '{"error":{"code":"insufficient_quota"}}'
        msg = user_message_for_openai_chat_error(429, body)
        self.assertIn("temporarily unavailable", msg)
        self.assertNotIn("insufficient_quota", msg)

    def test_user_message_for_rate_limit(self) -> None:
        body = '{"error":{"code":"rate_limit_exceeded"}}'
        msg = user_message_for_openai_chat_error(429, body)
        self.assertIn("busy", msg)


if __name__ == "__main__":
    unittest.main()
