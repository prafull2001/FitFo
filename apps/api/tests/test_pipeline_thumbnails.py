from __future__ import annotations

import unittest
from unittest.mock import AsyncMock, MagicMock, patch

from app.services import creator_pipeline, pipeline_db


class AttachThumbnailUrlsTests(unittest.TestCase):
    def test_swaps_cdn_url_for_signed_storage_url(self) -> None:
        items = [
            {"id": "item-1", "thumbnail_url": "https://cdn.example/expired.jpg"},
            {"id": "item-2", "thumbnail_url": "https://cdn.example/other.jpg"},
        ]
        with (
            patch(
                "app.services.pipeline_db.list_thumbnail_assets_for_items",
                return_value={"item-1": "pipeline/item-1/thumbnail.jpg"},
            ),
            patch(
                "app.services.pipeline_db.create_signed_download_url_for_path",
                return_value="https://storage.example/signed.jpg",
            ),
        ):
            out = pipeline_db.attach_thumbnail_urls(items)

        self.assertEqual(
            out[0]["thumbnail_url"], "https://storage.example/signed.jpg"
        )
        self.assertEqual(
            out[1]["thumbnail_url"], "https://cdn.example/other.jpg"
        )


class PersistContentThumbnailTests(unittest.IsolatedAsyncioTestCase):
    async def test_downloads_and_uploads_thumbnail(self) -> None:
        response = MagicMock()
        response.raise_for_status = MagicMock()
        response.content = b"\xff\xd8" + b"x" * 200
        response.headers = {"content-type": "image/jpeg"}

        client = MagicMock()
        client.get = AsyncMock(return_value=response)
        client.__aenter__ = AsyncMock(return_value=client)
        client.__aexit__ = AsyncMock(return_value=None)

        with (
            patch(
                "app.services.creator_pipeline.httpx.AsyncClient",
                return_value=client,
            ),
            patch(
                "app.services.creator_pipeline.upload_bytes_to_storage"
            ) as upload,
            patch(
                "app.services.creator_pipeline.pipeline_db.upsert_thumbnail_asset"
            ) as upsert_asset,
        ):
            ok = await creator_pipeline.persist_content_thumbnail(
                "item-1", "https://cdn.example/cover.jpg"
            )

        self.assertTrue(ok)
        upload.assert_called_once()
        upsert_asset.assert_called_once_with(
            content_item_id="item-1",
            storage_path="pipeline/item-1/thumbnail.jpg",
            source_url="https://cdn.example/cover.jpg",
            byte_size=len(response.content),
        )
