from __future__ import annotations

import asyncio
import unittest
from unittest.mock import AsyncMock, patch

from app.services import corpus_pipeline


class DiscoverCreatorTests(unittest.IsolatedAsyncioTestCase):
    async def test_discover_upserts_one_source_per_video_with_url(self) -> None:
        items = [
            {
                "id": "7400000000000000001",
                "webVideoUrl": "https://www.tiktok.com/@jacoboestreichercoaching/video/7400000000000000001",
                "text": "Push day breakdown",
                "authorMeta": {"name": "jacoboestreichercoaching"},
            },
            {
                # Missing video URL — should be skipped.
                "id": "7400000000000000002",
                "text": "Broken row",
            },
            {
                "id": "7400000000000000003",
                "webVideoUrl": "https://www.tiktok.com/@jacoboestreichercoaching/video/7400000000000000003",
                "text": "Pull day",
                "authorMeta": {"name": "jacoboestreichercoaching"},
            },
        ]
        creator = {"id": "creator-uuid", "handle": "jacoboestreichercoaching"}
        upsert_calls: list[dict] = []

        def _fake_upsert_source(**kwargs):
            upsert_calls.append(kwargs)
            return {
                "id": f"source-{len(upsert_calls)}",
                "processed_status": "pending",
                "transcript": None,
                "created_at": "2026-04-28T00:00:00Z",
                "updated_at": "2026-04-28T00:00:00Z",
            }

        with (
            patch("app.services.corpus_pipeline.corpus_db.upsert_creator", return_value=creator),
            patch(
                "app.services.corpus_pipeline.apify_tiktok_profile.fetch_profile_videos",
                new=AsyncMock(return_value=items),
            ),
            patch(
                "app.services.corpus_pipeline.corpus_db.upsert_content_source",
                side_effect=_fake_upsert_source,
            ),
        ):
            result = await corpus_pipeline.discover_creator(
                "jacoboestreichercoaching", results_per_page=10
            )

        self.assertEqual(result.discovered, 3)
        self.assertEqual(result.skipped_no_url, 1)
        self.assertEqual(len(upsert_calls), 2)
        for call in upsert_calls:
            self.assertEqual(call["platform"], "tiktok")
            self.assertEqual(call["creator_id"], "creator-uuid")


class DiscoverCreatorByIdTests(unittest.IsolatedAsyncioTestCase):
    async def test_scrapes_tiktok_from_row_and_keeps_creator_id(self) -> None:
        # Coach-linked creator row: FitFo handle differs from the TikTok handle.
        creator = {
            "id": "creator-uuid",
            "handle": "jacob",
            "social_links": {"tiktok": "https://www.tiktok.com/@jacoboestreichercoaching"},
        }
        items = [
            {
                "id": "7400000000000000001",
                "webVideoUrl": "https://www.tiktok.com/@jacoboestreichercoaching/video/7400000000000000001",
                "text": "Push day",
                "authorMeta": {"name": "jacoboestreichercoaching"},
            }
        ]
        fetch = AsyncMock(return_value=items)
        upsert_calls: list[dict] = []

        def _fake_upsert_source(**kwargs):
            upsert_calls.append(kwargs)
            return {
                "id": "source-1",
                "processed_status": "pending",
                "transcript": None,
                "created_at": "2026-04-28T00:00:00Z",
                "updated_at": "2026-04-28T00:00:00Z",
            }

        with (
            patch(
                "app.services.corpus_pipeline.corpus_db.get_creator_by_id",
                return_value=creator,
            ),
            patch(
                "app.services.corpus_pipeline.corpus_db.upsert_creator",
                side_effect=AssertionError("by-id ingest must not mint a creator"),
            ),
            patch(
                "app.services.corpus_pipeline.apify_tiktok_profile.fetch_profile_videos",
                new=fetch,
            ),
            patch(
                "app.services.corpus_pipeline.corpus_db.upsert_content_source",
                side_effect=_fake_upsert_source,
            ),
        ):
            result = await corpus_pipeline.discover_creator_by_id(
                "creator-uuid", results_per_page=10
            )

        # Crawled the real TikTok handle, not the FitFo slug.
        fetch.assert_awaited_once()
        self.assertEqual(fetch.await_args.args[0], "jacoboestreichercoaching")
        self.assertEqual(result.creator_id, "creator-uuid")
        self.assertEqual(upsert_calls[0]["creator_id"], "creator-uuid")

    async def test_raises_when_creator_missing(self) -> None:
        with patch(
            "app.services.corpus_pipeline.corpus_db.get_creator_by_id",
            return_value=None,
        ):
            with self.assertRaises(ValueError):
                await corpus_pipeline.discover_creator_by_id("nope")

    async def test_scrapes_instagram_reels_from_row(self) -> None:
        creator = {
            "id": "creator-uuid",
            "handle": "coach",
            "social_links": {"instagram": "https://www.instagram.com/cristianlagerfit/"},
        }
        items = [
            {
                "type": "Video",
                "shortCode": "ABC123",
                "url": "https://www.instagram.com/reel/ABC123/",
                "caption": "Leg day tips",
            },
            {
                "type": "Image",
                "shortCode": "DEF456",
                "url": "https://www.instagram.com/p/DEF456/",
            },
        ]
        fetch = AsyncMock(return_value=items)
        upsert_calls: list[dict] = []

        def _fake_upsert_source(**kwargs):
            upsert_calls.append(kwargs)
            return {
                "id": f"source-{len(upsert_calls)}",
                "processed_status": "pending",
                "transcript": None,
                "created_at": "2026-04-28T00:00:00Z",
                "updated_at": "2026-04-28T00:00:00Z",
            }

        with (
            patch(
                "app.services.corpus_pipeline.corpus_db.get_creator_by_id",
                return_value=creator,
            ),
            patch(
                "app.services.corpus_pipeline.apify_instagram_profile.fetch_profile_posts",
                new=fetch,
            ),
            patch(
                "app.services.corpus_pipeline.corpus_db.upsert_content_source",
                side_effect=_fake_upsert_source,
            ),
        ):
            result = await corpus_pipeline.discover_creator_by_id(
                "creator-uuid", platform="instagram", results_per_page=10
            )

        fetch.assert_awaited_once()
        self.assertEqual(fetch.await_args.args[0], "cristianlagerfit")
        self.assertEqual(result.creator_id, "creator-uuid")
        self.assertEqual(len(upsert_calls), 1)
        self.assertEqual(upsert_calls[0]["platform"], "instagram")


class TranscribePendingTests(unittest.IsolatedAsyncioTestCase):
    async def test_marks_source_failed_when_transcribe_only_raises(self) -> None:
        sources = [
            {"id": "src-1", "original_url": "https://tiktok.com/x/1"},
            {"id": "src-2", "original_url": "https://tiktok.com/x/2"},
        ]
        async def _fake_transcribe(url: str):
            if url.endswith("/2"):
                raise RuntimeError("network blew up")
            from app.services.transcribe_only import TranscriptResult

            return TranscriptResult(
                text="hello",
                language="en",
                model="gpt-4o-mini-transcribe",
                audio_state="audio_present",
            )

        update_calls: list[dict] = []

        def _fake_update(source_id: str, **kwargs):
            update_calls.append({"id": source_id, **kwargs})
            return {"id": source_id, **kwargs}

        with (
            patch(
                "app.services.corpus_pipeline.corpus_db.list_content_sources",
                return_value=sources,
            ),
            patch(
                "app.services.corpus_pipeline.transcribe_only.transcribe_tiktok_url",
                side_effect=_fake_transcribe,
            ),
            patch(
                "app.services.corpus_pipeline.corpus_db.update_content_source",
                side_effect=_fake_update,
            ),
        ):
            result = await corpus_pipeline.transcribe_pending(limit=10, concurrency=2)

        self.assertEqual(result.processed, 2)
        self.assertEqual(result.audio_present, 1)
        self.assertEqual(result.failed, 1)
        # Each source should have at least 2 update calls: status->transcribing,
        # then either status->transcribed or status->failed.
        statuses = [c.get("processed_status") for c in update_calls if "processed_status" in c]
        self.assertIn("transcribing", statuses)
        self.assertIn("transcribed", statuses)
        self.assertIn("failed", statuses)


if __name__ == "__main__":
    unittest.main()
