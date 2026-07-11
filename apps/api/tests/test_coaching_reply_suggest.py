"""Coach inbox AI reply suggestions."""

from __future__ import annotations

import unittest
from unittest import mock

from app.services import coaching_reply_suggest as crs


def _msg(body: str, *, is_coach: bool, attachments=None) -> dict:
    return {
        "content": body,
        "author": {"id": "a", "name": "x", "is_coach": is_coach},
        "attachments": attachments or [],
    }


class TranscriptTests(unittest.TestCase):
    def test_labels_and_order(self):
        lines = crs.build_transcript(
            [
                _msg("hey coach", is_coach=False),
                _msg("what's up", is_coach=True),
                _msg("what calories should I eat?", is_coach=False),
            ]
        )
        self.assertEqual(
            lines,
            [
                "Client: hey coach",
                "Coach: what's up",
                "Client: what calories should I eat?",
            ],
        )

    def test_attachment_only_message_gets_placeholder(self):
        lines = crs.build_transcript([_msg("", is_coach=False, attachments=[{"url": "x"}])])
        self.assertEqual(lines, ["Client: [sent an attachment]"])

    def test_window_and_truncation(self):
        messages = [_msg(f"m{i}", is_coach=False) for i in range(40)]
        messages.append(_msg("x" * 2000, is_coach=False))
        lines = crs.build_transcript(messages)
        self.assertEqual(len(lines), crs._TRANSCRIPT_MESSAGES)
        self.assertLessEqual(len(lines[-1]), len("Client: ") + crs._MAX_MESSAGE_CHARS)


class SuggestReplyTests(unittest.IsolatedAsyncioTestCase):
    def _patch_thread(self, messages):
        patches = [
            mock.patch.object(crs.coaching_chat, "_coach_owns_client", return_value=True),
            mock.patch.object(crs.coaching_chat_store, "list_messages", return_value=messages),
            mock.patch.object(crs.coaching_chat_store, "to_chat_messages", side_effect=lambda rows, coach_id: rows),
            mock.patch.object(crs.coaching_chat, "format_chat_message", side_effect=lambda m: m),
            mock.patch.object(crs, "build_client_context", return_value={"client_name": "Hermann"}),
        ]
        for p in patches:
            p.start()
            self.addCleanup(p.stop)

    async def test_happy_path_returns_suggestion_and_focus(self):
        self._patch_thread(
            [
                _msg("is there a way to review my plan?", is_coach=False),
                _msg("tell me my calories", is_coach=False),
            ]
        )
        chat_json = mock.AsyncMock(
            return_value={"reply": "text me screenshots. aim for 2450 cal", "focus": ["calories", "plan review", "", "extra", "more"]}
        )
        with mock.patch.object(crs.llm_json, "chat_json", chat_json):
            result = await crs.suggest_reply({"id": "coach-1", "name": "Jacob"}, "client-1")

        self.assertEqual(result["suggestion"], "text me screenshots. aim for 2450 cal")
        self.assertEqual(result["focus"], ["calories", "plan review", "extra"])  # blanks dropped, capped at 3
        payload = chat_json.await_args.args[1]
        self.assertIn("Client: tell me my calories", payload["conversation_oldest_to_newest"])
        self.assertEqual(payload["client_context"], {"client_name": "Hermann"})
        self.assertEqual(payload["coach_name"], "Jacob")

    async def test_not_my_client_raises_permission_error(self):
        with mock.patch.object(crs.coaching_chat, "_coach_owns_client", return_value=False):
            with self.assertRaises(PermissionError):
                await crs.suggest_reply({"id": "coach-1"}, "client-9")

    async def test_thread_with_only_coach_messages_is_rejected(self):
        self._patch_thread([_msg("welcome aboard!", is_coach=True)])
        with self.assertRaises(ValueError):
            await crs.suggest_reply({"id": "coach-1"}, "client-1")

    async def test_empty_llm_reply_raises_unavailable(self):
        self._patch_thread([_msg("hello?", is_coach=False)])
        with mock.patch.object(crs.llm_json, "chat_json", mock.AsyncMock(return_value={})):
            with self.assertRaises(crs.SuggestionUnavailable):
                await crs.suggest_reply({"id": "coach-1"}, "client-1")


class SuggestOutreachTests(unittest.IsolatedAsyncioTestCase):
    async def test_outreach_returns_llm_draft(self):
        with (
            mock.patch.object(crs.coaching_chat, "_coach_owns_client", return_value=True),
            mock.patch.object(crs, "build_client_context", return_value={"client_name": "Kyle"}),
            mock.patch.object(
                crs.llm_json,
                "chat_json",
                mock.AsyncMock(return_value={"message": "yo kyle, let's lock one session", "focus": ["workouts"]}),
            ),
        ):
            result = await crs.suggest_outreach(
                {"id": "coach-1", "name": "Jacob"},
                "client-1",
                reason="no_workouts",
            )
        self.assertIn("kyle", result["suggestion"].lower())
        self.assertEqual(result["reason"], "no_workouts")

    async def test_outreach_falls_back_to_template_when_llm_empty(self):
        with (
            mock.patch.object(crs.coaching_chat, "_coach_owns_client", return_value=True),
            mock.patch.object(crs, "build_client_context", return_value={"client_name": "Kyle"}),
            mock.patch.object(crs, "_client_row", return_value={"name": "Kyle Miller"}),
            mock.patch.object(crs.llm_json, "chat_json", mock.AsyncMock(return_value={})),
        ):
            result = await crs.suggest_outreach(
                {"id": "coach-1", "name": "Jacob"},
                "client-1",
                reason="no_workouts",
            )
        self.assertIn("Kyle", result["suggestion"])
        self.assertEqual(result["reason"], "no_workouts")


if __name__ == "__main__":
    unittest.main()
