"""Announcement draft payloads: up to 3 videos, never auto-published."""

from __future__ import annotations

import asyncio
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

    def test_normalize_legacy_single_draft(self):
        legacy = {
            "published": False,
            "creator_page": {"component": "CreatorPageAnnouncement"},
            "chat_announcement": {"component": "ChatAnnouncement"},
            "generated_at": "2026-01-01T00:00:00+00:00",
        }
        pack = announce.normalize_announce_pack(legacy)
        self.assertEqual(len(pack["items"]), 1)
        self.assertEqual(pack["items"][0]["creator_page"]["component"], "CreatorPageAnnouncement")

    def test_merge_caps_at_three(self):
        existing = [
            {
                "generated_at": f"2026-01-0{i}T00:00:00+00:00",
                "source_video": {"video_id": str(i), "scraped_at": f"2026-01-0{i}T00:00:00+00:00"},
                "creator_page": {},
            }
            for i in range(1, 4)
        ]
        incoming = [
            {
                "generated_at": "2026-01-04T00:00:00+00:00",
                "source_video": {"video_id": "4", "scraped_at": "2026-01-04T00:00:00+00:00"},
                "creator_page": {},
            }
        ]
        merged = announce._merge_items(existing, incoming)
        self.assertEqual(len(merged), 3)
        self.assertEqual(merged[0]["source_video"]["video_id"], "4")

    def test_generate_persists_pack_published_false(self):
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
            announce,
            "_scraped_rows",
            return_value=[
                {
                    "url": "https://www.tiktok.com/@j/video/9",
                    "video_id": "vid-9",
                    "scraped_at": "2026-01-01T00:00:00+00:00",
                }
            ],
        ), patch.object(
            announce, "_load_video_material", side_effect=fake_material
        ), patch.object(
            announce.llm_json, "chat_json", side_effect=fake_llm
        ), patch.object(
            announce, "_load_blob", return_value={"urls": {}}
        ), patch.object(
            announce,
            "_persist_blob",
            side_effect=lambda cid, blob, handle=None: saved.update(blob),
        ):
            draft = asyncio.run(
                announce.generate_announce_drafts(coach_id="c1", handle="j")
            )

        self.assertFalse(draft["published"])
        self.assertIn("creator_page", draft)
        self.assertIn("chat_announcement", draft)
        pack = saved["announce_drafts"]
        self.assertIn("items", pack)
        self.assertEqual(len(pack["items"]), 1)
        self.assertEqual(pack["items"][0]["published"], False)
        self.assertEqual(pack["status"], "idle")


if __name__ == "__main__":
    unittest.main()
