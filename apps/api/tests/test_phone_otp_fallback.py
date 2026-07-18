"""Tests for phone OTP email/support fallback when Twilio is unavailable."""

from __future__ import annotations

import os
import unittest
from unittest.mock import MagicMock, patch

from app.services import phone_otp_fallback


class PhoneOtpFallbackTests(unittest.TestCase):
    def setUp(self) -> None:
        self._env = os.environ.copy()

    def tearDown(self) -> None:
        os.environ.clear()
        os.environ.update(self._env)

    def test_resolve_profile_contact_email_prefers_primary(self) -> None:
        email = phone_otp_fallback.resolve_profile_contact_email(
            {"id": "p1", "email": "user@example.com", "full_name": "User"}
        )
        self.assertEqual(email, "user@example.com")

    def test_resolve_profile_contact_email_skips_placeholder(self) -> None:
        with patch(
            "app.services.profile_login_credentials.list_login_credentials",
            return_value=[{"email": "real@example.com", "consumed": False}],
        ):
            email = phone_otp_fallback.resolve_profile_contact_email(
                {"id": "p1", "email": "ghost@app.fitfo", "full_name": "User"}
            )
        self.assertEqual(email, "real@example.com")

    @patch.dict(os.environ, {"SMS_OTP_FALLBACK_ENABLED": "1"}, clear=False)
    def test_send_code_emails_user_when_contact_exists(self) -> None:
        mock_client = MagicMock()
        mock_pipe = MagicMock()
        mock_client.pipeline.return_value = mock_pipe

        with patch("app.services.phone_otp_fallback.redis_client.try_get_client", return_value=mock_client), patch(
            "app.services.phone_otp_fallback._deliver", return_value="resend"
        ) as deliver, patch(
            "app.services.phone_otp_fallback._generate_code", return_value="123456"
        ):
            result = phone_otp_fallback.send_code(
                phone="+15551234567",
                intent="login",
                profile={"id": "p1", "email": "user@example.com", "full_name": "User"},
            )

        self.assertEqual(result.channel, "email")
        self.assertIn("emailed", result.user_message.lower())
        deliver.assert_called_once()
        self.assertEqual(deliver.call_args.kwargs["to"], "user@example.com")

    @patch.dict(os.environ, {"SMS_OTP_FALLBACK_ENABLED": "1"}, clear=False)
    def test_send_code_emails_support_without_contact(self) -> None:
        mock_client = MagicMock()
        mock_client.pipeline.return_value = MagicMock()

        with patch("app.services.phone_otp_fallback.redis_client.try_get_client", return_value=mock_client), patch(
            "app.services.phone_otp_fallback._deliver", return_value="resend"
        ) as deliver, patch(
            "app.services.phone_otp_fallback._generate_code", return_value="654321"
        ):
            result = phone_otp_fallback.send_code(
                phone="+15559876543",
                intent="signup",
                profile=None,
                full_name="New User",
            )

        self.assertEqual(result.channel, "support")
        self.assertIn("team will text", result.user_message.lower())
        deliver.assert_called_once()
        self.assertEqual(deliver.call_args.kwargs["to"], "support@fitfo.app")
        self.assertIn("654321", deliver.call_args.kwargs["text"])

    def test_check_code_accepts_valid_code_once(self) -> None:
        mock_client = MagicMock()
        mock_client.hget.return_value = "hash:112233"
        mock_client.hincrby.return_value = 1

        with patch("app.services.phone_otp_fallback.redis_client.try_get_client", return_value=mock_client), patch(
            "app.services.phone_otp_fallback._hash_code",
            side_effect=lambda code: f"hash:{code}",
        ):
            self.assertTrue(phone_otp_fallback.check_code("+15551112222", "112233"))
            mock_client.delete.assert_called_once()

    def test_sms_fallback_enabled_reads_env(self) -> None:
        with patch.dict(os.environ, {"SMS_OTP_FALLBACK_ENABLED": "1"}, clear=False):
            self.assertTrue(phone_otp_fallback.sms_fallback_enabled())
        with patch.dict(os.environ, {}, clear=True):
            self.assertFalse(phone_otp_fallback.sms_fallback_enabled())


if __name__ == "__main__":
    unittest.main()
