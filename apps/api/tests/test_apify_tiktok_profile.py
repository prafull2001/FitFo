from __future__ import annotations

import unittest
from unittest import mock

from app.services import apify_tiktok_profile as profile


class ProfileScrapeConfigTests(unittest.TestCase):
    def test_small_fetch_uses_short_timeout(self):
        self.assertEqual(profile._default_timeout_sec(10), 90.0)
        self.assertEqual(profile._default_timeout_sec(40), 150.0)
        self.assertEqual(profile._default_timeout_sec(100), 240.0)

    def test_defaults_to_profile_actor(self):
        with mock.patch.dict("os.environ", {"APIFY_TIKTOK_PROFILE_ACTOR_ID": ""}, clear=False):
            self.assertIn("tiktok-profile-scraper", profile._actor_id())


class FetchProfileVideosTests(unittest.IsolatedAsyncioTestCase):
    async def test_passes_max_items_and_caps_results(self):
        fake_resp = mock.Mock()
        fake_resp.status_code = 200
        fake_resp.json.return_value = [
            {"id": str(i), "webVideoUrl": f"https://tiktok.com/@x/video/{i}", "text": f"c{i}"}
            for i in range(20)
        ]

        fake_client = mock.AsyncMock()
        fake_client.__aenter__.return_value = fake_client
        fake_client.post.return_value = fake_resp

        with mock.patch.object(profile, "_apify_token", return_value="tok"), mock.patch(
            "app.services.apify_tiktok_profile.httpx.AsyncClient", return_value=fake_client
        ):
            items = await profile.fetch_profile_videos("nunoliftz", results_per_page=10)

        self.assertEqual(len(items), 10)
        kwargs = fake_client.post.await_args.kwargs
        self.assertEqual(kwargs["params"]["maxItems"], "10")
        self.assertEqual(kwargs["params"]["memory"], "1024")
        self.assertEqual(kwargs["json"]["resultsPerPage"], 10)
        self.assertFalse(kwargs["json"]["shouldDownloadVideos"])


if __name__ == "__main__":
    unittest.main()
