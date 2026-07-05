"""Username + password athlete auth."""

import unittest
from unittest.mock import patch

from fastapi import HTTPException

from app.routers.auth import password_login, password_signup
from app.schemas.auth import PasswordLoginRequest, PasswordSignupRequest

PROFILE = {
    "id": "prof-1",
    "full_name": "Alex Rivera",
    "username": "alexrivera",
    "phone": None,
    "email": None,
    "password_set_at": "2026-07-05T00:00:00+00:00",
}


class PasswordSignupTests(unittest.TestCase):
    def test_creates_account(self) -> None:
        with (
            patch(
                "app.services.supabase_db.create_profile_with_password",
                return_value=PROFILE,
            ) as create,
            patch(
                "app.services.jwt_auth.create_access_token",
                return_value="token-123",
            ),
        ):
            res = password_signup(
                PasswordSignupRequest(
                    full_name="Alex Rivera",
                    username="alexrivera",
                    password="secret123",
                )
            )
        create.assert_called_once_with(
            full_name="Alex Rivera",
            username="alexrivera",
            password="secret123",
        )
        self.assertTrue(res.ok)
        self.assertEqual(res.message, "Account created.")
        self.assertEqual(res.access_token, "token-123")

    def test_rejects_short_password(self) -> None:
        with self.assertRaises(HTTPException) as raised:
            password_signup(
                PasswordSignupRequest.model_construct(
                    full_name="Alex Rivera",
                    username="alexrivera",
                    password="abc",
                )
            )
        self.assertEqual(raised.exception.status_code, 400)


class PasswordLoginTests(unittest.TestCase):
    def test_signs_in(self) -> None:
        with (
            patch(
                "app.services.supabase_db.authenticate_profile_by_username",
                return_value=PROFILE,
            ) as auth,
            patch(
                "app.services.jwt_auth.create_access_token",
                return_value="token-123",
            ),
        ):
            res = password_login(
                PasswordLoginRequest(
                    username="alexrivera",
                    password="secret123",
                )
            )
        auth.assert_called_once_with("alexrivera", "secret123")
        self.assertEqual(res.message, "Welcome back.")

    def test_invalid_credentials(self) -> None:
        with patch(
            "app.services.supabase_db.authenticate_profile_by_username",
            return_value=None,
        ):
            with self.assertRaises(HTTPException) as raised:
                password_login(
                    PasswordLoginRequest(
                        username="alexrivera",
                        password="wrong",
                    )
                )
        self.assertEqual(raised.exception.status_code, 401)


if __name__ == "__main__":
    unittest.main()
