"""Account linking: /auth/methods and /auth/link/* attach extra sign-in
methods to one profile, refusing identifiers already claimed elsewhere."""

import unittest
from unittest.mock import patch

from fastapi import HTTPException, Request

from app.routers.auth import (
    link_apple,
    link_email,
    link_google,
    link_phone_send,
    link_phone_verify,
    list_auth_methods,
    unlink_google,
)
from app.schemas.auth import (
    LinkAppleRequest,
    LinkEmailRequest,
    LinkGoogleRequest,
    LinkPhoneSendRequest,
    LinkPhoneVerifyRequest,
)
from app.services import otp_provider, otp_rate_limit


def _request() -> Request:
    return Request(
        {
            "type": "http",
            "headers": [],
            "client": ("127.0.0.1", 12345),
        }
    )

PROFILE = {
    "id": "prof-1",
    "phone": "+15551230000",
    "email": "me@example.com",
    "apple_user_id": None,
    "google_user_id": None,
    "google_email": None,
    "full_name": "Test User",
}

OTHER_PROFILE = {**PROFILE, "id": "prof-2"}


class _Verification:
    def __init__(self, valid: bool = True, status: str = "approved") -> None:
        self.valid = valid
        self.status = status


class AuthMethodsTests(unittest.TestCase):
    def test_lists_linked_methods(self) -> None:
        profile = {
            **PROFILE,
            "google_user_id": "g-sub",
            "google_email": "google@example.com",
        }
        with patch(
            "app.services.supabase_db.get_profile_by_id", return_value=profile
        ), patch(
            "app.services.profile_login_credentials.list_login_credentials",
            return_value=[],
        ):
            res = list_auth_methods(profile_id="prof-1")
        self.assertEqual(res.phone, "+15551230000")
        self.assertTrue(res.google_linked)
        self.assertEqual(res.google_email, "google@example.com")
        self.assertFalse(res.apple_linked)


class LinkGoogleTests(unittest.TestCase):
    def test_links_google_to_caller(self) -> None:
        with (
            patch(
                "app.services.google_auth.verify_identity_token",
                return_value={"sub": "g-sub", "email": "google@example.com", "email_verified": True},
            ),
            patch(
                "app.services.supabase_db.get_profile_by_id", return_value=PROFILE
            ),
            patch(
                "app.services.supabase_db.get_profile_by_google_user_id",
                return_value=None,
            ),
            patch(
                "app.services.supabase_db.attach_google_user_id",
                return_value={**PROFILE, "google_user_id": "g-sub", "google_email": "google@example.com"},
            ) as attach,
        ):
            res = link_google(LinkGoogleRequest(id_token="tok"), profile_id="prof-1")
        attach.assert_called_once_with(
            "prof-1",
            google_user_id="g-sub",
            google_email="google@example.com",
        )
        self.assertEqual(res.message, "Google account linked.")

    def test_conflict_when_google_owned_by_other_account(self) -> None:
        with (
            patch(
                "app.services.google_auth.verify_identity_token",
                return_value={"sub": "g-sub", "email": "google@example.com", "email_verified": True},
            ),
            patch(
                "app.services.supabase_db.get_profile_by_id", return_value=PROFILE
            ),
            patch(
                "app.services.supabase_db.get_profile_by_google_user_id",
                return_value=OTHER_PROFILE,
            ),
        ):
            with self.assertRaises(HTTPException) as raised:
                link_google(LinkGoogleRequest(id_token="tok"), profile_id="prof-1")
        self.assertEqual(raised.exception.status_code, 409)

    def test_idempotent_when_already_linked_to_caller(self) -> None:
        mine = {**PROFILE, "google_user_id": "g-sub"}
        with (
            patch(
                "app.services.google_auth.verify_identity_token",
                return_value={"sub": "g-sub", "email": "google@example.com", "email_verified": True},
            ),
            patch("app.services.supabase_db.get_profile_by_id", return_value=mine),
            patch(
                "app.services.supabase_db.get_profile_by_google_user_id",
                return_value=mine,
            ),
            patch("app.services.supabase_db.attach_google_user_id") as attach,
        ):
            res = link_google(LinkGoogleRequest(id_token="tok"), profile_id="prof-1")
        attach.assert_not_called()
        self.assertEqual(res.message, "Google account already linked.")


class UnlinkGoogleTests(unittest.TestCase):
    def test_unlinks_google_when_other_methods_exist(self) -> None:
        linked = {**PROFILE, "google_user_id": "g-sub", "google_email": "google@example.com"}
        cleared = {**PROFILE, "google_user_id": None, "google_email": None}
        with (
            patch("app.services.supabase_db.get_profile_by_id", return_value=linked),
            patch(
                "app.services.profile_login_credentials.list_login_credentials",
                return_value=[],
            ),
            patch(
                "app.services.supabase_db.clear_google_user_id",
                return_value=cleared,
            ) as clear_google,
        ):
            res = unlink_google(profile_id="prof-1")
        clear_google.assert_called_once_with("prof-1")
        self.assertFalse(res.google_linked)
        self.assertIsNone(res.google_email)

    def test_rejects_unlink_when_google_is_only_method(self) -> None:
        google_only = {
            **PROFILE,
            "phone": None,
            "google_user_id": "g-sub",
            "google_email": "google@example.com",
            "password_set_at": None,
        }
        with (
            patch("app.services.supabase_db.get_profile_by_id", return_value=google_only),
            patch(
                "app.services.profile_login_credentials.list_login_credentials",
                return_value=[],
            ),
        ):
            with self.assertRaises(HTTPException) as raised:
                unlink_google(profile_id="prof-1")
        self.assertEqual(raised.exception.status_code, 400)


class LinkAppleTests(unittest.TestCase):
    def test_conflict_when_apple_owned_by_other_account(self) -> None:
        with (
            patch(
                "app.services.apple_auth.verify_identity_token",
                return_value={"sub": "a-sub"},
            ),
            patch(
                "app.services.supabase_db.get_profile_by_id", return_value=PROFILE
            ),
            patch(
                "app.services.supabase_db.get_profile_by_apple_user_id",
                return_value=OTHER_PROFILE,
            ),
        ):
            with self.assertRaises(HTTPException) as raised:
                link_apple(
                    LinkAppleRequest(identity_token="tok"), profile_id="prof-1"
                )
        self.assertEqual(raised.exception.status_code, 409)

    def test_links_apple_to_caller(self) -> None:
        with (
            patch(
                "app.services.apple_auth.verify_identity_token",
                return_value={"sub": "a-sub"},
            ),
            patch(
                "app.services.supabase_db.get_profile_by_id", return_value=PROFILE
            ),
            patch(
                "app.services.supabase_db.get_profile_by_apple_user_id",
                return_value=None,
            ),
            patch(
                "app.services.supabase_db.attach_apple_user_id",
                return_value={**PROFILE, "apple_user_id": "a-sub"},
            ) as attach,
        ):
            res = link_apple(
                LinkAppleRequest(identity_token="tok"), profile_id="prof-1"
            )
        attach.assert_called_once_with("prof-1", apple_user_id="a-sub")
        self.assertEqual(res.message, "Apple ID linked.")


class LinkPhoneTests(unittest.TestCase):
    def setUp(self) -> None:
        otp_rate_limit.link_phone_send_limiter.reset()
        otp_rate_limit.otp_send_limiter.reset()
        otp_rate_limit.otp_verify_limiter.reset()
        self._redis_patch = patch(
            "app.services.otp_rate_limit.redis_client.try_get_client",
            return_value=None,
        )
        self._redis_patch.start()

    def tearDown(self) -> None:
        self._redis_patch.stop()
        otp_rate_limit.link_phone_send_limiter.reset()
        otp_rate_limit.otp_send_limiter.reset()
        otp_rate_limit.otp_verify_limiter.reset()

    def test_send_rejects_phone_owned_by_other_account(self) -> None:
        with (
            patch(
                "app.services.supabase_db.get_profile_by_id", return_value=PROFILE
            ),
            patch(
                "app.routers.auth._normalize_and_lookup",
                return_value=("+15559990000", OTHER_PROFILE),
            ),
        ):
            with self.assertRaises(HTTPException) as raised:
                link_phone_send(
                    LinkPhoneSendRequest(phone="+15559990000"),
                    _request(),
                    profile_id="prof-1",
                )
        self.assertEqual(raised.exception.status_code, 409)

    def test_verify_attaches_phone_after_valid_otp(self) -> None:
        no_phone = {**PROFILE, "phone": None}
        with (
            patch.dict("os.environ", {"OTP_PROVIDER": "twilio"}, clear=False),
            patch(
                "app.services.supabase_db.get_profile_by_id", return_value=no_phone
            ),
            patch(
                "app.routers.auth._normalize_and_lookup",
                return_value=("+15559990000", None),
            ),
            patch(
                "app.services.twilio_verify.check_sms_otp",
                return_value=_Verification(),
            ),
            patch(
                "app.services.supabase_db.attach_phone",
                return_value={**no_phone, "phone": "+15559990000"},
            ) as attach,
        ):
            otp_provider.reset_otp_provider_cache()
            res = link_phone_verify(
                LinkPhoneVerifyRequest(phone="+15559990000", code="123456"),
                _request(),
                profile_id="prof-1",
            )
        otp_provider.reset_otp_provider_cache()
        attach.assert_called_once_with("prof-1", phone="+15559990000")
        self.assertEqual(res.message, "Phone number linked.")

    def test_verify_rejects_bad_code(self) -> None:
        with (
            patch.dict("os.environ", {"OTP_PROVIDER": "twilio"}, clear=False),
            patch(
                "app.services.supabase_db.get_profile_by_id", return_value=PROFILE
            ),
            patch(
                "app.routers.auth._normalize_and_lookup",
                return_value=("+15559990000", None),
            ),
            patch(
                "app.services.twilio_verify.check_sms_otp",
                return_value=_Verification(valid=False, status="pending"),
            ),
        ):
            otp_provider.reset_otp_provider_cache()
            with self.assertRaises(HTTPException) as raised:
                link_phone_verify(
                    LinkPhoneVerifyRequest(phone="+15559990000", code="000000"),
                    _request(),
                    profile_id="prof-1",
                )
        otp_provider.reset_otp_provider_cache()
        self.assertEqual(raised.exception.status_code, 400)


class LinkEmailTests(unittest.TestCase):
    def test_links_email_and_password_to_caller(self) -> None:
        no_password = {**PROFILE, "password_set_at": None}
        with (
            patch(
                "app.services.supabase_db.get_profile_by_id", return_value=no_password
            ),
            patch(
                "app.services.supabase_db.get_profile_by_email",
                return_value=None,
            ),
            patch(
                "app.services.supabase_db.update_profile_email",
                return_value={**no_password, "email": "new@example.com"},
            ) as update_email,
            patch(
                "app.services.supabase_db.set_profile_password",
                return_value={
                    **no_password,
                    "email": "new@example.com",
                    "password_set_at": "2026-01-01T00:00:00Z",
                },
            ) as set_password,
            patch(
                "app.services.coaching_client.sync_profile_email_to_coaching",
            ) as sync_email,
        ):
            res = link_email(
                LinkEmailRequest(email="new@example.com", password="secret123"),
                profile_id="prof-1",
            )
        update_email.assert_called_once_with("prof-1", email="new@example.com")
        set_password.assert_called_once_with("prof-1", "secret123")
        sync_email.assert_called_once_with("prof-1", "new@example.com")
        self.assertEqual(res.message, "Email linked.")

    def test_conflict_when_email_owned_by_other_account(self) -> None:
        with (
            patch(
                "app.services.supabase_db.get_profile_by_id", return_value=PROFILE
            ),
            patch(
                "app.services.supabase_db.get_profile_by_email",
                return_value=OTHER_PROFILE,
            ),
        ):
            with self.assertRaises(HTTPException) as raised:
                link_email(
                    LinkEmailRequest(email="other@example.com", password="secret123"),
                    profile_id="prof-1",
                )
        self.assertEqual(raised.exception.status_code, 409)


if __name__ == "__main__":
    unittest.main()
