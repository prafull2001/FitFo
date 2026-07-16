"""Unit tests for join-nurture draft helpers (no LLM / DB)."""

from __future__ import annotations

import unittest

from app.services import coaching_nurture_drafts as nurture


class FallbackMessagesTests(unittest.TestCase):
    def test_fallback_asks_for_intake_when_missing(self):
        messages = nurture._fallback_messages(
            {"preferred_name": "Mark", "name": "Mark Purcell"},
            {},
        )
        self.assertEqual(len(messages), 2)
        self.assertIn("Mark", messages[0]["body"])
        self.assertIn("intake", messages[1]["body"].lower())

    def test_fallback_uses_goal_when_intake_present(self):
        messages = nurture._fallback_messages(
            {"preferred_name": "Omar"},
            {"intake": {"goal": "recomp"}},
        )
        self.assertIn("recomp", messages[0]["body"])
        self.assertNotIn("intake", messages[1]["body"].lower())


class FormatDraftTests(unittest.TestCase):
    def test_format_draft_includes_client_name(self):
        out = nurture.format_draft(
            {
                "id": "d1",
                "coach_id": "c1",
                "client_id": "cl1",
                "kind": "join",
                "sequence_index": 0,
                "body": "Yo",
                "status": "pending",
                "focus": ["welcome"],
            },
            client={"preferred_name": "Jesse", "name": "Jesse Smith"},
        )
        self.assertEqual(out["client_name"], "Jesse")
        self.assertEqual(out["body"], "Yo")
        self.assertEqual(out["focus"], ["welcome"])


if __name__ == "__main__":
    unittest.main()
