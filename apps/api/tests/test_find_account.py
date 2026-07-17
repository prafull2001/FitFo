"""Find-account recovery lookup."""

import unittest
from unittest.mock import patch

from app.services import find_account


PROFILE = {
    "id": "prof-1",
    "full_name": "Alex Rivera",
    "username": "alexr",
    "phone": "+15551234567",
    "email": "alex@example.com",
    "password_set_at": "2026-07-05T00:00:00+00:00",
    "apple_user_id": "apple.sub.1",
    "google_user_id": None,
    "avatar_url": None,
}


class FindAccountHelpersTests(unittest.TestCase):
    def test_mask_email(self) -> None:
        self.assertEqual(find_account.mask_email("alex@example.com"), "a***x@example.com")

    def test_mask_phone(self) -> None:
        self.assertEqual(find_account.mask_phone("+15551234567"), "••••4567")

    def test_detect_channel(self) -> None:
        self.assertEqual(find_account.detect_channel("you@fitfo.app"), "email")
        self.assertEqual(find_account.detect_channel("@alexr"), "username")
        self.assertEqual(find_account.detect_channel("+1 555 123 4567"), "phone")
        self.assertEqual(find_account.detect_channel("Alex Rivera"), "name")


class FindAccountLookupTests(unittest.TestCase):
    def test_username_match_returns_paths(self) -> None:
        with (
            patch(
                "app.services.supabase_db.resolve_profile_id_by_username_or_alias",
                return_value="prof-1",
            ),
            patch(
                "app.services.supabase_db.get_profile_by_id",
                return_value=PROFILE,
            ),
            patch(
                "app.services.profile_login_credentials.list_login_credentials",
                return_value=[],
            ),
        ):
            result = find_account.find_accounts(query="alexr", channel="username")

        self.assertTrue(result["found"])
        self.assertEqual(len(result["matches"]), 1)
        match = result["matches"][0]
        self.assertEqual(match["username_exact"], "alexr")
        actions = {path["action"] for path in match["paths"]}
        self.assertIn("phone_otp", actions)
        self.assertIn("password_reset", actions)
        self.assertIn("apple", actions)
        self.assertIn("username_password", actions)

    def test_unknown_returns_not_found(self) -> None:
        with (
            patch(
                "app.services.supabase_db.resolve_profile_id_by_username_or_alias",
                return_value=None,
            ),
        ):
            result = find_account.find_accounts(query="nobodyhere", channel="username")
        self.assertFalse(result["found"])
        self.assertEqual(result["matches"], [])


if __name__ == "__main__":
    unittest.main()
