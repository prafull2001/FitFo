"""Rate limits on /auth/send-otp to control Twilio Verify spend."""

from __future__ import annotations

import unittest
from unittest.mock import MagicMock, patch

from fastapi import HTTPException, Request

from app.routers.auth import send_otp
from app.schemas.auth import SendOtpRequest
from app.services import otp_rate_limit


class SendOtpRateLimitTests(unittest.TestCase):
    def setUp(self) -> None:
        otp_rate_limit.otp_send_limiter.reset()

    def tearDown(self) -> None:
        otp_rate_limit.otp_send_limiter.reset()

    def _request(self) -> Request:
        scope = {
            "type": "http",
            "headers": [(b"x-forwarded-for", b"203.0.113.10")],
            "client": ("127.0.0.1", 12345),
        }
        return Request(scope)

    def _mock_signup_lookup(self):
        return patch(
            "app.routers.auth._normalize_and_lookup",
            return_value=("+15551234567", None),
        )

    def _mock_twilio_send(self):
        verification = MagicMock()
        verification.status = "pending"
        verification.sid = "VE123"
        return patch(
            "app.services.twilio_verify.send_sms_otp",
            return_value=verification,
        )

    def test_blocks_after_phone_window_exhausted(self) -> None:
        body = SendOtpRequest(
            phone="+15551234567",
            intent="signup",
            full_name="Test User",
        )
        with (
            self._mock_signup_lookup(),
            self._mock_twilio_send(),
            patch.dict("os.environ", {"OTP_SEND_COOLDOWN_SECONDS": "0"}, clear=False),
        ):
            for _ in range(3):
                resp = send_otp(body, self._request())
                self.assertTrue(resp.ok)

            with self.assertRaises(HTTPException) as raised:
                send_otp(body, self._request())
        self.assertEqual(raised.exception.status_code, 429)
        self.assertIn("15 minutes", str(raised.exception.detail))

    def test_blocks_rapid_resend_cooldown(self) -> None:
        body = SendOtpRequest(
            phone="+15559876543",
            intent="signup",
            full_name="Test User",
        )
        with (
            patch(
                "app.routers.auth._normalize_and_lookup",
                return_value=("+15559876543", None),
            ),
            self._mock_twilio_send(),
        ):
            send_otp(body, self._request())
            with self.assertRaises(HTTPException) as raised:
                send_otp(body, self._request())
        self.assertEqual(raised.exception.status_code, 429)
        self.assertIn("minute", str(raised.exception.detail))


class OtpRateLimitUnitTests(unittest.TestCase):
    def setUp(self) -> None:
        otp_rate_limit.otp_send_limiter.reset()
        otp_rate_limit.link_phone_send_limiter.reset()

    def test_enforce_send_otp_rate_limit_raises_on_ip_cap(self) -> None:
        request = MagicMock()
        request.headers = {"X-Forwarded-For": "203.0.113.10"}
        request.client = MagicMock(host="127.0.0.1")

        with patch.dict(
            "os.environ",
            {
                "OTP_SEND_LIMIT_PER_IP": "2",
                "OTP_SEND_IP_WINDOW_SECONDS": "3600",
                "OTP_SEND_COOLDOWN_SECONDS": "1",
                "OTP_SEND_LIMIT_PER_PHONE": "10",
                "OTP_SEND_PHONE_WINDOW_SECONDS": "900",
            },
            clear=False,
        ):
            otp_rate_limit.enforce_send_otp_rate_limit(
                normalized_phone="+15551112222",
                request=request,
            )
            otp_rate_limit.enforce_send_otp_rate_limit(
                normalized_phone="+15553334444",
                request=request,
            )
            with self.assertRaises(HTTPException) as raised:
                otp_rate_limit.enforce_send_otp_rate_limit(
                    normalized_phone="+15555556666",
                    request=request,
                )
        self.assertEqual(raised.exception.status_code, 429)
        self.assertIn("network", str(raised.exception.detail))


if __name__ == "__main__":
    unittest.main()
