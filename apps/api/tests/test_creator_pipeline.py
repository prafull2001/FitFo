from __future__ import annotations

import unittest
from unittest.mock import AsyncMock, patch

from app.services import creator_pipeline


class MapItemFieldsTests(unittest.TestCase):
    def test_maps_apify_profile_item_to_content_columns(self) -> None:
        item = {
            "id": "7400000000000000001",
            "text": "Upper chest day",
            "createTime": 1_700_000_000,
            "playCount": 120000,
            "diggCount": 9000,
            "commentCount": 120,
            "shareCount": 45,
            "collectCount": 300,
            "hashtags": [{"name": "Chest"}, {"name": "#gym"}, "chest"],
            "musicMeta": {"musicName": "Song", "musicAuthor": "Artist"},
            "videoMeta": {"coverUrl": "https://cdn/cover.jpg"},
        }
        fields = creator_pipeline._map_item_fields(item, "https://tiktok.com/v/1")

        self.assertEqual(fields["url"], "https://tiktok.com/v/1")
        self.assertEqual(fields["caption"], "Upper chest day")
        self.assertEqual(fields["view_count"], 120000)
        self.assertEqual(fields["like_count"], 9000)
        self.assertEqual(fields["favorite_count"], 300)
        self.assertEqual(fields["thumbnail_url"], "https://cdn/cover.jpg")
        # Hashtags are normalized + de-duped.
        self.assertEqual(fields["hashtags"], ["chest", "gym"])
        self.assertEqual(fields["music_metadata"]["musicName"], "Song")
        self.assertTrue(fields["posted_at"].startswith("2023-11-"))


class SyncScrapeOnlyTests(unittest.IsolatedAsyncioTestCase):
    async def test_sync_scrapes_without_processing(self) -> None:
        """Scrape-only: videos are upserted but never queued/processed."""
        source = {
            "id": "source-1",
            "creator_id": "creator-1",
            "source_value": "@jessefitness",
            "platform": "tiktok",
        }
        run = {"id": "run-1", "mode": "recent"}
        items = [
            {"id": "v1", "webVideoUrl": "https://tiktok.com/v/1", "text": "a"},
            {"id": "v2", "webVideoUrl": "https://tiktok.com/v/2", "text": "b"},
            {"id": "v3", "text": "no url but has id"},
        ]

        upserted: list[str] = []

        def _fake_upsert(**kwargs):
            external_id = kwargs["external_id"]
            upserted.append(external_id)
            is_new = external_id in ("v1", "v3")
            return {"id": f"row-{external_id}"}, is_new

        enqueue = AsyncMock()
        process = AsyncMock()

        with (
            patch(
                "app.services.creator_pipeline.pipeline_db.get_source",
                return_value=source,
            ),
            patch(
                "app.services.creator_pipeline.pipeline_db.get_sync_run",
                return_value=run,
            ),
            patch("app.services.creator_pipeline.pipeline_db.update_sync_run"),
            patch("app.services.creator_pipeline.pipeline_db.mark_source_synced"),
            patch(
                "app.services.creator_pipeline._persist_item_thumbnail_after_upsert",
                new=AsyncMock(return_value=False),
            ),
            patch(
                "app.services.creator_pipeline.apify_tiktok_profile.fetch_profile_videos",
                new=AsyncMock(return_value=items),
            ),
            patch(
                "app.services.creator_pipeline.pipeline_db.upsert_content_item",
                side_effect=_fake_upsert,
            ),
            patch(
                "app.services.creator_pipeline.process_content_item", new=process
            ),
            patch(
                "app.services.job_queue.enqueue_process_content_item", new=enqueue
            ),
        ):
            await creator_pipeline.sync_tiktok_creator_source("source-1", "run-1")

        # All videos with an id are upserted (ingested) ...
        self.assertEqual(sorted(upserted), ["v1", "v2", "v3"])
        # ... but none are processed or queued (scrape-only).
        process.assert_not_awaited()
        enqueue.assert_not_called()


if __name__ == "__main__":
    unittest.main()
