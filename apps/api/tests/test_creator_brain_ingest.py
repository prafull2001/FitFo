"""Creator Brain ingestion: dedupe, isolation, idempotency, failure handling.

Each test maps to one of the guarantees the design depends on. Where a
guarantee is enforced by Postgres (unique indexes), the fake raises the same
23505 the driver would so the Python-side race handling is actually exercised
rather than assumed.
"""

from __future__ import annotations

import asyncio
import contextlib
import unittest
from typing import Any, Dict, List, Optional
from unittest.mock import patch

from app.services import (
    creator_brain_comments,
    creator_brain_ingest,
    creator_brain_jobs_db as jobs_db,
    creator_brain_retrieval as retrieval,
)
from tests.coaching_fakes import FakeSupabase


CREATOR_A = "11111111-1111-1111-1111-111111111111"
CREATOR_B = "22222222-2222-2222-2222-222222222222"


def _db(**tables: List[Dict[str, Any]]) -> FakeSupabase:
    base: Dict[str, List[Dict[str, Any]]] = {
        "creator_import_jobs": [],
        "content_items": [],
        "content_sources": [],
        "content_chunks": [],
        "content_embeddings": [],
        "creator_audience_comments": [],
        "creator_brain_section_sources": [],
        "coaching_coaches": [],
    }
    base.update(tables)
    return FakeSupabase(base)


class UniqueViolation(Exception):
    """What PostgREST surfaces when a unique index rejects an insert."""

    def __init__(self, constraint: str = "unique constraint") -> None:
        super().__init__(f'duplicate key value violates {constraint} (23505)')


class ConstrainedSupabase(FakeSupabase):
    """FakeSupabase that actually enforces the migration's unique indexes."""

    # Each entry is one unique key. None values mean the partial index does not
    # apply (same as Postgres WHERE col IS NOT NULL).
    UNIQUE_KEYS = {
        "content_items": [
            ("creator_id", "platform", "external_id"),
            ("creator_id", "platform", "canonical_url"),
            ("creator_id", "platform", "media_hash"),
        ],
        "content_sources": [
            ("creator_id", "platform", "platform_video_id"),
        ],
        "creator_audience_comments": [
            ("creator_id", "platform", "external_comment_id"),
        ],
    }

    def table(self, name: str):
        query = super().table(name)
        original_execute = query.execute

        def guarded_execute():
            if query._op == "insert" and name in self.UNIQUE_KEYS:
                key_sets = self.UNIQUE_KEYS[name]
                payloads = (
                    query._payload
                    if isinstance(query._payload, list)
                    else [query._payload]
                )
                for payload in payloads:
                    for keys in key_sets:
                        signature = tuple(payload.get(k) for k in keys)
                        # Partial unique indexes skip NULL identity columns.
                        if any(v is None or v == "" for v in signature):
                            continue
                        for row in self.tables.setdefault(name, []):
                            if tuple(row.get(k) for k in keys) == signature:
                                raise UniqueViolation(f"{name}_{'_'.join(keys)}_uidx")
            # Partial unique index: one non-terminal job per lane.
            if query._op == "insert" and name == "creator_import_jobs":
                payloads = (
                    query._payload
                    if isinstance(query._payload, list)
                    else [query._payload]
                )
                for payload in payloads:
                    for row in self.tables.setdefault(name, []):
                        if (
                            row.get("creator_id") == payload.get("creator_id")
                            and row.get("platform") == payload.get("platform")
                            and row.get("job_type") == payload.get("job_type")
                            and row.get("status") in jobs_db.ACTIVE_JOB_STATUSES
                        ):
                            raise UniqueViolation("creator_import_jobs_one_active_idx")
            return original_execute()

        query.execute = guarded_execute  # type: ignore[method-assign]
        return query


@contextlib.contextmanager
def _wired(db):
    with patch("app.services.creator_brain_jobs_db.get_supabase", return_value=db), patch(
        "app.services.corpus_db.get_supabase", return_value=db
    ), patch("app.services.creator_brain_comments.get_supabase", return_value=db), patch(
        "app.services.creator_brain_retrieval.get_supabase", return_value=db
    ):
        yield


def _video(external_id: str, **extra: Any) -> Dict[str, Any]:
    item = {
        "id": external_id,
        "text": f"caption for {external_id}",
        "webVideoUrl": f"https://tiktok.com/@x/video/{external_id}",
        "playCount": 1000,
        "diggCount": 10,
        "createTimeISO": "2026-07-01T00:00:00+00:00",
    }
    item.update(extra)
    return item


# ── content hash ─────────────────────────────────────────────────────────


class ContentHashTests(unittest.TestCase):
    def test_hash_is_stable_and_creator_scoped(self):
        args = dict(platform="tiktok", external_id="v1", caption="Hello", published_at="2026-07-01")
        a1 = jobs_db.content_hash(creator_id=CREATOR_A, **args)
        a2 = jobs_db.content_hash(creator_id=CREATOR_A, **args)
        b1 = jobs_db.content_hash(creator_id=CREATOR_B, **args)
        self.assertEqual(a1, a2)
        # Same video id under a different creator is a different row entirely.
        self.assertNotEqual(a1, b1)

    def test_hash_changes_when_caption_changes(self):
        base = dict(creator_id=CREATOR_A, platform="tiktok", external_id="v1")
        before = jobs_db.content_hash(**base, caption="Squat deep")
        after = jobs_db.content_hash(**base, caption="Squat deeper")
        self.assertNotEqual(before, after)

    def test_hash_ignores_whitespace_and_case_noise(self):
        base = dict(creator_id=CREATOR_A, platform="tiktok", external_id="v1")
        self.assertEqual(
            jobs_db.content_hash(**base, caption="Squat  Deep"),
            jobs_db.content_hash(**base, caption="squat deep"),
        )


# ── duplicate job protection ─────────────────────────────────────────────


class ActiveJobTests(unittest.TestCase):
    def test_second_import_returns_the_running_job(self):
        db = ConstrainedSupabase({"creator_import_jobs": []})
        with _wired(db):
            first, created_first = jobs_db.claim_import_job(CREATOR_A)
            second, created_second = jobs_db.claim_import_job(CREATOR_A)

        self.assertTrue(created_first)
        self.assertFalse(created_second)
        self.assertEqual(first["id"], second["id"])
        self.assertEqual(len(db.tables["creator_import_jobs"]), 1)

    def test_unique_index_wins_when_the_precheck_races(self):
        """Both callers pass the pre-check; the index rejects the loser."""
        db = ConstrainedSupabase({"creator_import_jobs": []})
        with _wired(db):
            # Simulate the race: the pre-check sees nothing for both callers.
            with patch(
                "app.services.creator_brain_jobs_db.active_job", return_value=None
            ):
                first, created_first = jobs_db.claim_import_job(CREATOR_A)
                self.assertTrue(created_first)
            # Second caller's pre-check also returned None, so it attempts an
            # insert and eats the 23505 — then finds the real winner.
            calls = {"n": 0}
            real_active = jobs_db.active_job

            def once_none(creator_id, **kwargs):
                calls["n"] += 1
                if calls["n"] == 1:
                    return None
                return real_active(creator_id, **kwargs)

            with patch(
                "app.services.creator_brain_jobs_db.active_job", side_effect=once_none
            ):
                second, created_second = jobs_db.claim_import_job(CREATOR_A)

        self.assertFalse(created_second)
        self.assertEqual(second["id"], first["id"])
        self.assertEqual(len(db.tables["creator_import_jobs"]), 1)

    def test_terminal_job_does_not_block_a_new_import(self):
        db = ConstrainedSupabase({"creator_import_jobs": []})
        with _wired(db):
            first, _ = jobs_db.claim_import_job(CREATOR_A)
            jobs_db.finish_job(str(first["id"]), processed=3, failed=0)
            second, created = jobs_db.claim_import_job(CREATOR_A)

        self.assertTrue(created)
        self.assertNotEqual(first["id"], second["id"])

    def test_video_and_comment_lanes_run_independently(self):
        db = ConstrainedSupabase({"creator_import_jobs": []})
        with _wired(db):
            videos, created_v = jobs_db.claim_import_job(
                CREATOR_A, job_type=jobs_db.JOB_TYPE_VIDEOS
            )
            comments, created_c = jobs_db.claim_import_job(
                CREATOR_A, job_type=jobs_db.JOB_TYPE_COMMENTS
            )
        self.assertTrue(created_v)
        self.assertTrue(created_c)
        self.assertNotEqual(videos["id"], comments["id"])

    def test_two_creators_import_concurrently(self):
        db = ConstrainedSupabase({"creator_import_jobs": []})
        with _wired(db):
            _a, created_a = jobs_db.claim_import_job(CREATOR_A)
            _b, created_b = jobs_db.claim_import_job(CREATOR_B)
        self.assertTrue(created_a)
        self.assertTrue(created_b)

    def test_finish_status_reflects_outcome(self):
        db = _db()
        with _wired(db):
            job, _ = jobs_db.claim_import_job(CREATOR_A)
            job_id = str(job["id"])
            self.assertEqual(jobs_db.finish_job(job_id, processed=5, failed=0), "completed")
            self.assertEqual(
                jobs_db.finish_job(job_id, processed=5, failed=2), "partially_completed"
            )
            self.assertEqual(jobs_db.finish_job(job_id, processed=0, failed=3), "failed")


# ── video dedupe ─────────────────────────────────────────────────────────


class VideoDedupeTests(unittest.TestCase):
    def test_same_external_id_under_two_creators_does_not_collide(self):
        db = ConstrainedSupabase({"content_items": []})
        with _wired(db):
            row_a, created_a = jobs_db.upsert_video(
                creator_id=CREATOR_A,
                platform="tiktok",
                external_id="shared-video-1",
                fields={"caption": "A"},
            )
            row_b, created_b = jobs_db.upsert_video(
                creator_id=CREATOR_B,
                platform="tiktok",
                external_id="shared-video-1",
                fields={"caption": "B"},
            )
        self.assertTrue(created_a)
        self.assertTrue(created_b)
        self.assertNotEqual(row_a["id"], row_b["id"])
        self.assertEqual(len(db.tables["content_items"]), 2)

    def test_reimport_updates_metadata_without_reprocessing(self):
        db = ConstrainedSupabase({"content_items": []})
        with _wired(db):
            first, created = jobs_db.upsert_video(
                creator_id=CREATOR_A,
                platform="tiktok",
                external_id="v1",
                fields={"caption": "before", "view_count": 100},
            )
            self.assertTrue(created)
            # Video finishes processing.
            jobs_db.set_video_stage(
                str(first["id"]), transcript_status="completed", corpus_status="completed"
            )
            # A later scrape sees it again with new engagement numbers.
            second, created_again = jobs_db.upsert_video(
                creator_id=CREATOR_A,
                platform="tiktok",
                external_id="v1",
                fields={"caption": "after", "view_count": 5000},
            )

        self.assertFalse(created_again)
        self.assertEqual(second["view_count"], 5000)
        self.assertEqual(second["caption"], "after")
        # The whole point: stages are untouched, so nothing re-transcribes.
        self.assertEqual(second["transcript_status"], "completed")
        self.assertEqual(second["corpus_status"], "completed")
        self.assertEqual(len(db.tables["content_items"]), 1)

    def test_upsert_cannot_reset_stage_columns(self):
        """Even a caller that passes stage fields can't undo completed work."""
        db = ConstrainedSupabase({"content_items": []})
        with _wired(db):
            row, _ = jobs_db.upsert_video(
                creator_id=CREATOR_A,
                platform="tiktok",
                external_id="v1",
                fields={"caption": "x"},
            )
            jobs_db.set_video_stage(str(row["id"]), transcript_status="completed")
            updated, _ = jobs_db.upsert_video(
                creator_id=CREATOR_A,
                platform="tiktok",
                external_id="v1",
                fields={"caption": "y", "transcript_status": "pending"},
            )
        self.assertEqual(updated["transcript_status"], "completed")

    def test_concurrent_insert_is_absorbed_by_the_constraint(self):
        db = ConstrainedSupabase({"content_items": []})
        with _wired(db):
            jobs_db.upsert_video(
                creator_id=CREATOR_A,
                platform="tiktok",
                external_id="v1",
                fields={"caption": "first"},
            )
            # Force the read-side pre-check to miss, mimicking two workers
            # inserting at the same instant.
            original_table = db.table
            state = {"skip": True}

            class _MissOnce:
                def __init__(self, inner):
                    self.inner = inner

                def __getattr__(self, name):
                    return getattr(self.inner, name)

                def execute(self):
                    if state["skip"] and self.inner._op == "select":
                        state["skip"] = False

                        class _Empty:
                            data: list = []

                        return _Empty()
                    return self.inner.execute()

            def patched_table(name):
                query = original_table(name)
                if name == "content_items":
                    return _MissOnce(query)
                return query

            with patch.object(db, "table", side_effect=patched_table):
                row, created = jobs_db.upsert_video(
                    creator_id=CREATOR_A,
                    platform="tiktok",
                    external_id="v1",
                    fields={"caption": "second"},
                )

        self.assertFalse(created)
        self.assertEqual(len(db.tables["content_items"]), 1)

    def test_known_external_ids_is_creator_scoped(self):
        db = _db(
            content_items=[
                {"id": "1", "creator_id": CREATOR_A, "platform": "tiktok", "external_id": "v1"},
                {"id": "2", "creator_id": CREATOR_B, "platform": "tiktok", "external_id": "v2"},
            ]
        )
        with _wired(db):
            known = jobs_db.known_external_ids(CREATOR_A, ["v1", "v2"])
        self.assertEqual(known, {"v1"})

    def test_normalize_video_url_strips_noise(self):
        self.assertEqual(
            jobs_db.normalize_video_url(
                "https://m.tiktok.com/@Jacob/video/7412?is_from_webapp=1#x"
            ),
            "https://www.tiktok.com/@jacob/video/7412",
        )
        self.assertEqual(jobs_db.normalize_video_url(""), "")

    def test_duplicate_via_canonical_url_does_not_insert(self):
        db = ConstrainedSupabase({"content_items": []})
        url_a = "https://www.tiktok.com/@jacob/video/999?utm=1"
        url_b = "https://m.tiktok.com/@Jacob/video/999"
        with _wired(db):
            first, created = jobs_db.upsert_video(
                creator_id=CREATOR_A,
                platform="tiktok",
                external_id="vid-a",
                fields={"url": url_a, "caption": "one"},
            )
            second, created_again = jobs_db.upsert_video(
                creator_id=CREATOR_A,
                platform="tiktok",
                external_id="vid-b-different-id",
                fields={"url": url_b, "caption": "two"},
            )
        self.assertTrue(created)
        self.assertFalse(created_again)
        self.assertEqual(first["id"], second["id"])
        self.assertEqual(len(db.tables["content_items"]), 1)
        self.assertEqual(
            first["canonical_url"],
            "https://www.tiktok.com/@jacob/video/999",
        )

    def test_duplicate_via_media_hash_does_not_insert(self):
        db = ConstrainedSupabase({"content_items": []})
        cover = "https://cdn.example.com/covers/abc123.jpg?sig=1"
        item = {"videoMeta": {"coverUrl": cover, "duration": 12.5}}
        media_hash = jobs_db.media_hash_from_scrape_item(item)
        self.assertTrue(media_hash)
        with _wired(db):
            first, created = jobs_db.upsert_video(
                creator_id=CREATOR_A,
                platform="tiktok",
                external_id="id-1",
                fields={
                    "url": "https://www.tiktok.com/@a/video/1",
                    "media_hash": media_hash,
                },
            )
            second, created_again = jobs_db.upsert_video(
                creator_id=CREATOR_A,
                platform="tiktok",
                external_id="id-2",
                fields={
                    "url": "https://www.tiktok.com/@a/video/2",
                    "media_hash": media_hash,
                },
            )
        self.assertTrue(created)
        self.assertFalse(created_again)
        self.assertEqual(first["id"], second["id"])
        self.assertEqual(len(db.tables["content_items"]), 1)

    def test_second_scrape_run_creates_zero_duplicate_rows(self):
        db = ConstrainedSupabase(
            {
                "content_items": [],
                "creator_import_jobs": [],
            }
        )
        items = [
            {
                "id": "v1",
                "webVideoUrl": "https://www.tiktok.com/@j/video/1?x=1",
                "text": "one",
                "videoMeta": {
                    "coverUrl": "https://cdn.example.com/c1.jpg?t=1",
                    "duration": 10,
                },
            },
            {
                "id": "v2",
                "webVideoUrl": "https://m.tiktok.com/@j/video/2",
                "text": "two",
                "videoMeta": {
                    "coverUrl": "https://cdn.example.com/c2.jpg",
                    "duration": 11,
                },
            },
        ]

        async def fetch(handle, **kwargs):
            return items

        with _wired(db), patch(
            "app.services.apify_tiktok_profile.fetch_profile_videos", side_effect=fetch
        ):
            job, _ = jobs_db.claim_import_job(CREATOR_A)
            job_id = str(job["id"])
            first = asyncio.run(
                creator_brain_ingest.scrape_videos(
                    job_id=job_id, creator_id=CREATOR_A, handle="j", initial=True
                )
            )
            second = asyncio.run(
                creator_brain_ingest.scrape_videos(
                    job_id=job_id, creator_id=CREATOR_A, handle="j", initial=True
                )
            )

        self.assertEqual(first["created"], 2)
        self.assertEqual(second["created"], 0)
        self.assertEqual(second["duplicates"], 2)
        self.assertEqual(len(db.tables["content_items"]), 2)
        job_row = db.tables["creator_import_jobs"][0]
        self.assertEqual(job_row["videos_skipped"], 2)
        self.assertEqual(job_row["stats"]["duplicates"], 2)


# ── stage idempotency ────────────────────────────────────────────────────


class StageIdempotencyTests(unittest.TestCase):
    def test_completed_videos_are_invisible_to_the_next_pass(self):
        db = _db(
            content_items=[
                {
                    "id": "a",
                    "creator_id": CREATOR_A,
                    "platform": "tiktok",
                    "external_id": "v1",
                    "transcript_status": "completed",
                    "corpus_status": "completed",
                },
                {
                    "id": "b",
                    "creator_id": CREATOR_A,
                    "platform": "tiktok",
                    "external_id": "v2",
                    "transcript_status": "pending",
                    "corpus_status": "pending",
                },
                {
                    "id": "c",
                    "creator_id": CREATOR_A,
                    "platform": "tiktok",
                    "external_id": "v3",
                    "transcript_status": "failed",
                    "corpus_status": "pending",
                },
            ]
        )
        with _wired(db):
            pending = jobs_db.videos_needing_stage(CREATOR_A, stage="transcript")
        ids = {row["id"] for row in pending}
        # Pending and failed are retried; completed never is.
        self.assertEqual(ids, {"b", "c"})

    def test_corpus_stage_waits_for_a_transcript(self):
        db = _db(
            content_items=[
                {
                    "id": "a",
                    "creator_id": CREATOR_A,
                    "platform": "tiktok",
                    "external_id": "v1",
                    "transcript_status": "pending",
                    "corpus_status": "pending",
                },
                {
                    "id": "b",
                    "creator_id": CREATOR_A,
                    "platform": "tiktok",
                    "external_id": "v2",
                    "transcript_status": "completed",
                    "corpus_status": "pending",
                },
            ]
        )
        with _wired(db):
            pending = jobs_db.videos_needing_stage(CREATOR_A, stage="corpus")
        self.assertEqual([row["id"] for row in pending], ["b"])

    def test_retry_does_not_retranscribe_completed_videos(self):
        """The behaviour a Celery retry depends on, end to end."""
        db = _db(
            content_items=[
                {
                    "id": "done",
                    "creator_id": CREATOR_A,
                    "platform": "tiktok",
                    "external_id": "v1",
                    "url": "https://tiktok.com/@x/video/v1",
                    "transcript_status": "completed",
                    "corpus_status": "completed",
                },
                {
                    "id": "todo",
                    "creator_id": CREATOR_A,
                    "platform": "tiktok",
                    "external_id": "v2",
                    "url": "https://tiktok.com/@x/video/v2",
                    "transcript_status": "pending",
                    "corpus_status": "pending",
                },
            ],
            creator_import_jobs=[
                {
                    "id": "job-1",
                    "creator_id": CREATOR_A,
                    "platform": "tiktok",
                    "job_type": "brain_videos",
                    "status": "scraping",
                }
            ],
        )

        transcribed: list[str] = []

        class _Result:
            text = "full transcript text"
            model = "whisper-1"
            language = "en"

        async def fake_transcribe(url: str):
            transcribed.append(url)
            return _Result()

        with _wired(db), patch(
            "app.services.transcribe_only.transcribe_tiktok_url", side_effect=fake_transcribe
        ):
            asyncio.run(
                creator_brain_ingest.transcribe_pending(
                    job_id="job-1", creator_id=CREATOR_A
                )
            )

        self.assertEqual(transcribed, ["https://tiktok.com/@x/video/v2"])

    def test_video_without_a_url_is_marked_unavailable_not_failed(self):
        db = _db(
            content_items=[
                {
                    "id": "a",
                    "creator_id": CREATOR_A,
                    "platform": "tiktok",
                    "external_id": "v1",
                    "url": None,
                    "transcript_status": "pending",
                    "corpus_status": "pending",
                }
            ],
            creator_import_jobs=[
                {"id": "job-1", "creator_id": CREATOR_A, "status": "scraping"}
            ],
        )
        with _wired(db):
            result = asyncio.run(
                creator_brain_ingest.transcribe_pending(job_id="job-1", creator_id=CREATOR_A)
            )
        self.assertEqual(result["failed"], 0)
        self.assertEqual(db.tables["content_items"][0]["transcript_status"], "unavailable")


# ── scrape behaviour ─────────────────────────────────────────────────────


class ScrapeTests(unittest.TestCase):
    def test_new_videos_processed_once_known_ones_skipped(self):
        db = ConstrainedSupabase(
            {
                "content_items": [
                    {
                        "id": "existing",
                        "creator_id": CREATOR_A,
                        "platform": "tiktok",
                        "external_id": "v1",
                        "transcript_status": "completed",
                        "corpus_status": "completed",
                    }
                ],
                "creator_import_jobs": [
                    {"id": "job-1", "creator_id": CREATOR_A, "status": "queued"}
                ],
            }
        )
        items = [_video("v1"), _video("v2"), _video("v3")]

        async def fake_fetch(handle, **kwargs):
            return items

        with _wired(db), patch(
            "app.services.apify_tiktok_profile.fetch_profile_videos", side_effect=fake_fetch
        ):
            result = asyncio.run(
                creator_brain_ingest.scrape_videos(
                    job_id="job-1", creator_id=CREATOR_A, handle="jacob", initial=True
                )
            )

        self.assertEqual(result["discovered"], 3)
        self.assertEqual(result["created"], 2)
        self.assertEqual(result["skipped"], 1)
        self.assertEqual(len(db.tables["content_items"]), 3)

    def test_early_stop_after_a_run_of_known_videos(self):
        known_ids = [f"v{i}" for i in range(30)]
        db = ConstrainedSupabase(
            {
                "content_items": [
                    {
                        "id": f"row-{vid}",
                        "creator_id": CREATOR_A,
                        "platform": "tiktok",
                        "external_id": vid,
                    }
                    for vid in known_ids
                ],
                "creator_import_jobs": [
                    {"id": "job-1", "creator_id": CREATOR_A, "status": "queued"}
                ],
            }
        )
        # 30 known, then a new one that should never be reached.
        items = [_video(vid) for vid in known_ids] + [_video("brand-new")]

        async def fake_fetch(handle, **kwargs):
            return items

        with _wired(db), patch(
            "app.services.apify_tiktok_profile.fetch_profile_videos", side_effect=fake_fetch
        ), patch.object(creator_brain_ingest, "_known_streak_stop", return_value=20):
            result = asyncio.run(
                creator_brain_ingest.scrape_videos(
                    job_id="job-1", creator_id=CREATOR_A, handle="jacob", initial=False
                )
            )

        self.assertEqual(result["created"], 0)
        self.assertEqual(result["skipped"], 20)

    def test_pinned_video_does_not_stop_the_scrape_immediately(self):
        """A single known video at the top must not abort discovery."""
        db = ConstrainedSupabase(
            {
                "content_items": [
                    {
                        "id": "pinned",
                        "creator_id": CREATOR_A,
                        "platform": "tiktok",
                        "external_id": "pinned-1",
                    }
                ],
                "creator_import_jobs": [
                    {"id": "job-1", "creator_id": CREATOR_A, "status": "queued"}
                ],
            }
        )
        items = [_video("pinned-1"), _video("new-1"), _video("new-2")]

        async def fake_fetch(handle, **kwargs):
            return items

        with _wired(db), patch(
            "app.services.apify_tiktok_profile.fetch_profile_videos", side_effect=fake_fetch
        ):
            result = asyncio.run(
                creator_brain_ingest.scrape_videos(
                    job_id="job-1", creator_id=CREATOR_A, handle="jacob", initial=False
                )
            )
        self.assertEqual(result["created"], 2)

    def test_one_bad_video_does_not_abort_the_scrape(self):
        db = ConstrainedSupabase(
            {
                "content_items": [],
                "creator_import_jobs": [
                    {"id": "job-1", "creator_id": CREATOR_A, "status": "queued"}
                ],
            }
        )
        items = [_video("v1"), _video("v2"), _video("v3")]
        calls = {"n": 0}
        real_upsert = jobs_db.upsert_video

        def flaky(**kwargs):
            calls["n"] += 1
            if calls["n"] == 2:
                raise RuntimeError("transient db blip")
            return real_upsert(**kwargs)

        async def fake_fetch(handle, **kwargs):
            return items

        with _wired(db), patch(
            "app.services.apify_tiktok_profile.fetch_profile_videos", side_effect=fake_fetch
        ), patch("app.services.creator_brain_jobs_db.upsert_video", side_effect=flaky):
            result = asyncio.run(
                creator_brain_ingest.scrape_videos(
                    job_id="job-1", creator_id=CREATOR_A, handle="jacob", initial=True
                )
            )

        # Two of three landed; the failure didn't take the run down.
        self.assertEqual(result["created"], 2)


# ── creator isolation ────────────────────────────────────────────────────


class IsolationTests(unittest.TestCase):
    def test_retrieval_requires_a_creator_id(self):
        with self.assertRaises(retrieval.CreatorBrainRetrievalError):
            asyncio.run(retrieval.search("anything", creator_id=""))

    def test_retrieval_passes_creator_filter_to_the_rpc(self):
        captured: Dict[str, Any] = {}

        class _Emb:
            vector = [0.0] * 1536
            model = "text-embedding-3-small"

        async def fake_embed(text: str):
            return _Emb()

        class _RpcResult:
            data: list = []

            def execute(self):
                return self

        class _Supa:
            def rpc(self, name, payload):
                captured["name"] = name
                captured["payload"] = payload
                return _RpcResult()

        with patch("app.services.embeddings.embed_text", side_effect=fake_embed), patch(
            "app.services.creator_brain_retrieval.get_supabase", return_value=_Supa()
        ):
            asyncio.run(retrieval.search("squat depth", creator_id=CREATOR_A))

        self.assertEqual(captured["name"], "match_creator_knowledge")
        self.assertEqual(captured["payload"]["filter_creator_id"], CREATOR_A)
        # Creator-authored lane only, by default.
        self.assertEqual(captured["payload"]["filter_source_types"], ["tiktok_video"])
        # Audience comments must be excluded unless a caller opts in.
        self.assertTrue(captured["payload"]["creator_authored_only"])

    def test_comments_are_excluded_from_creator_authored_retrieval(self):
        """Creator A's philosophy search must not see comment chunks."""
        captured: Dict[str, Any] = {}

        class _Emb:
            vector = [0.0] * 1536
            model = "m"

        async def fake_embed(text: str):
            return _Emb()

        class _RpcResult:
            data: list = []

            def execute(self):
                return self

        class _Supa:
            def rpc(self, name, payload):
                captured["payload"] = payload
                return _RpcResult()

        with patch("app.services.embeddings.embed_text", side_effect=fake_embed), patch(
            "app.services.creator_brain_retrieval.get_supabase", return_value=_Supa()
        ):
            asyncio.run(
                retrieval.retrieve_for_section(
                    "programming_philosophy", creator_id=CREATOR_A
                )
            )
        self.assertNotIn("tiktok_comment", captured["payload"]["filter_source_types"])

    def test_audience_retrieval_reads_only_the_comment_lane(self):
        captured: Dict[str, Any] = {}

        class _Emb:
            vector = [0.0] * 1536
            model = "m"

        async def fake_embed(text: str):
            return _Emb()

        class _RpcResult:
            data: list = []

            def execute(self):
                return self

        class _Supa:
            def rpc(self, name, payload):
                captured["payload"] = payload
                return _RpcResult()

        with patch("app.services.embeddings.embed_text", side_effect=fake_embed), patch(
            "app.services.creator_brain_retrieval.get_supabase", return_value=_Supa()
        ):
            asyncio.run(retrieval.retrieve_audience_signal(creator_id=CREATOR_A))
        self.assertEqual(captured["payload"]["filter_source_types"], ["tiktok_comment"])

    def test_corpus_source_upsert_is_creator_scoped(self):
        """Two creators referencing the same video get separate corpus rows."""
        from app.services import corpus_db

        db = ConstrainedSupabase({"content_sources": []})
        with _wired(db):
            a = corpus_db.upsert_content_source(
                creator_id=CREATOR_A,
                platform="tiktok",
                platform_video_id="shared",
                original_url="https://tiktok.com/x",
            )
            b = corpus_db.upsert_content_source(
                creator_id=CREATOR_B,
                platform="tiktok",
                platform_video_id="shared",
                original_url="https://tiktok.com/x",
            )
        self.assertNotEqual(a["id"], b["id"])
        self.assertEqual(a["creator_id"], CREATOR_A)
        self.assertEqual(b["creator_id"], CREATOR_B)


# ── chunk selection ──────────────────────────────────────────────────────


class ChunkSelectionTests(unittest.TestCase):
    def _chunk(self, chunk_id: str, video: str, similarity: float):
        return retrieval.BrainChunk(
            chunk_id=chunk_id,
            source_id=f"src-{video}",
            content_item_id=None,
            text=f"text {chunk_id}",
            chunk_type=None,
            source_type="tiktok_video",
            external_video_id=video,
            source_url=None,
            similarity=similarity,
        )

    def test_one_video_cannot_dominate_a_section(self):
        chunks = [self._chunk(f"c{i}", "video-1", 0.9 - i * 0.01) for i in range(10)]
        chunks += [self._chunk("other", "video-2", 0.5)]
        picked = retrieval._dedupe_and_cap(chunks, max_per_video=3, limit=20)
        from_video_1 = [c for c in picked if c.external_video_id == "video-1"]
        self.assertEqual(len(from_video_1), 3)
        self.assertIn("other", [c.chunk_id for c in picked])

    def test_duplicate_chunks_are_collapsed(self):
        chunk = self._chunk("c1", "video-1", 0.8)
        picked = retrieval._dedupe_and_cap([chunk, chunk, chunk], max_per_video=5, limit=10)
        self.assertEqual(len(picked), 1)

    def test_results_are_ordered_by_similarity(self):
        chunks = [
            self._chunk("low", "v1", 0.2),
            self._chunk("high", "v2", 0.9),
            self._chunk("mid", "v3", 0.5),
        ]
        picked = retrieval._dedupe_and_cap(chunks, max_per_video=3, limit=10)
        self.assertEqual([c.chunk_id for c in picked], ["high", "mid", "low"])


# ── comments ─────────────────────────────────────────────────────────────


class CommentTests(unittest.TestCase):
    def test_creator_replies_are_flagged_and_others_are_not(self):
        db = ConstrainedSupabase({"creator_audience_comments": []})
        with _wired(db):
            _row, created = creator_brain_comments._store_comment(
                creator_id=CREATOR_A,
                video_external_id="v1",
                content_item_id=None,
                raw={"cid": "c1", "text": "Great video, what about knees?", "uniqueId": "fan99"},
                creator_handle="jacob",
            )
            self.assertTrue(created)
            creator_brain_comments._store_comment(
                creator_id=CREATOR_A,
                video_external_id="v1",
                content_item_id=None,
                raw={"cid": "c2", "text": "Thanks! Knees over toes is fine.", "uniqueId": "Jacob"},
                creator_handle="jacob",
            )

        rows = db.tables["creator_audience_comments"]
        self.assertEqual(len(rows), 2)
        by_id = {r["external_comment_id"]: r for r in rows}
        self.assertFalse(by_id["c1"]["is_creator_reply"])
        # Handle match is case-insensitive and @-insensitive.
        self.assertTrue(by_id["c2"]["is_creator_reply"])

    def test_reimporting_a_comment_does_not_duplicate_it(self):
        db = ConstrainedSupabase({"creator_audience_comments": []})
        raw = {"cid": "c1", "text": "How many sets should I do here?", "diggCount": 5}
        with _wired(db):
            _first, created_first = creator_brain_comments._store_comment(
                creator_id=CREATOR_A,
                video_external_id="v1",
                content_item_id=None,
                raw=raw,
                creator_handle="jacob",
            )
            _second, created_second = creator_brain_comments._store_comment(
                creator_id=CREATOR_A,
                video_external_id="v1",
                content_item_id=None,
                raw={**raw, "diggCount": 99},
                creator_handle="jacob",
            )
        self.assertTrue(created_first)
        self.assertFalse(created_second)
        self.assertEqual(len(db.tables["creator_audience_comments"]), 1)

    def test_two_creators_may_share_a_comment_id(self):
        db = ConstrainedSupabase({"creator_audience_comments": []})
        raw = {"cid": "same-id", "text": "Whats the rep range here exactly?"}
        with _wired(db):
            _a, created_a = creator_brain_comments._store_comment(
                creator_id=CREATOR_A,
                video_external_id="v1",
                content_item_id=None,
                raw=raw,
                creator_handle="jacob",
            )
            _b, created_b = creator_brain_comments._store_comment(
                creator_id=CREATOR_B,
                video_external_id="v9",
                content_item_id=None,
                raw=raw,
                creator_handle="other",
            )
        self.assertTrue(created_a)
        self.assertTrue(created_b)
        self.assertEqual(len(db.tables["creator_audience_comments"]), 2)

    def test_trivial_comments_are_dropped(self):
        db = ConstrainedSupabase({"creator_audience_comments": []})
        with _wired(db):
            row, created = creator_brain_comments._store_comment(
                creator_id=CREATOR_A,
                video_external_id="v1",
                content_item_id=None,
                raw={"cid": "c1", "text": "🔥🔥"},
                creator_handle="jacob",
            )
        self.assertIsNone(row)
        self.assertFalse(created)
        self.assertEqual(len(db.tables["creator_audience_comments"]), 0)

    def test_audience_comments_are_indexed_under_the_comment_source_type(self):
        db = ConstrainedSupabase({"content_sources": [], "content_chunks": []})

        class _Emb:
            vector = [0.0] * 1536
            model = "m"

        async def fake_embed_texts(texts):
            return [_Emb() for _ in texts]

        with _wired(db), patch(
            "app.services.embeddings.embed_texts", side_effect=fake_embed_texts
        ), patch("app.services.corpus_db.upsert_embedding", return_value={}):
            asyncio.run(
                creator_brain_comments._index_comment_batch(
                    creator_id=CREATOR_A,
                    video_external_id="v1",
                    video_url="https://tiktok.com/@x/video/v1",
                    content_item_id=None,
                    comments=["how many sets", "what about knees"],
                    is_creator_voice=False,
                )
            )

        source = db.tables["content_sources"][0]
        self.assertEqual(source["source_type"], "tiktok_comment")
        # Comment rows must not collide with the video's own transcript row.
        self.assertEqual(source["platform_video_id"], "v1:comments")

    def test_creator_replies_are_indexed_as_first_party_voice(self):
        db = ConstrainedSupabase({"content_sources": [], "content_chunks": []})

        class _Emb:
            vector = [0.0] * 1536
            model = "m"

        async def fake_embed_texts(texts):
            return [_Emb() for _ in texts]

        with _wired(db), patch(
            "app.services.embeddings.embed_texts", side_effect=fake_embed_texts
        ), patch("app.services.corpus_db.upsert_embedding", return_value={}):
            asyncio.run(
                creator_brain_comments._index_comment_batch(
                    creator_id=CREATOR_A,
                    video_external_id="v1",
                    video_url="https://tiktok.com/@x/video/v1",
                    content_item_id=None,
                    comments=["Nah that's a myth, here's why"],
                    is_creator_voice=True,
                )
            )

        source = db.tables["content_sources"][0]
        self.assertEqual(source["source_type"], "tiktok_video")
        self.assertEqual(source["platform_video_id"], "v1:creator_replies")


if __name__ == "__main__":
    unittest.main()
