from __future__ import annotations

import unittest
from unittest import mock

from app.services import transcribe_only


class ResolveTiktokDownloadUrlTests(unittest.IsolatedAsyncioTestCase):
    async def test_prefers_tikwm(self):
        with mock.patch.object(
            transcribe_only.tikwm,
            "resolve_tiktok_url",
            mock.AsyncMock(return_value={"data": {"play": "https://cdn.example/a.mp4"}}),
        ), mock.patch.object(
            transcribe_only.apify_tiktok, "fetch_post", mock.AsyncMock()
        ) as apify:
            url = await transcribe_only._resolve_tiktok_download_url(
                "https://www.tiktok.com/@x/video/1"
            )
        self.assertEqual(url, "https://cdn.example/a.mp4")
        apify.assert_not_awaited()

    async def test_falls_back_to_apify(self):
        with mock.patch.object(
            transcribe_only.tikwm,
            "resolve_tiktok_url",
            mock.AsyncMock(side_effect=transcribe_only.tikwm.TikWMError("down")),
        ), mock.patch.object(
            transcribe_only.apify_tiktok,
            "fetch_post",
            mock.AsyncMock(return_value={"mediaUrls": ["https://cdn.example/b.mp4"]}),
        ):
            url = await transcribe_only._resolve_tiktok_download_url(
                "https://www.tiktok.com/@x/video/1"
            )
        self.assertEqual(url, "https://cdn.example/b.mp4")


if __name__ == "__main__":
    unittest.main()
