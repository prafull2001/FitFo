"""Announcement draft payloads: two responseBodies, never auto-published."""

from __future__ import annotations

import unittest
from unittest.mock import patch

from app.services import creator_brain_announce as announce


class AnnounceDraftShapeTests(unittest.TestCase):
    def test_fallback_bundle_has_both_components(self):
        bundle = announce._empty_bundle(
            {"url": "https://www.tiktok.com/@x/video/1"}
        )
        self.assertEqual(
            bundle["creator_page"]["component"], "CreatorPageAnnouncement"
        )
        self.assertEqual(bundle["chat_announcement"]["component"], "ChatAnnouncement")
        page = bundle["creator_page"]["responseBody"]
        chat = bundle["chat_announcement"]["responseBody"]
        self.assertEqual(page["kind"], "announcement")
        self.assertEqual(chat["room_type"], "announcement")
        self.assertTrue(page["title"])
        self.assertTrue(chat["content"])
        self.assertIn("https://www.tiktok.com/@x/video/1", page["media_urls"])

    def test_generate_persists_published_false(self):
        saved = {}

        async def fake_material(url, *, handle):
            return {
                "url": url,
                "video_id": "vid-9",
                "caption": "skipping legs is crazy",
                "transcript": "do legs until failure",
                "play_count": 12000,
            }

        async def fake_llm(*_a, **_k):
            return announce._empty_bundle({"url": "https://www.tiktok.com/@j/video/9"})

        with patch.object(
            announce, "_last_scraped_row", return_value={"url": "https://www.tiktok.com/@j/video/9"}
        ), patch.object(
            announce, "_load_video_material", side_effect=fake_material
        ), patch.object(
            announce.llm_json, "chat_json", side_effect=fake_llm
        ), patch.object(
            announce, "_load_blob", return_value={"urls": {}}
        ), patch.object(
            announce, "_persist_blob", side_effect=lambda cid, blob, handle=None: saved.update(blob)
        ):
            import asyncio

            draft = asyncio.run(
                announce.generate_announce_drafts(coach_id="c1", handle="j")
            )

        self.assertFalse(draft["published"])
        self.assertIn("creator_page", draft)
        self.assertIn("chat_announcement", draft)
        self.assertEqual(saved["announce_drafts"]["published"], False)


if __name__ == "__main__":
    unittest.main()
