"""Apple Sign In must link to an existing account by verified email instead of
minting a duplicate — regression test for the duplicate-account bug where users
who first signed up with phone/email/Google got a second account on first Apple
sign-in."""

import unittest
from unittest.mock import patch

from fastapi import HTTPException

from app.routers.auth import apple_sign_in
from app.schemas.auth import AppleSignInRequest


EXISTING = {
    "id": "prof-1",
    "phone": "+15551230000",
    "email": "me@example.com",
    "apple_user_id": None,
    "google_user_id": None,
    "full_name": "Test User",
}


class AppleSignInLinkingTests(unittest.TestCase):
    def test_links_to_existing_account_by_verified_email(self) -> None:
        linked = {**EXISTING, "apple_user_id": "a-sub"}
        with (
            patch(
                "app.services.apple_auth.verify_identity_token",
                return_value={
                    "sub": "a-sub",
                    "email": "Me@Example.com",
                    "email_verified": True,
                },
            ),
            patch(
                "app.services.supabase_db.get_profile_by_apple_user_id",
                return_value=None,
            ),
            patch(
                "app.services.supabase_db.get_profile_by_email",
                return_value=EXISTING,
            ) as by_email,
            patch(
                "app.services.supabase_db.attach_apple_user_id",
                return_value=linked,
            ) as attach,
            patch(
                "app.services.supabase_db.update_profile_apple_fields",
                return_value=linked,
            ),
            patch(
                "app.services.supabase_db.create_profile_with_apple",
            ) as create,
            patch("app.routers.auth.jwt_auth.create_access_token", return_value="tok"),
            patch("app.routers.auth.embed_fitfo_pro_bypass", side_effect=lambda p: p),
        ):
            res = apple_sign_in(AppleSignInRequest(identity_token="tok"))

        # Looked up by the lowercased, Apple-verified email and linked in place.
        by_email.assert_called_once_with("me@example.com")
        attach.assert_called_once()
        create.assert_not_called()
        self.assertTrue(res.ok)
        self.assertEqual(res.profile.id, "prof-1")
        self.assertEqual(res.message, "Welcome back.")

    def test_conflict_when_email_owned_by_a_different_apple_id(self) -> None:
        other = {**EXISTING, "apple_user_id": "other-sub"}
        with (
            patch(
                "app.services.apple_auth.verify_identity_token",
                return_value={
                    "sub": "a-sub",
                    "email": "me@example.com",
                    "email_verified": True,
                },
            ),
            patch(
                "app.services.supabase_db.get_profile_by_apple_user_id",
                return_value=None,
            ),
            patch(
                "app.services.supabase_db.get_profile_by_email",
                return_value=other,
            ),
            patch(
                "app.services.supabase_db.create_profile_with_apple",
            ) as create,
        ):
            with self.assertRaises(HTTPException) as raised:
                apple_sign_in(AppleSignInRequest(identity_token="tok"))

        self.assertEqual(raised.exception.status_code, 409)
        create.assert_not_called()

    def test_creates_when_no_existing_account(self) -> None:
        created = {**EXISTING, "id": "new-1", "apple_user_id": "a-sub"}
        with (
            patch(
                "app.services.apple_auth.verify_identity_token",
                return_value={
                    "sub": "a-sub",
                    "email": "new@example.com",
                    "email_verified": True,
                },
            ),
            patch(
                "app.services.supabase_db.get_profile_by_apple_user_id",
                return_value=None,
            ),
            patch(
                "app.services.supabase_db.get_profile_by_email",
                return_value=None,
            ),
            patch(
                "app.services.supabase_db.create_profile_with_apple",
                return_value=created,
            ) as create,
            patch("app.routers.auth._maybe_send_signup_confirmation_email"),
            patch("app.routers.auth._capture_account_created"),
            patch("app.routers.auth.jwt_auth.create_access_token", return_value="tok"),
            patch("app.routers.auth.embed_fitfo_pro_bypass", side_effect=lambda p: p),
        ):
            res = apple_sign_in(AppleSignInRequest(identity_token="tok"))

        create.assert_called_once()
        self.assertEqual(res.profile.id, "new-1")
        self.assertEqual(res.message, "Account created.")

    def test_returning_apple_user_matches_by_sub(self) -> None:
        existing_apple = {**EXISTING, "apple_user_id": "a-sub"}
        with (
            patch(
                "app.services.apple_auth.verify_identity_token",
                return_value={"sub": "a-sub"},  # no email on later sign-ins
            ),
            patch(
                "app.services.supabase_db.get_profile_by_apple_user_id",
                return_value=existing_apple,
            ),
            patch(
                "app.services.supabase_db.update_profile_apple_fields",
                return_value=None,
            ),
            patch(
                "app.services.supabase_db.get_profile_by_email",
            ) as by_email,
            patch(
                "app.services.supabase_db.create_profile_with_apple",
            ) as create,
            patch("app.routers.auth.jwt_auth.create_access_token", return_value="tok"),
            patch("app.routers.auth.embed_fitfo_pro_bypass", side_effect=lambda p: p),
        ):
            res = apple_sign_in(AppleSignInRequest(identity_token="tok"))

        by_email.assert_not_called()
        create.assert_not_called()
        self.assertEqual(res.profile.id, "prof-1")
        self.assertEqual(res.message, "Welcome back.")


if __name__ == "__main__":
    unittest.main()
