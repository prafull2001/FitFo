"""Program message notes — chat asks surfaced in the program editor."""

from __future__ import annotations

import unittest
from unittest import mock

from app.services import coaching_program_notes as cpn


def _msg(mid: str, body: str, *, is_coach: bool, created_at: str) -> dict:
    return {
        "id": mid,
        "content": body,
        "created_at": created_at,
        "author": {"id": mid, "name": "x", "is_coach": is_coach},
        "attachments": [],
    }


SINCE = "2026-07-01T00:00:00Z"


class TimestampHelperTests(unittest.TestCase):
    def test_same_instant_tolerates_format(self):
        self.assertTrue(cpn._same_instant("2026-07-01T00:00:00Z", "2026-07-01T00:00:00+00:00"))
        self.assertTrue(cpn._same_instant(None, None))
        self.assertFalse(cpn._same_instant(None, SINCE))
        self.assertFalse(cpn._same_instant("2026-07-01T00:00:00Z", "2026-07-02T00:00:00Z"))

    def test_window_filters_before_since(self):
        windowed = cpn._windowed_messages(
            [
                _msg("m1", "old ask", is_coach=False, created_at="2026-06-01T00:00:00Z"),
                _msg("m2", "wants pplppl", is_coach=False, created_at="2026-07-05T00:00:00Z"),
                _msg("m3", "sounds good", is_coach=True, created_at="2026-07-06T00:00:00Z"),
            ],
            SINCE,
        )
        ids = [m["id"] for m in windowed]
        self.assertEqual(ids, ["m2", "m3"])
        self.assertEqual(windowed[0]["role"], "client")
        self.assertEqual(windowed[1]["role"], "coach")


class CleanNotesTests(unittest.TestCase):
    def test_clamps_category_and_drops_bad_source_ids(self):
        cleaned = cpn._clean_notes(
            [
                {"text": "Wants PPLPPL", "category": "SPLIT", "source_message_id": "m2", "source_excerpt": "pplppl"},
                {"text": "mystery", "category": "not_a_category", "source_message_id": "ghost"},
                {"text": "", "category": "focus"},  # dropped: no text
            ],
            valid_message_ids={"m2", "m3"},
        )
        self.assertEqual(len(cleaned), 2)
        self.assertEqual(cleaned[0]["category"], "split")
        self.assertEqual(cleaned[0]["source_message_id"], "m2")
        self.assertEqual(cleaned[1]["category"], "other")  # unknown clamped
        self.assertIsNone(cleaned[1]["source_message_id"])  # hallucinated id dropped

    def test_caps_at_eight(self):
        raw = [{"text": f"n{i}", "category": "other"} for i in range(20)]
        self.assertEqual(len(cpn._clean_notes(raw, valid_message_ids=set())), 8)


class GetProgramNotesTests(unittest.IsolatedAsyncioTestCase):
    def _patch(self, messages, *, program_updated_at=SINCE, cache=None):
        patches = [
            mock.patch.object(cpn.coaching_chat, "_coach_owns_client", return_value=True),
            mock.patch.object(
                cpn.coaching_chat,
                "_direct_thread_scope",
                return_value=(["client-1"], ["coach-1"]),
            ),
            mock.patch.object(
                cpn.coaching_chat_store,
                "list_direct_messages_for_pairs",
                return_value=messages,
            ),
            mock.patch.object(cpn.coaching_chat_store, "to_chat_messages", side_effect=lambda rows, coach_id: rows),
            mock.patch.object(cpn.coaching_chat, "format_chat_message", side_effect=lambda m: m),
            mock.patch.object(
                cpn.coaching_programs,
                "list_client_programs",
                return_value=([{"updated_at": program_updated_at}] if program_updated_at else []),
            ),
            mock.patch.object(cpn, "_cache_row", return_value=cache),
            mock.patch.object(cpn, "_write_cache", return_value="gen-ts"),
        ]
        for p in patches:
            p.start()
            self.addCleanup(p.stop)

    async def test_extracts_notes_only_from_windowed_messages(self):
        self._patch(
            [
                _msg("m1", "good week of training", is_coach=False, created_at="2026-06-01T00:00:00Z"),
                _msg("m2", "wants pplppl, rest day saturday", is_coach=False, created_at="2026-07-05T00:00:00Z"),
                _msg("m3", "sounds good", is_coach=True, created_at="2026-07-06T00:00:00Z"),
            ]
        )
        chat_json = mock.AsyncMock(
            return_value={
                "notes": [
                    {"text": "Wants PPLPPL split", "category": "split", "source_message_id": "m2", "source_excerpt": "pplppl"},
                ]
            }
        )
        with mock.patch.object(cpn.llm_json, "chat_json", chat_json):
            result = await cpn.get_program_notes({"id": "coach-1"}, "client-1")

        self.assertFalse(result["stale"])
        self.assertEqual(len(result["notes"]), 1)
        self.assertEqual(result["notes"][0]["source_message_id"], "m2")
        sent = chat_json.await_args.args[1]["messages_oldest_to_newest"]
        self.assertEqual([m["id"] for m in sent], ["m2", "m3"])  # m1 excluded (before since_at)

    async def test_cache_hit_skips_llm(self):
        cached_notes = [{"text": "Wants PPLPPL", "category": "split", "source_message_id": "m2", "source_excerpt": None}]
        self._patch(
            [
                _msg("m2", "wants pplppl", is_coach=False, created_at="2026-07-05T00:00:00Z"),
            ],
            cache={
                "latest_message_id": "m2",
                "since_at": "2026-07-01T00:00:00+00:00",  # equal instant, different format
                "notes": cached_notes,
                "generated_at": "cached-ts",
            },
        )
        chat_json = mock.AsyncMock()
        with mock.patch.object(cpn.llm_json, "chat_json", chat_json):
            result = await cpn.get_program_notes({"id": "coach-1"}, "client-1")

        chat_json.assert_not_awaited()
        self.assertEqual(result["notes"], cached_notes)
        self.assertEqual(result["generated_at"], "cached-ts")

    async def test_cache_stale_when_program_updated(self):
        # Cache's since_at is stale vs the program's current updated_at → recompute
        # (the message is still after the new anchor, so it stays in the window).
        self._patch(
            [_msg("m2", "wants pplppl", is_coach=False, created_at="2026-07-11T00:00:00Z")],
            program_updated_at="2026-07-10T00:00:00Z",
            cache={
                "latest_message_id": "m2",
                "since_at": "2026-07-01T00:00:00Z",
                "notes": [{"text": "old"}],
                "generated_at": "old-ts",
            },
        )
        chat_json = mock.AsyncMock(return_value={"notes": []})
        with mock.patch.object(cpn.llm_json, "chat_json", chat_json):
            result = await cpn.get_program_notes({"id": "coach-1"}, "client-1")
        chat_json.assert_awaited_once()
        self.assertEqual(result["notes"], [])

    async def test_no_client_messages_returns_empty_without_llm(self):
        self._patch(
            [_msg("m3", "welcome aboard", is_coach=True, created_at="2026-07-06T00:00:00Z")]
        )
        chat_json = mock.AsyncMock()
        with mock.patch.object(cpn.llm_json, "chat_json", chat_json):
            result = await cpn.get_program_notes({"id": "coach-1"}, "client-1")
        chat_json.assert_not_awaited()
        self.assertEqual(result["notes"], [])
        self.assertFalse(result["stale"])

    async def test_llm_failure_is_stale_and_empty(self):
        self._patch(
            [_msg("m2", "wants pplppl", is_coach=False, created_at="2026-07-05T00:00:00Z")]
        )
        with mock.patch.object(cpn.llm_json, "chat_json", mock.AsyncMock(side_effect=RuntimeError("boom"))):
            result = await cpn.get_program_notes({"id": "coach-1"}, "client-1")
        self.assertEqual(result["notes"], [])
        self.assertTrue(result["stale"])

    async def test_not_my_client_raises(self):
        with mock.patch.object(cpn.coaching_chat, "_coach_owns_client", return_value=False):
            with self.assertRaises(PermissionError):
                await cpn.get_program_notes({"id": "coach-1"}, "client-9")


if __name__ == "__main__":
    unittest.main()
