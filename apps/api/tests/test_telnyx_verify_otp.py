"""Telnyx Verify OTP provider + /auth send/verify wiring (mocked HTTP only)."""

from __future__ import annotations

import logging
import unittest
from unittest.mock import MagicMock, patch

import httpx
from fastapi import HTTPException, Request

from app.routers import auth as auth_router
from app.schemas.auth import SendOtpRequest, VerifyOtpRequest
from app.services import otp_provider, otp_rate_limit, telnyx_verify


def _request(ip: str = "203.0.113.50") -> Request:
    return Request(
        {
            "type": "http",
            "headers": [(b"x-forwarded-for", ip.encode("utf-8"))],
            "client": ("127.0.0.1", 12345),
        }
    )


def _httpx_response(
    status_code: int,
    payload: dict | None = None,
    *,
    request_url: str = "https://api.telnyx.com/v2/verifications/sms",
) -> httpx.Response:
    request = httpx.Request("POST", request_url)
    return httpx.Response(status_code, json=payload or {}, request=request)


class TelnyxVerifyUnitTests(unittest.TestCase):
    def setUp(self) -> None:
        otp_provider.reset_otp_provider_cache()
        self.env = patch.dict(
            "os.environ",
            {
                "OTP_PROVIDER": "telnyx",
                "TELNYX_API_KEY": "test-telnyx-key",
                "TELNYX_VERIFY_PROFILE_ID": "4900019f-7d6a-f45e-3ad1-b9d6c497393a",
            },
            clear=False,
        )
        self.env.start()
        self.budget = patch(
            "app.services.otp_rate_limit.enforce_otp_send_global_budget",
            return_value=None,
        )
        self.budget.start()

    def tearDown(self) -> None:
        self.budget.stop()
        self.env.stop()
        otp_provider.reset_otp_provider_cache()

    def test_send_success(self) -> None:
        response = _httpx_response(
            200,
            {"data": {"id": "ver_1", "status": "pending"}},
        )
        with patch("httpx.Client") as client_cls:
            client = MagicMock()
            client.__enter__.return_value = client
            client.request.return_value = response
            client_cls.return_value = client
            result = telnyx_verify.send_sms_otp("+15551234567")
        self.assertEqual(result.status, "pending")
        kwargs = client.request.call_args.kwargs
        self.assertEqual(
            kwargs["headers"]["Authorization"],
            "Bearer test-telnyx-key",
        )
        self.assertEqual(kwargs["json"]["phone_number"], "+15551234567")
        self.assertEqual(
            kwargs["json"]["verify_profile_id"],
            "4900019f-7d6a-f45e-3ad1-b9d6c497393a",
        )
        self.assertNotIn("test-telnyx-key", str(kwargs["json"]))

    def test_verify_accepted(self) -> None:
        response = _httpx_response(
            200,
            {"data": {"response_code": "accepted"}},
            request_url="https://api.telnyx.com/v2/verifications/by_phone_number/%2B15551234567/actions/verify",
        )
        with patch("httpx.Client") as client_cls:
            client = MagicMock()
            client.__enter__.return_value = client
            client.request.return_value = response
            client_cls.return_value = client
            result = telnyx_verify.check_sms_otp("+15551234567", "123456")
        self.assertEqual(
            result.response_code,
            telnyx_verify.TelnyxVerifyResponseCode.ACCEPTED,
        )

    def test_verify_rejected_on_http_200(self) -> None:
        response = _httpx_response(
            200,
            {"data": {"response_code": "rejected"}},
        )
        with patch("httpx.Client") as client_cls:
            client = MagicMock()
            client.__enter__.return_value = client
            client.request.return_value = response
            client_cls.return_value = client
            result = telnyx_verify.check_sms_otp("+15551234567", "000000")
        self.assertEqual(
            result.response_code,
            telnyx_verify.TelnyxVerifyResponseCode.REJECTED,
        )

    def test_verify_expired(self) -> None:
        response = _httpx_response(
            200,
            {"data": {"response_code": "expired"}},
        )
        with patch("httpx.Client") as client_cls:
            client = MagicMock()
            client.__enter__.return_value = client
            client.request.return_value = response
            client_cls.return_value = client
            result = telnyx_verify.check_sms_otp("+15551234567", "123456")
        self.assertEqual(
            result.response_code,
            telnyx_verify.TelnyxVerifyResponseCode.EXPIRED,
        )

    def test_verify_max_attempts(self) -> None:
        response = _httpx_response(
            200,
            {"data": {"response_code": "max_attempts_exceeded"}},
        )
        with patch("httpx.Client") as client_cls:
            client = MagicMock()
            client.__enter__.return_value = client
            client.request.return_value = response
            client_cls.return_value = client
            result = telnyx_verify.check_sms_otp("+15551234567", "123456")
        self.assertEqual(
            result.response_code,
            telnyx_verify.TelnyxVerifyResponseCode.MAX_ATTEMPTS_EXCEEDED,
        )

    def test_bearer_header_only_for_api_key(self) -> None:
        response = _httpx_response(200, {"data": {"status": "pending"}})
        with patch("httpx.Client") as client_cls:
            client = MagicMock()
            client.__enter__.return_value = client
            client.request.return_value = response
            client_cls.return_value = client
            telnyx_verify.send_sms_otp("+15551234567")
            headers = client.request.call_args.kwargs["headers"]
            body = client.request.call_args.kwargs["json"]
        self.assertTrue(headers["Authorization"].startswith("Bearer "))
        self.assertNotIn("test-telnyx-key", body.values())

    def test_401_becomes_unavailable(self) -> None:
        response = _httpx_response(401, {"errors": [{"code": "10005"}]})
        with patch("httpx.Client") as client_cls:
            client = MagicMock()
            client.__enter__.return_value = client
            client.request.return_value = response
            client_cls.return_value = client
            with self.assertRaises(telnyx_verify.TelnyxVerifyUnavailableError):
                telnyx_verify.send_sms_otp("+15551234567")

    def test_429_becomes_rate_limited(self) -> None:
        response = _httpx_response(429, {"errors": [{"code": "10011"}]})
        with patch("httpx.Client") as client_cls:
            client = MagicMock()
            client.__enter__.return_value = client
            client.request.return_value = response
            client_cls.return_value = client
            with self.assertRaises(telnyx_verify.TelnyxVerifyRateLimitedError):
                telnyx_verify.send_sms_otp("+15551234567")

    def test_5xx_becomes_unavailable(self) -> None:
        response = _httpx_response(503, {"errors": [{"code": "10001"}]})
        with (
            patch("httpx.Client") as client_cls,
            patch("app.services.telnyx_verify.time.sleep", return_value=None),
        ):
            client = MagicMock()
            client.__enter__.return_value = client
            client.request.return_value = response
            client_cls.return_value = client
            with self.assertRaises(telnyx_verify.TelnyxVerifyUnavailableError):
                telnyx_verify.send_sms_otp("+15551234567")

    def test_timeout_becomes_unavailable(self) -> None:
        with (
            patch("httpx.Client") as client_cls,
            patch("app.services.telnyx_verify.time.sleep", return_value=None),
        ):
            client = MagicMock()
            client.__enter__.return_value = client
            client.request.side_effect = httpx.TimeoutException("timeout")
            client_cls.return_value = client
            with self.assertRaises(telnyx_verify.TelnyxVerifyUnavailableError):
                telnyx_verify.send_sms_otp("+15551234567")

    def test_mask_phone_hides_middle_digits(self) -> None:
        self.assertEqual(
            telnyx_verify.mask_phone_e164("+15551234567"),
            "+1******4567",
        )


class TelnyxAuthEndpointTests(unittest.TestCase):
    def setUp(self) -> None:
        otp_provider.reset_otp_provider_cache()
        otp_rate_limit.otp_send_limiter.reset()
        otp_rate_limit.otp_verify_limiter.reset()
        self.env = patch.dict(
            "os.environ",
            {
                "OTP_PROVIDER": "telnyx",
                "TELNYX_API_KEY": "test-telnyx-key",
                "TELNYX_VERIFY_PROFILE_ID": "profile-id",
                "OTP_SEND_COOLDOWN_SECONDS": "0",
                "OTP_SEND_LIMIT_PER_PHONE": "3",
                "OTP_SEND_PHONE_WINDOW_SECONDS": "600",
                "OTP_SEND_LIMIT_PER_PHONE_HOUR": "50",
                "OTP_SEND_LIMIT_PER_IP": "50",
                "APP_JWT_SECRET": "unit-test-jwt-secret-at-least-32-chars",
            },
            clear=False,
        )
        self.env.start()
        self.redis = patch(
            "app.services.otp_rate_limit.redis_client.try_get_client",
            return_value=None,
        )
        self.redis.start()

    def tearDown(self) -> None:
        self.redis.stop()
        self.env.stop()
        otp_provider.reset_otp_provider_cache()
        otp_rate_limit.otp_send_limiter.reset()
        otp_rate_limit.otp_verify_limiter.reset()

    def test_invalid_phone_rejected_before_telnyx(self) -> None:
        with (
            patch(
                "app.routers.auth.supabase_db.normalize_phone_number",
                side_effect=ValueError("Invalid phone number."),
            ),
            patch("app.services.telnyx_verify.send_sms_otp") as send,
            patch("app.services.twilio_verify.send_sms_otp") as twilio_send,
        ):
            with self.assertRaises(HTTPException) as raised:
                auth_router.send_otp(
                    SendOtpRequest(
                        phone="not-a-phone",
                        intent="signup",
                        full_name="Test User",
                    ),
                    _request(),
                )
        self.assertEqual(raised.exception.status_code, 400)
        send.assert_not_called()
        twilio_send.assert_not_called()

    def test_phone_normalized_to_e164_before_provider(self) -> None:
        with (
            patch(
                "app.routers.auth._normalize_and_lookup",
                return_value=("+15551234567", None),
            ),
            patch(
                "app.services.telnyx_verify.send_sms_otp",
                return_value=telnyx_verify.TelnyxSendResult(
                    status="pending", verification_id="v1"
                ),
            ) as send,
            patch("app.services.twilio_verify.send_sms_otp") as twilio_send,
        ):
            resp = auth_router.send_otp(
                SendOtpRequest(
                    phone="(555) 123-4567",
                    country_code="US",
                    intent="signup",
                    full_name="Test User",
                    sms_marketing_consent=True,
                ),
                _request(),
            )
        self.assertTrue(resp.ok)
        self.assertEqual(resp.normalized_phone, "+15551234567")
        send.assert_called_once_with("+15551234567")
        twilio_send.assert_not_called()

    def test_successful_send_via_telnyx(self) -> None:
        with (
            patch(
                "app.routers.auth._normalize_and_lookup",
                return_value=("+15551234567", {"id": "p1", "phone": "+15551234567"}),
            ),
            patch(
                "app.services.telnyx_verify.send_sms_otp",
                return_value=telnyx_verify.TelnyxSendResult(
                    status="pending", verification_id="v1"
                ),
            ) as send,
            patch("app.services.twilio_verify.send_sms_otp") as twilio_send,
        ):
            resp = auth_router.send_otp(
                SendOtpRequest(phone="+15551234567", intent="login"),
                _request(),
            )
        self.assertTrue(resp.ok)
        self.assertEqual(resp.status, "pending")
        send.assert_called_once()
        twilio_send.assert_not_called()

    def test_verify_accepted_issues_token(self) -> None:
        profile = {
            "id": "profile-1",
            "phone": "+15551234567",
            "full_name": "Ada",
            "email": None,
        }
        with (
            patch(
                "app.routers.auth._normalize_and_lookup",
                return_value=("+15551234567", profile),
            ),
            patch(
                "app.services.telnyx_verify.check_sms_otp",
                return_value=telnyx_verify.TelnyxVerifyResult(
                    response_code=telnyx_verify.TelnyxVerifyResponseCode.ACCEPTED
                ),
            ),
            patch("app.services.twilio_verify.check_sms_otp") as twilio_check,
            patch(
                "app.routers.auth.jwt_auth.create_access_token",
                return_value="jwt-token",
            ) as create_token,
            patch(
                "app.routers.auth.embed_fitfo_pro_bypass",
                side_effect=lambda p: p,
            ),
        ):
            resp = auth_router.verify_otp(
                VerifyOtpRequest(
                    phone="+15551234567",
                    code="12345",
                    intent="login",
                ),
                _request(),
            )
        self.assertTrue(resp.ok)
        self.assertTrue(resp.verified)
        self.assertEqual(resp.access_token, "jwt-token")
        create_token.assert_called_once_with(
            subject="profile-1",
            phone="+15551234567",
        )
        twilio_check.assert_not_called()

    def test_verify_rejected_fails(self) -> None:
        with (
            patch(
                "app.routers.auth._normalize_and_lookup",
                return_value=("+15551234567", {"id": "p1", "phone": "+15551234567"}),
            ),
            patch(
                "app.services.telnyx_verify.check_sms_otp",
                return_value=telnyx_verify.TelnyxVerifyResult(
                    response_code=telnyx_verify.TelnyxVerifyResponseCode.REJECTED
                ),
            ),
        ):
            with self.assertRaises(HTTPException) as raised:
                auth_router.verify_otp(
                    VerifyOtpRequest(
                        phone="+15551234567",
                        code="00000",
                        intent="login",
                    ),
                    _request(),
                )
        self.assertEqual(raised.exception.status_code, 400)

    def test_verify_expired_fails(self) -> None:
        with (
            patch(
                "app.routers.auth._normalize_and_lookup",
                return_value=("+15551234567", {"id": "p1", "phone": "+15551234567"}),
            ),
            patch(
                "app.services.telnyx_verify.check_sms_otp",
                return_value=telnyx_verify.TelnyxVerifyResult(
                    response_code=telnyx_verify.TelnyxVerifyResponseCode.EXPIRED
                ),
            ),
        ):
            with self.assertRaises(HTTPException) as raised:
                auth_router.verify_otp(
                    VerifyOtpRequest(
                        phone="+15551234567",
                        code="12345",
                        intent="login",
                    ),
                    _request(),
                )
        self.assertEqual(raised.exception.status_code, 400)

    def test_verify_max_attempts_fails(self) -> None:
        with (
            patch(
                "app.routers.auth._normalize_and_lookup",
                return_value=("+15551234567", {"id": "p1", "phone": "+15551234567"}),
            ),
            patch(
                "app.services.telnyx_verify.check_sms_otp",
                return_value=telnyx_verify.TelnyxVerifyResult(
                    response_code=(
                        telnyx_verify.TelnyxVerifyResponseCode.MAX_ATTEMPTS_EXCEEDED
                    )
                ),
            ),
        ):
            with self.assertRaises(HTTPException) as raised:
                auth_router.verify_otp(
                    VerifyOtpRequest(
                        phone="+15551234567",
                        code="12345",
                        intent="login",
                    ),
                    _request(),
                )
        self.assertEqual(raised.exception.status_code, 429)

    def test_telnyx_401_maps_to_503(self) -> None:
        with (
            patch(
                "app.routers.auth._normalize_and_lookup",
                return_value=("+15551234567", {"id": "p1", "phone": "+15551234567"}),
            ),
            patch(
                "app.services.telnyx_verify.send_sms_otp",
                side_effect=telnyx_verify.TelnyxVerifyUnavailableError(),
            ),
            patch("app.services.twilio_verify.send_sms_otp") as twilio_send,
        ):
            with self.assertRaises(HTTPException) as raised:
                auth_router.send_otp(
                    SendOtpRequest(phone="+15551234567", intent="login"),
                    _request(),
                )
        self.assertEqual(raised.exception.status_code, 503)
        twilio_send.assert_not_called()

    def test_telnyx_429_maps_to_429(self) -> None:
        with (
            patch(
                "app.routers.auth._normalize_and_lookup",
                return_value=("+15551234567", {"id": "p1", "phone": "+15551234567"}),
            ),
            patch(
                "app.services.telnyx_verify.send_sms_otp",
                side_effect=telnyx_verify.TelnyxVerifyRateLimitedError(),
            ),
            patch("app.services.twilio_verify.send_sms_otp") as twilio_send,
        ):
            with self.assertRaises(HTTPException) as raised:
                auth_router.send_otp(
                    SendOtpRequest(phone="+15551234567", intent="login"),
                    _request(),
                )
        self.assertEqual(raised.exception.status_code, 429)
        twilio_send.assert_not_called()

    def test_telnyx_failure_does_not_fallback_to_twilio(self) -> None:
        with (
            patch(
                "app.routers.auth._normalize_and_lookup",
                return_value=("+15551234567", {"id": "p1", "phone": "+15551234567"}),
            ),
            patch(
                "app.services.telnyx_verify.send_sms_otp",
                side_effect=telnyx_verify.TelnyxVerifyUnavailableError(),
            ),
            patch("app.services.twilio_verify.send_sms_otp") as twilio_send,
        ):
            with self.assertRaises(HTTPException):
                auth_router.send_otp(
                    SendOtpRequest(phone="+15551234567", intent="login"),
                    _request(),
                )
        twilio_send.assert_not_called()

    def test_per_phone_send_rate_limit(self) -> None:
        with (
            patch(
                "app.routers.auth._normalize_and_lookup",
                return_value=("+15551230001", None),
            ),
            patch(
                "app.services.telnyx_verify.send_sms_otp",
                return_value=telnyx_verify.TelnyxSendResult(
                    status="pending", verification_id="v1"
                ),
            ),
            patch.dict(
                "os.environ",
                {
                    "OTP_SEND_COOLDOWN_SECONDS": "0",
                    "OTP_SEND_LIMIT_PER_PHONE": "2",
                    "OTP_SEND_PHONE_WINDOW_SECONDS": "600",
                    "OTP_SEND_LIMIT_PER_PHONE_HOUR": "50",
                    "OTP_SEND_LIMIT_PER_IP": "50",
                },
                clear=False,
            ),
        ):
            body = SendOtpRequest(
                phone="+15551230001",
                intent="signup",
                full_name="Test",
                sms_marketing_consent=True,
            )
            auth_router.send_otp(body, _request())
            auth_router.send_otp(body, _request())
            with self.assertRaises(HTTPException) as raised:
                auth_router.send_otp(body, _request())
        self.assertEqual(raised.exception.status_code, 429)
        self.assertEqual(
            raised.exception.detail,
            "Too many attempts. Please try again later.",
        )

    def test_per_ip_send_rate_limit(self) -> None:
        request = _request("198.51.100.9")
        with patch.dict(
            "os.environ",
            {
                "OTP_SEND_LIMIT_PER_IP": "2",
                "OTP_SEND_IP_WINDOW_SECONDS": "3600",
                "OTP_SEND_COOLDOWN_SECONDS": "0",
                "OTP_SEND_LIMIT_PER_PHONE": "50",
                "OTP_SEND_LIMIT_PER_PHONE_HOUR": "50",
            },
            clear=False,
        ):
            otp_rate_limit.enforce_send_otp_rate_limit(
                normalized_phone="+15550000001",
                request=request,
            )
            otp_rate_limit.enforce_send_otp_rate_limit(
                normalized_phone="+15550000002",
                request=request,
            )
            with self.assertRaises(HTTPException) as raised:
                otp_rate_limit.enforce_send_otp_rate_limit(
                    normalized_phone="+15550000003",
                    request=request,
                )
        self.assertEqual(raised.exception.status_code, 429)

    def test_resend_cooldown(self) -> None:
        with patch.dict(
            "os.environ",
            {
                "OTP_SEND_COOLDOWN_SECONDS": "60",
                "OTP_SEND_LIMIT_PER_PHONE": "50",
                "OTP_SEND_LIMIT_PER_PHONE_HOUR": "50",
                "OTP_SEND_LIMIT_PER_IP": "50",
            },
            clear=False,
        ):
            otp_rate_limit.enforce_send_otp_rate_limit(
                normalized_phone="+15557770001",
                request=_request(),
            )
            with self.assertRaises(HTTPException) as raised:
                otp_rate_limit.enforce_send_otp_rate_limit(
                    normalized_phone="+15557770001",
                    request=_request(),
                )
        self.assertEqual(raised.exception.status_code, 429)

    def test_verify_attempt_rate_limit(self) -> None:
        with patch.dict(
            "os.environ",
            {
                "OTP_VERIFY_LIMIT_PER_PHONE": "2",
                "OTP_VERIFY_PHONE_WINDOW_SECONDS": "600",
                "OTP_VERIFY_LIMIT_PER_IP": "50",
            },
            clear=False,
        ):
            otp_rate_limit.enforce_verify_otp_rate_limit(
                normalized_phone="+15558880001",
                request=_request(),
            )
            otp_rate_limit.enforce_verify_otp_rate_limit(
                normalized_phone="+15558880001",
                request=_request(),
            )
            with self.assertRaises(HTTPException) as raised:
                otp_rate_limit.enforce_verify_otp_rate_limit(
                    normalized_phone="+15558880001",
                    request=_request(),
                )
        self.assertEqual(raised.exception.status_code, 429)

    def test_logs_omit_otp_and_full_phone(self) -> None:
        records: list[logging.LogRecord] = []

        class _Handler(logging.Handler):
            def emit(self, record: logging.LogRecord) -> None:
                records.append(record)

        handler = _Handler()
        logger = logging.getLogger("app.services.telnyx_verify")
        logger.addHandler(handler)
        logger.setLevel(logging.INFO)
        response = _httpx_response(
            200,
            {"data": {"id": "ver_1", "status": "pending"}},
        )
        try:
            with patch("httpx.Client") as client_cls:
                client = MagicMock()
                client.__enter__.return_value = client
                client.request.return_value = response
                client_cls.return_value = client
                telnyx_verify.send_sms_otp("+15551234567")
                telnyx_verify.check_sms_otp("+15551234567", "654321")
        finally:
            logger.removeHandler(handler)

        blob = "\n".join(r.getMessage() for r in records)
        self.assertNotIn("654321", blob)
        self.assertNotIn("+15551234567", blob)
        self.assertNotIn("test-telnyx-key", blob)
        self.assertIn("+1******4567", blob)


class OtpProviderSelectionTests(unittest.TestCase):
    def tearDown(self) -> None:
        otp_provider.reset_otp_provider_cache()

    def test_default_is_telnyx(self) -> None:
        with patch.dict("os.environ", {"OTP_PROVIDER": ""}, clear=False):
            otp_provider.reset_otp_provider_cache()
            provider = otp_provider.get_otp_provider()
        self.assertEqual(provider.name, "telnyx")

    def test_twilio_rollback_selection(self) -> None:
        with patch.dict("os.environ", {"OTP_PROVIDER": "twilio"}, clear=False):
            otp_provider.reset_otp_provider_cache()
            provider = otp_provider.get_otp_provider()
        self.assertEqual(provider.name, "twilio")


if __name__ == "__main__":
    unittest.main()
