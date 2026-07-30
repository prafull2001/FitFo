"""Creator Brain knowledge layer: topics, checkpoint safety, profile, agent.

The checkpoint tests are the important ones. The spec's core risk is that a
cursor advanced past a partially-failed batch skips those videos forever, so
those cases are asserted directly rather than inferred.
"""

from __future__ import annotations

import asyncio
import contextlib
import unittest
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, List
from unittest.mock import patch

from app.services import (
    creator_brain_agent,
    creator_brain_backfill,
    creator_brain_comments,
    creator_brain_profile,
    creator_brain_topics,
)
from tests.coaching_fakes import FakeSupabase

CREATOR_A = "11111111-1111-1111-1111-111111111111"
CREATOR_B = "22222222-2222-2222-2222-222222222222"


def _db(**tables: List[Dict[str, Any]]) -> FakeSupabase:
    base: Dict[str, List[Dict[str, Any]]] = {
        "creator_sources": [],
        "content_items": [],
        "content_sources": [],
        "content_chunks": [],
        "content_embeddings": [],
        "creator_audience_comments": [],
        "creator_audience_faqs": [],
        "creator_brain_profiles": [],
        "creator_tone_examples": [],
        "creator_import_jobs": [],
    }
    base.update(tables)
    return FakeSupabase(base)


@contextlib.contextmanager
def _wired(db):
    with patch("app.services.creator_brain_backfill.get_supabase", return_value=db), patch(
        "app.services.creator_brain_jobs_db.get_supabase", return_value=db
    ), patch("app.services.creator_brain_profile.get_supabase", return_value=db), patch(
        "app.services.creator_brain_comments.get_supabase", return_value=db
    ), patch(
        "app.services.corpus_db.get_supabase", return_value=db
    ), patch(
        "app.services.pipeline_db.get_supabase", return_value=db
    ):
        yield


def _source(**extra: Any) -> Dict[str, Any]:
    row = {
        "id": "src-1",
        "creator_id": CREATOR_A,
        "platform": "tiktok",
        "source_type": "profile",
        "source_value": "jacob",
        "sync_enabled": True,
        "last_cursor": None,
        "last_processed_video_id": None,
        "last_processed_posted_at": None,
        "backfill_complete": False,
        "daily_quota_used": 0,
        "daily_quota_date": None,
        "empty_run_streak": 0,
    }
    row.update(extra)
    return row


def _video(external_id: str, posted: str = "2026-07-01T00:00:00+00:00") -> Dict[str, Any]:
    return {
        "id": external_id,
        "text": f"caption {external_id}",
        "webVideoUrl": f"https://tiktok.com/@jacob/video/{external_id}",
        "playCount": 5000,
        "createTimeISO": posted,
    }


# ── topics ───────────────────────────────────────────────────────────────


class TopicTests(unittest.TestCase):
    def test_fallback_precedence_matches_the_prompt_rules(self):
        # "mistake" wins over the technique words in the same sentence.
        self.assertEqual(
            creator_brain_topics.fallback_topic(
                "the biggest mistake is letting your elbows flare on the bench"
            ),
            "common_mistakes",
        )
        # A myth claim is an opinion even though it mentions nutrition.
        self.assertEqual(
            creator_brain_topics.fallback_topic("the anabolic window is a myth"),
            "opinions",
        )
        self.assertEqual(
            creator_brain_topics.fallback_topic("if your knees hurt, back off the depth"),
            "injury_advice",
        )
        self.assertEqual(
            creator_brain_topics.fallback_topic("aim for 1.6g of protein per kilo"),
            "nutrition_beliefs",
        )

    def test_fallback_uses_chunk_type_when_text_is_ambiguous(self):
        self.assertEqual(
            creator_brain_topics.fallback_topic("just do it properly", chunk_type="cue"),
            "exercise_technique",
        )
        self.assertEqual(
            creator_brain_topics.fallback_topic("just do it properly", chunk_type="nutrition"),
            "nutrition_beliefs",
        )

    def test_normalize_rejects_invented_topics(self):
        self.assertEqual(
            creator_brain_topics.normalize_topic("cardio_stuff", text="3 sets of 10"),
            "training_principles",
        )
        self.assertEqual(
            creator_brain_topics.normalize_topic("Exercise Technique"),
            "exercise_technique",
        )

    def test_classify_falls_back_per_chunk_when_llm_fails(self):
        chunks = [
            {"chunk_text": "the biggest mistake people make is ego lifting"},
            {"chunk_text": "eat 1.6g protein per kilo of bodyweight"},
        ]

        async def boom(*a, **k):
            raise RuntimeError("model down")

        with patch("app.services.llm_json.chat_json", side_effect=boom):
            topics = asyncio.run(creator_brain_topics.classify_chunks(chunks))
        self.assertEqual(topics, ["common_mistakes", "nutrition_beliefs"])

    def test_classify_pads_when_llm_returns_too_few_labels(self):
        chunks = [{"chunk_text": "a"}, {"chunk_text": "eat more protein"}]

        async def short(*a, **k):
            return {"topics": ["motivation"]}

        with patch("app.services.llm_json.chat_json", side_effect=short):
            topics = asyncio.run(creator_brain_topics.classify_chunks(chunks))
        self.assertEqual(len(topics), 2)
        self.assertEqual(topics[0], "motivation")
        self.assertEqual(topics[1], "nutrition_beliefs")

    def test_every_topic_is_in_the_sql_constraint_list(self):
        # Guard against the taxonomy drifting away from the CHECK constraint.
        import pathlib

        sql = pathlib.Path("sql/211_creator_brain_knowledge.sql").read_text()
        for topic in creator_brain_topics.TOPICS:
            self.assertIn(f"'{topic}'", sql, f"{topic} missing from migration constraint")


# ── checkpoint safety ────────────────────────────────────────────────────


class CheckpointTests(unittest.TestCase):
    def test_scrape_failure_leaves_the_checkpoint_untouched(self):
        """The core safety property: a failed batch must not advance the cursor."""
        db = _db(creator_sources=[_source(last_processed_video_id="v-old")])

        async def boom(*a, **k):
            raise RuntimeError("apify down")

        with _wired(db), patch(
            "app.services.apify_tiktok_profile.fetch_profile_videos", side_effect=boom
        ):
            with self.assertRaises(RuntimeError):
                asyncio.run(
                    creator_brain_backfill.run_daily_batch(
                        creator_id=CREATOR_A, handle="jacob"
                    )
                )

        source = db.tables["creator_sources"][0]
        self.assertEqual(source["last_processed_video_id"], "v-old")
        self.assertEqual(source["daily_quota_used"], 0)

    def test_checkpoint_advances_only_after_the_batch_finishes(self):
        db = _db(creator_sources=[_source()])
        items = [_video("v1", "2026-07-01T00:00:00+00:00"), _video("v2", "2026-07-02T00:00:00+00:00")]

        async def fetch(handle, **kwargs):
            return items

        async def no_transcribe(**kwargs):
            return {"transcribed": 2, "failed": 0}

        async def no_index(**kwargs):
            return {"indexed": 2, "chunks": 8, "failed": 0}

        with _wired(db), patch(
            "app.services.apify_tiktok_profile.fetch_profile_videos", side_effect=fetch
        ), patch(
            "app.services.creator_brain_ingest.transcribe_pending", side_effect=no_transcribe
        ), patch("app.services.creator_brain_ingest.index_pending", side_effect=no_index):
            result = asyncio.run(
                creator_brain_backfill.run_daily_batch(creator_id=CREATOR_A, handle="jacob")
            )

        source = db.tables["creator_sources"][0]
        self.assertEqual(result["status"], "completed")
        self.assertEqual(source["daily_quota_used"], 2)
        # Oldest posted_at in the newest-first batch is the depth watermark.
        self.assertEqual(source["last_processed_posted_at"], "2026-07-01T00:00:00+00:00")
        self.assertEqual(source["last_processed_video_id"], "v1")
        self.assertEqual(source["empty_run_streak"], 0)

    def test_daily_cap_bounds_the_batch(self):
        db = _db(creator_sources=[_source()])
        items = [_video(f"v{i}") for i in range(250)]

        async def fetch(handle, **kwargs):
            return items

        async def noop_t(**kwargs):
            return {"transcribed": 0, "failed": 0}

        async def noop_i(**kwargs):
            return {"indexed": 0, "chunks": 0, "failed": 0}

        with _wired(db), patch(
            "app.services.apify_tiktok_profile.fetch_profile_videos", side_effect=fetch
        ), patch(
            "app.services.creator_brain_ingest.transcribe_pending", side_effect=noop_t
        ), patch(
            "app.services.creator_brain_ingest.index_pending", side_effect=noop_i
        ), patch.object(creator_brain_backfill, "daily_video_cap", return_value=100):
            result = asyncio.run(
                creator_brain_backfill.run_daily_batch(creator_id=CREATOR_A, handle="jacob")
            )

        self.assertEqual(result["batch_size"], 100)
        self.assertEqual(len(db.tables["content_items"]), 100)

    def test_second_run_same_day_is_quota_blocked(self):
        today = date.today().isoformat()
        db = _db(
            creator_sources=[_source(daily_quota_used=100, daily_quota_date=today)]
        )
        with _wired(db), patch.object(
            creator_brain_backfill, "daily_video_cap", return_value=100
        ):
            result = asyncio.run(
                creator_brain_backfill.run_daily_batch(creator_id=CREATOR_A, handle="jacob")
            )
        self.assertEqual(result["status"], "quota_exhausted")
        self.assertEqual(result["processed"], 0)

    def test_quota_resets_on_date_rollover(self):
        yesterday = (date.today() - timedelta(days=1)).isoformat()
        db = _db(
            creator_sources=[_source(daily_quota_used=100, daily_quota_date=yesterday)]
        )
        with _wired(db), patch.object(
            creator_brain_backfill, "daily_video_cap", return_value=100
        ):
            checkpoint = creator_brain_backfill.load_checkpoint(CREATOR_A)
        # Yesterday's usage must not eat into today's allowance.
        self.assertEqual(checkpoint["quota_remaining"], 100)

    def test_stale_quota_date_does_not_grant_double_quota(self):
        """A missed day grants one day's quota, not two."""
        old = (date.today() - timedelta(days=5)).isoformat()
        db = _db(creator_sources=[_source(daily_quota_used=40, daily_quota_date=old)])
        with _wired(db), patch.object(
            creator_brain_backfill, "daily_video_cap", return_value=100
        ):
            creator_brain_backfill.save_checkpoint("src-1", quota_consumed=30)
        self.assertEqual(db.tables["creator_sources"][0]["daily_quota_used"], 30)
        self.assertEqual(
            db.tables["creator_sources"][0]["daily_quota_date"], date.today().isoformat()
        )

    def test_backfill_completes_only_after_repeated_empty_runs(self):
        db = _db(creator_sources=[_source(empty_run_streak=0)])
        known = [
            {
                "id": "row-1",
                "creator_id": CREATOR_A,
                "platform": "tiktok",
                "external_id": "v1",
            }
        ]
        db.tables["content_items"] = known

        async def fetch(handle, **kwargs):
            return [_video("v1")]

        with _wired(db), patch(
            "app.services.apify_tiktok_profile.fetch_profile_videos", side_effect=fetch
        ), patch.object(creator_brain_backfill, "_empty_runs_to_finish", return_value=2):
            first = asyncio.run(
                creator_brain_backfill.run_daily_batch(creator_id=CREATOR_A, handle="jacob")
            )
            # One empty run isn't proof the catalogue ended.
            self.assertFalse(first.get("backfill_complete"))
            second = asyncio.run(
                creator_brain_backfill.run_daily_batch(creator_id=CREATOR_A, handle="jacob")
            )

        self.assertEqual(second["status"], "no_new_videos")
        self.assertTrue(second["backfill_complete"])
        self.assertTrue(db.tables["creator_sources"][0]["backfill_complete"])

    def test_batch_walks_newest_first(self):
        db = _db(creator_sources=[_source()])
        items = [
            _video("newest", "2026-07-10T00:00:00+00:00"),
            _video("oldest", "2026-01-01T00:00:00+00:00"),
            _video("middle", "2026-04-01T00:00:00+00:00"),
        ]

        async def fetch(handle, **kwargs):
            return items

        async def noop_t(**kwargs):
            return {"transcribed": 0, "failed": 0}

        async def noop_i(**kwargs):
            return {"indexed": 0, "chunks": 0, "failed": 0}

        with _wired(db), patch(
            "app.services.apify_tiktok_profile.fetch_profile_videos", side_effect=fetch
        ), patch(
            "app.services.creator_brain_ingest.transcribe_pending", side_effect=noop_t
        ), patch(
            "app.services.creator_brain_ingest.index_pending", side_effect=noop_i
        ), patch.object(creator_brain_backfill, "daily_video_cap", return_value=2):
            asyncio.run(
                creator_brain_backfill.run_daily_batch(creator_id=CREATOR_A, handle="jacob")
            )

        stored = {r["external_id"] for r in db.tables["content_items"]}
        self.assertEqual(stored, {"newest", "middle"})
        source = db.tables["creator_sources"][0]
        # Depth watermark = oldest claimed in this batch (middle, not newest).
        self.assertEqual(source["last_processed_video_id"], "middle")
        self.assertEqual(source["last_processed_posted_at"], "2026-04-01T00:00:00+00:00")

    def test_creates_a_source_row_when_none_exists(self):
        db = _db(creator_sources=[])

        async def fetch(handle, **kwargs):
            return []

        with _wired(db), patch(
            "app.services.apify_tiktok_profile.fetch_profile_videos", side_effect=fetch
        ):
            asyncio.run(
                creator_brain_backfill.run_daily_batch(creator_id=CREATOR_A, handle="@jacob")
            )
        rows = db.tables["creator_sources"]
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["source_value"], "jacob")


class RetryQueueTests(unittest.TestCase):
    def test_attempts_back_off_then_park(self):
        from app.services import creator_brain_jobs_db as jobs_db

        db = _db(
            content_items=[
                {"id": "a", "creator_id": CREATOR_A, "process_attempts": 0}
            ]
        )
        with _wired(db):
            first = jobs_db.record_attempt("a", stage="transcript", failed=True, max_attempts=3)
            self.assertFalse(first["parked"])
            self.assertIsNotNone(db.tables["content_items"][0]["next_retry_at"])

            jobs_db.record_attempt("a", stage="transcript", failed=True, max_attempts=3)
            third = jobs_db.record_attempt("a", stage="transcript", failed=True, max_attempts=3)

        self.assertTrue(third["parked"])
        # Parked: no further retry scheduled.
        self.assertIsNone(db.tables["content_items"][0]["next_retry_at"])

    def test_success_clears_the_retry_state(self):
        from app.services import creator_brain_jobs_db as jobs_db

        db = _db(
            content_items=[
                {
                    "id": "a",
                    "creator_id": CREATOR_A,
                    "process_attempts": 2,
                    "next_retry_at": "2026-07-01T00:00:00+00:00",
                    "last_error_stage": "transcript",
                }
            ]
        )
        with _wired(db):
            jobs_db.record_attempt("a", stage="transcript", failed=False)
        row = db.tables["content_items"][0]
        self.assertIsNone(row["next_retry_at"])
        self.assertIsNone(row["last_error_stage"])

    def test_due_retries_excludes_future_backoff(self):
        past = (datetime.now(timezone.utc) - timedelta(hours=1)).isoformat()
        future = (datetime.now(timezone.utc) + timedelta(hours=5)).isoformat()
        db = _db(
            content_items=[
                {
                    "id": "due",
                    "creator_id": CREATOR_A,
                    "platform": "tiktok",
                    "transcript_status": "failed",
                    "next_retry_at": past,
                },
                {
                    "id": "not-yet",
                    "creator_id": CREATOR_A,
                    "platform": "tiktok",
                    "transcript_status": "failed",
                    "next_retry_at": future,
                },
                {
                    "id": "parked",
                    "creator_id": CREATOR_A,
                    "platform": "tiktok",
                    "transcript_status": "failed",
                    "next_retry_at": None,
                },
            ]
        )
        with _wired(db):
            due = creator_brain_backfill.due_retries(CREATOR_A)
        self.assertEqual([r["id"] for r in due], ["due"])


# ── profile ──────────────────────────────────────────────────────────────


class ProfileTests(unittest.TestCase):
    def _chunk(self, text: str, topic: str = "training_principles", video: str = "v1"):
        from app.services.creator_brain_retrieval import BrainChunk

        return BrainChunk(
            chunk_id=f"c-{text[:6]}-{video}",
            source_id=f"src-{video}",
            content_item_id=None,
            text=text,
            chunk_type=None,
            source_type="tiktok_video",
            external_video_id=video,
            source_url=None,
            similarity=0.7,
            topic=topic,
        )

    def test_knowledge_pass_filters_to_belief_topics(self):
        db = _db()
        captured: List[Any] = []

        async def fake_search(query, *, creator_id, top_k=8, topics=None, **kwargs):
            captured.append(topics)
            return [self._chunk("train each muscle twice a week")]

        async def fake_llm(*a, **k):
            return {"core_beliefs": ["Train each muscle 2x/week"], "confidence_level": "high"}

        with _wired(db), patch(
            "app.services.creator_brain_retrieval.search", side_effect=fake_search
        ), patch("app.services.llm_json.chat_json", side_effect=fake_llm):
            asyncio.run(
                creator_brain_profile.build_knowledge(creator_id=CREATOR_A, handle="jacob")
            )

        self.assertTrue(captured)
        for topics in captured:
            self.assertIn("training_principles", topics)
            # Motivation is delivery, not belief.
            self.assertNotIn("motivation", topics)

    def test_tone_pass_is_not_topic_filtered(self):
        """Voice lives in every chunk; filtering by topic is what breaks it."""
        db = _db()
        captured: List[Any] = []

        async def fake_search(query, *, creator_id, top_k=8, topics=None, **kwargs):
            captured.append(topics)
            return [self._chunk("alright so listen up")]

        async def fake_llm(*a, **k):
            return {"rules": ["Open with a blunt claim"], "tone": "blunt"}

        with _wired(db), patch(
            "app.services.creator_brain_retrieval.search", side_effect=fake_search
        ), patch("app.services.llm_json.chat_json", side_effect=fake_llm):
            asyncio.run(creator_brain_profile.build_tone(creator_id=CREATOR_A, handle="jacob"))

        self.assertTrue(captured)
        self.assertTrue(all(t is None for t in captured))

    def test_tone_prompt_receives_no_topic_metadata(self):
        """Nothing should nudge the voice pass toward subject matter."""
        db = _db()
        payloads: List[Any] = []

        async def fake_search(query, **kwargs):
            return [self._chunk("alright so listen up", topic="nutrition_beliefs")]

        async def capture_llm(prompt, payload, **kwargs):
            payloads.append(payload)
            return {"rules": []}

        with _wired(db), patch(
            "app.services.creator_brain_retrieval.search", side_effect=fake_search
        ), patch("app.services.llm_json.chat_json", side_effect=capture_llm):
            asyncio.run(creator_brain_profile.build_tone(creator_id=CREATOR_A))

        self.assertIn("excerpts", payloads[0])
        # Plain strings, no topic labels.
        self.assertTrue(all(isinstance(e, str) for e in payloads[0]["excerpts"]))

    def test_knowledge_and_tone_failures_are_independent(self):
        db = _db()

        async def fake_search(query, *, creator_id, top_k=8, topics=None, **kwargs):
            return [self._chunk("some text")]

        calls = {"n": 0}

        async def flaky_llm(prompt, payload, **kwargs):
            calls["n"] += 1
            if "PHILOSOPHY" in prompt or "core_beliefs" in prompt:
                raise RuntimeError("knowledge model down")
            return {"rules": ["Be blunt"]}

        with _wired(db), patch(
            "app.services.creator_brain_retrieval.search", side_effect=fake_search
        ), patch("app.services.llm_json.chat_json", side_effect=flaky_llm):
            profile = asyncio.run(creator_brain_profile.build_profile(creator_id=CREATOR_A))

        # Tone survived the knowledge failure.
        self.assertTrue(profile.get("tone"))

    def test_example_selection_prefers_topic_then_quality(self):
        db = _db(
            creator_tone_examples=[
                {
                    "id": "1",
                    "creator_id": CREATOR_A,
                    "question": "q1",
                    "answer": "a1",
                    "topic": "nutrition_beliefs",
                    "quality_score": 0.5,
                },
                {
                    "id": "2",
                    "creator_id": CREATOR_A,
                    "question": "q2",
                    "answer": "a2",
                    "topic": "opinions",
                    "quality_score": 0.9,
                },
            ]
        )
        with _wired(db):
            picked = creator_brain_profile.select_examples(
                CREATOR_A, topic="nutrition_beliefs", limit=2
            )
        # Topic match leads even though its score is lower.
        self.assertEqual(picked[0]["id"], "1")
        self.assertEqual(len(picked), 2)

    def test_creator_replies_become_ground_truth_examples(self):
        db = _db(
            creator_audience_comments=[
                {
                    "id": "1",
                    "creator_id": CREATOR_A,
                    "video_external_id": "v1",
                    "external_comment_id": "c1",
                    "comment_text": "How many sets should I actually be doing per week?",
                    "is_creator_reply": False,
                },
                {
                    "id": "2",
                    "creator_id": CREATOR_A,
                    "video_external_id": "v1",
                    "external_comment_id": "c2",
                    "comment_text": "10-20 hard sets per muscle. More isn't better.",
                    "is_creator_reply": True,
                },
            ]
        )
        with _wired(db):
            result = asyncio.run(
                creator_brain_profile.mine_examples_from_creator_replies(creator_id=CREATOR_A)
            )
        self.assertEqual(result["stored"], 1)
        example = db.tables["creator_tone_examples"][0]
        self.assertEqual(example["source"], "creator_reply")
        # Ground truth needs no review.
        self.assertTrue(example["approved"])
        self.assertEqual(example["quality_score"], 0.9)

    def test_non_question_comments_are_not_paired(self):
        db = _db(
            creator_audience_comments=[
                {
                    "id": "1",
                    "creator_id": CREATOR_A,
                    "video_external_id": "v1",
                    "external_comment_id": "c1",
                    "comment_text": "love this",
                    "is_creator_reply": False,
                },
                {
                    "id": "2",
                    "creator_id": CREATOR_A,
                    "video_external_id": "v1",
                    "external_comment_id": "c2",
                    "comment_text": "thanks!",
                    "is_creator_reply": True,
                },
            ]
        )
        with _wired(db):
            result = asyncio.run(
                creator_brain_profile.mine_examples_from_creator_replies(creator_id=CREATOR_A)
            )
        self.assertEqual(result["stored"], 0)


# ── agent ────────────────────────────────────────────────────────────────


class AgentTests(unittest.TestCase):
    def _chunk(self, text: str, video: str = "v1"):
        from app.services.creator_brain_retrieval import BrainChunk

        return BrainChunk(
            chunk_id=f"c-{video}-{len(text)}",
            source_id=f"src-{video}",
            content_item_id=None,
            text=text,
            chunk_type=None,
            source_type="tiktok_video",
            external_video_id=video,
            source_url=f"https://tiktok.com/@x/video/{video}",
            similarity=0.7,
            topic="training_principles",
        )

    def test_refuses_to_answer_without_enough_creator_material(self):
        """Better to say nothing than to invent content in someone's name."""
        db = _db()

        async def fake_search(query, **kwargs):
            return []

        async def fake_llm(*a, **k):
            return {"topics": [], "intent": "advice", "search_queries": ["q"]}

        with _wired(db), patch(
            "app.services.creator_brain_retrieval.search", side_effect=fake_search
        ), patch("app.services.llm_json.chat_json", side_effect=fake_llm):
            result = asyncio.run(
                creator_brain_agent.answer(creator_id=CREATOR_A, question="how many sets?")
            )

        self.assertIsNone(result["answer"])
        self.assertEqual(result["reason"], "insufficient_creator_content")
        self.assertFalse(result["verification"]["grounded"])

    def test_answers_when_evidence_exists_and_reports_sources(self):
        db = _db()

        async def fake_search(query, **kwargs):
            return [self._chunk("10 to 20 hard sets per muscle per week", "v1"),
                    self._chunk("more is not better past that", "v2")]

        async def fake_llm(prompt, payload, **kwargs):
            if "Classify" in prompt:
                return {
                    "topics": ["training_principles"],
                    "intent": "advice",
                    "search_queries": ["weekly set volume"],
                }
            if "auditing" in prompt:
                return {"grounded": True, "unsupported_claims": [], "confidence": "high"}
            return {"answer": "10-20 hard sets. More isn't better.", "used_evidence": [0]}

        with _wired(db), patch(
            "app.services.creator_brain_retrieval.search", side_effect=fake_search
        ), patch("app.services.llm_json.chat_json", side_effect=fake_llm):
            result = asyncio.run(
                creator_brain_agent.answer(creator_id=CREATOR_A, question="how many sets?")
            )

        self.assertEqual(result["answer"], "10-20 hard sets. More isn't better.")
        self.assertTrue(result["verification"]["grounded"])
        self.assertEqual(len(result["sources"]), 1)
        self.assertEqual(result["sources"][0]["external_video_id"], "v1")

    def test_unsupported_claims_flip_grounded_to_false(self):
        db = _db()

        async def fake_search(query, **kwargs):
            return [self._chunk("train hard", "v1"), self._chunk("be consistent", "v2")]

        async def fake_llm(prompt, payload, **kwargs):
            if "Classify" in prompt:
                return {"topics": [], "intent": "advice", "search_queries": ["q"]}
            if "auditing" in prompt:
                return {
                    "grounded": True,  # model says yes...
                    "unsupported_claims": ["take 5g of creatine"],  # ...but lists one
                    "confidence": "medium",
                }
            return {"answer": "Train hard and take 5g of creatine.", "used_evidence": [0]}

        with _wired(db), patch(
            "app.services.creator_brain_retrieval.search", side_effect=fake_search
        ), patch("app.services.llm_json.chat_json", side_effect=fake_llm):
            result = asyncio.run(
                creator_brain_agent.answer(creator_id=CREATOR_A, question="what supplements?")
            )

        # Any listed unsupported claim overrides the model's own verdict.
        self.assertFalse(result["verification"]["grounded"])
        self.assertIn("take 5g of creatine", result["verification"]["unsupported_claims"])

    def test_failed_verification_is_not_reported_as_grounded(self):
        db = _db()

        async def fake_search(query, **kwargs):
            return [self._chunk("a"), self._chunk("b", "v2")]

        async def fake_llm(prompt, payload, **kwargs):
            if "Classify" in prompt:
                return {"topics": [], "intent": "advice", "search_queries": ["q"]}
            if "auditing" in prompt:
                raise RuntimeError("verifier down")
            return {"answer": "some answer", "used_evidence": []}

        with _wired(db), patch(
            "app.services.creator_brain_retrieval.search", side_effect=fake_search
        ), patch("app.services.llm_json.chat_json", side_effect=fake_llm):
            result = asyncio.run(
                creator_brain_agent.answer(creator_id=CREATOR_A, question="q?")
            )

        # None, not True — an unavailable audit is not a pass.
        self.assertIsNone(result["verification"]["grounded"])

    def test_agent_retrieval_never_asks_for_audience_comments(self):
        db = _db()
        captured: List[Dict[str, Any]] = []

        async def fake_search(query, **kwargs):
            captured.append(kwargs)
            return [self._chunk("x"), self._chunk("y", "v2")]

        async def fake_llm(prompt, payload, **kwargs):
            if "Classify" in prompt:
                return {"topics": [], "intent": "advice", "search_queries": ["q"]}
            if "auditing" in prompt:
                return {"grounded": True, "unsupported_claims": []}
            return {"answer": "a", "used_evidence": []}

        with _wired(db), patch(
            "app.services.creator_brain_retrieval.search", side_effect=fake_search
        ), patch("app.services.llm_json.chat_json", side_effect=fake_llm):
            asyncio.run(creator_brain_agent.answer(creator_id=CREATOR_A, question="q?"))

        # Default creator_authored_only=True must not be overridden anywhere.
        for kwargs in captured:
            self.assertNotEqual(kwargs.get("creator_authored_only"), False)

    def test_classification_failure_degrades_to_a_usable_plan(self):
        async def boom(*a, **k):
            raise RuntimeError("down")

        with patch("app.services.llm_json.chat_json", side_effect=boom):
            plan = asyncio.run(creator_brain_agent.classify("how many sets?"))
        self.assertEqual(plan["search_queries"], ["how many sets?"])
        self.assertEqual(plan["intent"], "advice")

    def test_safety_sensitive_questions_get_the_extra_clause(self):
        db = _db()
        prompts: List[str] = []

        async def fake_search(query, **kwargs):
            return [self._chunk("a"), self._chunk("b", "v2")]

        async def fake_llm(prompt, payload, **kwargs):
            prompts.append(prompt)
            if "Classify" in prompt:
                return {
                    "topics": ["injury_advice"],
                    "intent": "injury",
                    "is_safety_sensitive": True,
                    "search_queries": ["knee pain"],
                }
            if "auditing" in prompt:
                return {"grounded": True, "unsupported_claims": []}
            return {"answer": "a", "used_evidence": []}

        with _wired(db), patch(
            "app.services.creator_brain_retrieval.search", side_effect=fake_search
        ), patch("app.services.llm_json.chat_json", side_effect=fake_llm):
            asyncio.run(
                creator_brain_agent.answer(creator_id=CREATOR_A, question="my knee hurts")
            )

        self.assertTrue(any("do not\ndiagnose" in p or "diagnose" in p for p in prompts))

    def test_empty_question_is_rejected(self):
        with self.assertRaises(ValueError):
            asyncio.run(creator_brain_agent.answer(creator_id=CREATOR_A, question="   "))


# ── FAQ discovery ────────────────────────────────────────────────────────


class FaqTests(unittest.TestCase):
    def test_clusters_are_stored_from_audience_questions_only(self):
        db = _db(
            creator_audience_comments=[
                {
                    "id": "1",
                    "creator_id": CREATOR_A,
                    "comment_text": "how many sets per week?",
                    "is_creator_reply": False,
                    "like_count": 50,
                },
                {
                    "id": "2",
                    "creator_id": CREATOR_A,
                    "comment_text": "whats the ideal weekly set count?",
                    "is_creator_reply": False,
                    "like_count": 30,
                },
                {
                    "id": "3",
                    "creator_id": CREATOR_A,
                    "comment_text": "10-20 sets, more isn't better",
                    "is_creator_reply": True,
                    "like_count": 90,
                },
            ]
        )

        captured: Dict[str, Any] = {}

        async def fake_llm(prompt, payload, **kwargs):
            captured["payload"] = payload
            return {
                "faqs": [
                    {
                        "question": "How many sets per week?",
                        "ask_count": 2,
                        "topic": "training_principles",
                        "examples": ["how many sets per week?"],
                    }
                ]
            }

        with _wired(db), patch("app.services.llm_json.chat_json", side_effect=fake_llm):
            result = asyncio.run(creator_brain_comments.discover_faqs(creator_id=CREATOR_A))

        self.assertEqual(result["stored"], 1)
        # The creator's own reply must not be mined as an audience question.
        self.assertNotIn(
            "10-20 sets, more isn't better", captured["payload"]["comments"]
        )
        self.assertEqual(len(captured["payload"]["comments"]), 2)

    def test_no_questions_means_no_llm_call(self):
        db = _db(
            creator_audience_comments=[
                {
                    "id": "1",
                    "creator_id": CREATOR_A,
                    "comment_text": "great video",
                    "is_creator_reply": False,
                }
            ]
        )
        called = {"n": 0}

        async def fake_llm(*a, **k):
            called["n"] += 1
            return {}

        with _wired(db), patch("app.services.llm_json.chat_json", side_effect=fake_llm):
            result = asyncio.run(creator_brain_comments.discover_faqs(creator_id=CREATOR_A))
        self.assertEqual(result, {"clusters": 0, "stored": 0})
        self.assertEqual(called["n"], 0)

    def test_llm_failure_is_non_fatal(self):
        db = _db(
            creator_audience_comments=[
                {
                    "id": "1",
                    "creator_id": CREATOR_A,
                    "comment_text": "how many sets?",
                    "is_creator_reply": False,
                },
                {
                    "id": "2",
                    "creator_id": CREATOR_A,
                    "comment_text": "what about reps?",
                    "is_creator_reply": False,
                },
            ]
        )

        async def boom(*a, **k):
            raise RuntimeError("down")

        with _wired(db), patch("app.services.llm_json.chat_json", side_effect=boom):
            result = asyncio.run(creator_brain_comments.discover_faqs(creator_id=CREATOR_A))
        self.assertEqual(result, {"clusters": 0, "stored": 0})


# ── single-video debug ───────────────────────────────────────────────────


class SingleVideoTests(unittest.TestCase):
    def test_url_parsing_for_both_platforms(self):
        from app.services import creator_brain_single_video as svc

        self.assertEqual(
            svc._video_id_from_url("https://www.tiktok.com/@jacob/video/7412345678901", "tiktok"),
            "7412345678901",
        )
        self.assertEqual(
            svc._video_id_from_url(
                "https://www.instagram.com/reel/Cx1y2Z3aBcD/?utm_source=ig", "instagram"
            ),
            "Cx1y2Z3aBcD",
        )
        self.assertEqual(svc._platform_from_url("https://instagram.com/reel/x"), "instagram")
        self.assertEqual(svc._platform_from_url("https://tiktok.com/@a/video/1"), "tiktok")

    def test_bad_url_fails_at_the_first_stage(self):
        from app.services import creator_brain_single_video as svc

        report = asyncio.run(
            svc.run_single_video(creator_id=CREATOR_A, video_url="not-a-url")
        )
        self.assertFalse(report["ok"])
        self.assertEqual(report["first_failure"], "identify")

    def test_unparseable_video_id_stops_before_touching_the_db(self):
        from app.services import creator_brain_single_video as svc

        report = asyncio.run(
            svc.run_single_video(creator_id=CREATOR_A, video_url="https://example.com/x")
        )
        self.assertFalse(report["ok"])
        self.assertEqual(report["first_failure"], "identify")

    def test_short_transcript_is_flagged_not_silently_accepted(self):
        from app.services import creator_brain_single_video as svc

        db = _db()

        class _Result:
            text = "hey"
            model = "whisper-1"
            language = "en"
            audio_state = "audio_present"

        async def fake_transcribe(url):
            return _Result()

        with _wired(db), patch(
            "app.services.transcribe_only.transcribe_tiktok_url", side_effect=fake_transcribe
        ), patch("app.services.chunking.chunk_transcript", return_value=[]):
            report = asyncio.run(
                svc.run_single_video(
                    creator_id=CREATOR_A,
                    video_url="https://www.tiktok.com/@jacob/video/7412345678901",
                    include_comments=False,
                )
            )

        transcript_stage = next(s for s in report["stages"] if s["stage"] == "transcript")
        self.assertTrue(transcript_stage["ok"])
        self.assertFalse(transcript_stage["data"]["looks_healthy"])
        self.assertIn("check audio extraction", transcript_stage["detail"])


if __name__ == "__main__":
    unittest.main()
