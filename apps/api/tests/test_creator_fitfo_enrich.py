from __future__ import annotations

import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from app.services import apify_tiktok_comments, creator_fitfo_enrich


class CommentMappingTests(unittest.TestCase):
    def test_normalize_comment_picks_fields(self) -> None:
        raw = {
            "cid": "c-1",
            "text": "  drop a push pull legs split  ",
            "diggCount": 42,
            "repliesCount": 3,
            "user": {"uniqueId": "fan123"},
        }
        c = apify_tiktok_comments.normalize_comment(raw)
        self.assertEqual(c["id"], "c-1")
        self.assertEqual(c["text"], "drop a push pull legs split")
        self.assertEqual(c["like_count"], 42)
        self.assertEqual(c["reply_count"], 3)
        self.assertEqual(c["author_handle"], "fan123")

    def test_normalize_comment_defaults(self) -> None:
        c = apify_tiktok_comments.normalize_comment({})
        self.assertEqual(c["text"], "")
        self.assertEqual(c["like_count"], 0)
        self.assertIsNone(c["author_handle"])


def _fake_chat_json(type_value: str):
    """Return a chat_json side_effect that branches on the call label.

    `chat_json` is async, so `patch.object` replaces it with an AsyncMock; a sync
    side_effect that returns the dict is awaited correctly by the AsyncMock.
    """

    def _chat(system, payload, *, label, **kwargs):
        if label == "classify":
            return {
                "creator_type": type_value,
                "confidence": 0.9,
                "instructional_ratio": 0.8 if type_value == "type_a" else 0.1,
                "rationale": "test",
            }
        if label == "extract":
            return {
                "training_profile": {
                    "weekly_split": "PPL",
                    "training_frequency": "6x/week",
                    "muscle_priorities": ["chest", "back"],
                },
                "key_teaching_points": ["progressive overload"],
                "exercises": [{"name": "Bench", "target_muscles": ["chest"], "cues": []}],
            }
        if label == "cluster":
            return {
                "demand_clusters": [
                    {
                        "topic": "PPL split",
                        "frequency": 5,
                        "top_comments": ["drop your split"],
                        "total_likes": 120,
                        "buyer_intent": "high",
                        "product_opportunity": "Sell a PPL program",
                        "suggested_fitfo_object": "split",
                    }
                ],
                "suggested_products": ["PPL program"],
            }
        return {}

    return _chat


class EnrichBranchTests(unittest.IsolatedAsyncioTestCase):
    CREATOR = {
        "id": "creator-1",
        "platform": "tiktok",
        "handle": "rohancoach",
        "metadata": {"existing": "keep-me"},
    }

    async def _run(self, type_value: str):
        videos = [
            {"id": f"v{i}", "webVideoUrl": f"https://tiktok.com/v/{i}", "text": "leg day"}
            for i in range(3)
        ]
        comments_raw = [{"cid": "c1", "text": "drop your split", "diggCount": 10}]

        transcribe = AsyncMock(
            return_value=SimpleNamespace(
                text="do 3 sets", language="en", model="m", audio_state="audio_present"
            )
        )

        with (
            patch.object(
                creator_fitfo_enrich.corpus_db, "get_creator_by_id",
                return_value=dict(self.CREATOR),
            ),
            patch.object(
                creator_fitfo_enrich.apify_tiktok_profile, "fetch_profile_videos",
                AsyncMock(return_value=videos),
            ),
            patch.object(
                creator_fitfo_enrich.apify_tiktok_comments, "fetch_comments",
                AsyncMock(return_value=comments_raw),
            ),
            patch.object(
                creator_fitfo_enrich.llm_json, "chat_json",
                side_effect=_fake_chat_json(type_value),
            ),
            patch.object(
                creator_fitfo_enrich.transcribe_only, "transcribe_tiktok_url",
                transcribe,
            ),
            patch.object(
                creator_fitfo_enrich.creator_library_db, "update_creator",
            ) as update_creator,
        ):
            result = await creator_fitfo_enrich.enrich_creator_fitfo("creator-1")
        return result, transcribe, update_creator

    async def test_type_a_transcribes_and_extracts(self) -> None:
        result, transcribe, update_creator = await self._run("type_a")

        self.assertEqual(result["creator_type"], "type_a")
        self.assertTrue(result["transcribed"])
        # Transcription runs once per scraped video URL (3 here).
        self.assertEqual(transcribe.await_count, 3)

        # The enrichment blob is merged into existing metadata, not clobbered.
        _, kwargs = update_creator.call_args
        meta = kwargs["fields"]["metadata"]
        self.assertEqual(meta["existing"], "keep-me")
        fitfo = meta["fitfo"]
        self.assertEqual(fitfo["creator_type"], "type_a")
        self.assertTrue(fitfo["transcribed"])
        self.assertEqual(fitfo["training_profile"]["weekly_split"], "PPL")
        self.assertEqual(len(fitfo["demand_clusters"]), 1)
        self.assertIn("rep_ranges", fitfo["missing_fields"])  # not filled

    async def test_type_b_skips_transcription(self) -> None:
        result, transcribe, update_creator = await self._run("type_b")

        self.assertEqual(result["creator_type"], "type_b")
        self.assertFalse(result["transcribed"])
        transcribe.assert_not_awaited()

        _, kwargs = update_creator.call_args
        fitfo = kwargs["fields"]["metadata"]["fitfo"]
        self.assertFalse(fitfo["transcribed"])
        # No transcripts → empty profile → most fields missing, clusters still built.
        self.assertEqual(len(fitfo["demand_clusters"]), 1)
        self.assertIn("weekly_split", fitfo["missing_fields"])

    async def test_manual_type_b_skips_classify_and_transcribe(self) -> None:
        videos = [
            {"id": "v1", "webVideoUrl": "https://tiktok.com/v/1", "text": "leg day"}
        ]
        comments_raw = [{"cid": "c1", "text": "drop your split", "diggCount": 10}]
        transcribe = AsyncMock(
            return_value=SimpleNamespace(
                text="do 3 sets", language="en", model="m", audio_state="audio_present"
            )
        )
        chat = AsyncMock(side_effect=_fake_chat_json("type_a"))

        with (
            patch.object(
                creator_fitfo_enrich.corpus_db,
                "get_creator_by_id",
                return_value=dict(self.CREATOR),
            ),
            patch.object(
                creator_fitfo_enrich.apify_tiktok_profile,
                "fetch_profile_videos",
                AsyncMock(return_value=videos),
            ),
            patch.object(
                creator_fitfo_enrich.apify_tiktok_comments,
                "fetch_comments",
                AsyncMock(return_value=comments_raw),
            ),
            patch.object(creator_fitfo_enrich.llm_json, "chat_json", chat),
            patch.object(
                creator_fitfo_enrich.transcribe_only,
                "transcribe_tiktok_url",
                transcribe,
            ),
            patch.object(
                creator_fitfo_enrich.creator_library_db,
                "update_creator",
            ) as update_creator,
        ):
            result = await creator_fitfo_enrich.enrich_creator_fitfo(
                "creator-1",
                creator_type_override="type_b",
            )

        self.assertEqual(result["creator_type"], "type_b")
        self.assertFalse(result["transcribed"])
        transcribe.assert_not_awaited()
        classify_calls = [c for c in chat.call_args_list if c.kwargs.get("label") == "classify"]
        self.assertEqual(len(classify_calls), 0)

        fitfo = update_creator.call_args.kwargs["fields"]["metadata"]["fitfo"]
        self.assertEqual(fitfo["creator_type_source"], "manual")
        self.assertEqual(fitfo["rationale"], "Manually selected in admin.")

    async def test_missing_creator_returns_not_found(self) -> None:
        with patch.object(
            creator_fitfo_enrich.corpus_db, "get_creator_by_id", return_value=None
        ):
            result = await creator_fitfo_enrich.enrich_creator_fitfo("nope")
        self.assertFalse(result["found"])
        self.assertEqual(result["error"], "not_found")


if __name__ == "__main__":
    unittest.main()
