"""Email + password athlete auth."""

import unittest
from unittest.mock import patch

from fastapi import HTTPException

from app.routers.auth import email_login, email_signup
from app.schemas.auth import EmailLoginRequest, EmailSignupRequest

PROFILE = {
    "id": "prof-1",
    "full_name": "Alex Rivera",
    "username": None,
    "phone": None,
    "email": "alex@example.com",
    "password_set_at": "2026-07-05T00:00:00+00:00",
}


class EmailSignupTests(unittest.TestCase):
    def test_creates_account(self) -> None:
        with (
            patch(
                "app.services.supabase_db.create_profile_with_email_password",
                return_value=PROFILE,
            ) as create,
            patch(
                "app.services.jwt_auth.create_access_token",
                return_value="token-123",
            ),
            patch("app.routers.auth._maybe_send_signup_confirmation_email") as send_mail,
        ):
            res = email_signup(
                EmailSignupRequest(
                    full_name="Alex Rivera",
                    email="alex@example.com",
                    password="secret123",
                )
            )
        create.assert_called_once_with(
            full_name="Alex Rivera",
            email="alex@example.com",
            password="secret123",
        )
        send_mail.assert_called_once_with(PROFILE)
        self.assertTrue(res.ok)
        self.assertEqual(res.message, "Account created.")
        self.assertEqual(res.access_token, "token-123")

    def test_rejects_duplicate_email(self) -> None:
        from app.services import supabase_db

        with patch(
            "app.services.supabase_db.create_profile_with_email_password",
            side_effect=supabase_db.EmailInUseError("email_in_use"),
        ):
            with self.assertRaises(HTTPException) as raised:
                email_signup(
                    EmailSignupRequest(
                        full_name="Alex Rivera",
                        email="alex@example.com",
                        password="secret123",
                    )
                )
        self.assertEqual(raised.exception.status_code, 409)


class EmailLoginTests(unittest.TestCase):
    def test_signs_in(self) -> None:
        with (
            patch(
                "app.services.supabase_db.authenticate_profile_by_email",
                return_value=PROFILE,
            ) as auth,
            patch(
                "app.services.jwt_auth.create_access_token",
                return_value="token-123",
            ),
        ):
            res = email_login(
                EmailLoginRequest(
                    email="alex@example.com",
                    password="secret123",
                )
            )
        auth.assert_called_once_with("alex@example.com", "secret123")
        self.assertEqual(res.message, "Welcome back.")

    def test_rejects_bad_credentials(self) -> None:
        with patch(
            "app.services.supabase_db.authenticate_profile_by_email",
            return_value=None,
        ):
            with self.assertRaises(HTTPException) as raised:
                email_login(
                    EmailLoginRequest(
                        email="alex@example.com",
                        password="wrong",
                    )
                )
        self.assertEqual(raised.exception.status_code, 401)


if __name__ == "__main__":
    unittest.main()
