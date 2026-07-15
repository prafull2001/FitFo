"""Athlete password reset auth."""

import unittest
from unittest.mock import patch

from fastapi import HTTPException

from app.routers.auth import email_request_password_reset, email_reset_password
from app.schemas.auth import RequestPasswordResetRequest, ResetPasswordRequest

PROFILE = {
    "id": "prof-1",
    "full_name": "Alex Rivera",
    "username": None,
    "phone": None,
    "email": "alex@example.com",
    "password_set_at": "2026-07-05T00:00:00+00:00",
}


class RequestPasswordResetTests(unittest.TestCase):
    def test_always_returns_ok_for_unknown_email(self) -> None:
        with patch(
            "app.services.profile_login_credentials.resolve_password_reset_target",
            return_value=None,
        ):
            res = email_request_password_reset(
                RequestPasswordResetRequest(email="missing@example.com")
            )
        self.assertTrue(res.ok)
        self.assertIn("If an account exists", res.message)

    def test_sends_reset_for_existing_account(self) -> None:
        with (
            patch(
                "app.services.profile_login_credentials.resolve_password_reset_target",
                return_value={"profile_id": "prof-1", "email": "alex@example.com"},
            ),
            patch(
                "app.services.supabase_db.get_profile_by_id",
                return_value=PROFILE,
            ),
            patch("app.services.supabase_db.stamp_profile_password_reset") as stamp,
            patch(
                "app.services.jwt_auth.create_password_reset_token",
                return_value="reset-token",
            ) as create_token,
            patch(
                "app.services.athlete_emails.send_password_reset_email",
                return_value=True,
            ) as send_mail,
        ):
            res = email_request_password_reset(
                RequestPasswordResetRequest(email="alex@example.com")
            )
        stamp.assert_called_once_with("prof-1")
        create_token.assert_called_once_with(
            subject="prof-1",
            email="alex@example.com",
        )
        send_mail.assert_called_once()
        self.assertTrue(res.ok)

    def test_username_without_at_resolves_via_username(self) -> None:
        with (
            patch(
                "app.services.profile_login_credentials.resolve_password_reset_target",
                return_value={"profile_id": "prof-1", "email": "alex@example.com"},
            ) as resolve,
            patch(
                "app.services.supabase_db.get_profile_by_id",
                return_value=PROFILE,
            ),
            patch("app.services.supabase_db.stamp_profile_password_reset"),
            patch(
                "app.services.jwt_auth.create_password_reset_token",
                return_value="reset-token",
            ),
            patch(
                "app.services.athlete_emails.send_password_reset_email",
                return_value=True,
            ),
        ):
            res = email_request_password_reset(
                RequestPasswordResetRequest(email="nwest01")
            )
        resolve.assert_called_once_with(email=None, username="nwest01")
        self.assertTrue(res.ok)


class ResetPasswordTests(unittest.TestCase):
    def test_resets_password_and_signs_in(self) -> None:
        updated = {**PROFILE, "password_set_at": "2026-07-05T01:00:00+00:00"}
        with (
            patch(
                "app.services.jwt_auth.decode_password_reset_token",
                return_value={"sub": "prof-1", "email": "alex@example.com"},
            ),
            patch(
                "app.services.supabase_db.profile_password_reset_is_active",
                return_value=True,
            ),
            patch(
                "app.services.supabase_db.get_profile_by_id",
                return_value=PROFILE,
            ),
            patch(
                "app.services.profile_login_credentials.profile_owns_reset_email",
                return_value=True,
            ),
            patch(
                "app.services.supabase_db.set_profile_password",
                return_value=updated,
            ) as set_password,
            patch(
                "app.services.jwt_auth.create_access_token",
                return_value="token-123",
            ),
        ):
            res = email_reset_password(
                ResetPasswordRequest(
                    token="reset-token-long-enough",
                    password="newsecret1",
                )
            )
        set_password.assert_called_once_with("prof-1", "newsecret1")
        self.assertEqual(res.message, "Password updated.")
        self.assertEqual(res.access_token, "token-123")

    def test_rejects_expired_reset_stamp(self) -> None:
        with (
            patch(
                "app.services.jwt_auth.decode_password_reset_token",
                return_value={"sub": "prof-1", "email": "alex@example.com"},
            ),
            patch(
                "app.services.supabase_db.profile_password_reset_is_active",
                return_value=False,
            ),
        ):
            with self.assertRaises(HTTPException) as raised:
                email_reset_password(
                    ResetPasswordRequest(
                        token="reset-token-long-enough",
                        password="newsecret1",
                    )
                )
        self.assertEqual(raised.exception.status_code, 400)


if __name__ == "__main__":
    unittest.main()
