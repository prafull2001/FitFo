import unittest
from unittest.mock import AsyncMock, patch

from app.services import instagram_lookup


class NormalizeInstagramUsernameTests(unittest.TestCase):
    def test_strips_url_and_at(self) -> None:
        self.assertEqual(
            instagram_lookup.normalize_instagram_username(
                "https://www.instagram.com/NunoLiftz/?hl=en"
            ),
            "nunoliftz",
        )

    def test_leaves_inner_spaces(self) -> None:
        username = instagram_lookup.normalize_instagram_username("bad handle")
        self.assertEqual(username, "bad handle")


class LookupInstagramUsernameTests(unittest.IsolatedAsyncioTestCase):
    async def test_invalid_format(self) -> None:
        result = await instagram_lookup.lookup_instagram_username("bad handle!")
        self.assertEqual(result["status"], "invalid")
        self.assertEqual(result["reason"], "invalid_format")

    async def test_account_not_found(self) -> None:
        with patch(
            "app.services.instagram_lookup.instagram_profiles_db.get_cached_profile",
            return_value=None,
        ), patch(
            "app.services.instagram_lookup.coaching_social.fetch_instagram_profile_apify",
            new=AsyncMock(
                return_value={
                    "found": False,
                    "reason": "no_results",
                    "handle": "nunoasdfasdf",
                }
            ),
        ):
            result = await instagram_lookup.lookup_instagram_username("nunoasdfasdf")
        self.assertEqual(result["status"], "invalid")
        self.assertEqual(result["reason"], "account_not_found")

    async def test_valid_live_lookup(self) -> None:
        with patch(
            "app.services.instagram_lookup.instagram_profiles_db.get_cached_profile",
            return_value=None,
        ), patch(
            "app.services.instagram_lookup.coaching_social.fetch_instagram_profile_apify",
            new=AsyncMock(
                return_value={
                    "found": True,
                    "handle": "nunoliftz",
                    "name": "Nuno",
                    "avatar_url": "https://cdn.example/avatar.jpg",
                    "bio": "Coach",
                    "followers": 500000,
                    "following_count": 300,
                    "posts_count": 120,
                    "is_private": False,
                    "is_verified_on_instagram": False,
                    "raw": {"username": "nunoliftz"},
                }
            ),
        ), patch(
            "app.services.instagram_lookup.instagram_profiles_db.upsert_profile",
            return_value={
                "username": "nunoliftz",
                "display_name": "Nuno",
                "profile_picture_url": "https://cdn.example/avatar.jpg",
                "followers_count": 500000,
                "following_count": 300,
                "posts_count": 120,
                "bio": "Coach",
                "is_private": False,
                "is_verified_on_instagram": False,
            },
        ):
            result = await instagram_lookup.lookup_instagram_username("@nunoliftz")
        self.assertEqual(result["status"], "valid")
        self.assertEqual(result["display_name"], "Nuno")
        self.assertEqual(result["followers_count"], 500000)
        self.assertEqual(result["source"], "live")

    async def test_unavailable_on_provider_failure(self) -> None:
        with patch(
            "app.services.instagram_lookup.instagram_profiles_db.get_cached_profile",
            return_value=None,
        ), patch(
            "app.services.instagram_lookup.coaching_social.fetch_instagram_profile_apify",
            new=AsyncMock(return_value={"found": False, "reason": "timeout"}),
        ):
            result = await instagram_lookup.lookup_instagram_username("nunoliftz")
        self.assertEqual(result["status"], "unavailable")
        self.assertEqual(result["reason"], "lookup_failed")


if __name__ == "__main__":
    unittest.main()
