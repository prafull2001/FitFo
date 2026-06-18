from __future__ import annotations

import unittest

from app.services import apify_tiktok


class PickDownloadUrlTests(unittest.TestCase):
    def test_prefers_media_urls(self) -> None:
        item = {
            "mediaUrls": ["https://cdn.example.com/video.mp4"],
            "videoMeta": {"downloadAddr": "https://cdn.example.com/other.mp4"},
        }
        self.assertEqual(
            apify_tiktok.pick_download_url(item),
            "https://cdn.example.com/video.mp4",
        )

    def test_falls_back_to_video_meta(self) -> None:
        item = {
            "mediaUrls": [],
            "videoMeta": {"downloadAddr": "https://cdn.example.com/from-meta.mp4"},
        }
        self.assertEqual(
            apify_tiktok.pick_download_url(item),
            "https://cdn.example.com/from-meta.mp4",
        )

    def test_slideshow_raises(self) -> None:
        with self.assertRaises(apify_tiktok.ApifyTiktokError):
            apify_tiktok.pick_download_url({"isSlideshow": True, "mediaUrls": []})


if __name__ == "__main__":
    unittest.main()
