from __future__ import annotations

import unittest
from unittest.mock import AsyncMock, patch

from app.routers import chat
from app.services import corpus_chat


class ChatRouterTests(unittest.IsolatedAsyncioTestCase):
    async def test_chat_does_not_enforce_ai_coach_usage_limit(self) -> None:
        body = chat.ChatRequest(message="hello coach")
        result = corpus_chat.ChatResult(
            answer="Keep moving.",
            citations=[],
            retrieval=[],
            model="test-model",
        )

        with (
            patch(
                "app.routers.chat.supabase_db.get_profile_by_id",
                return_value={"id": "user-1"},
            ),
            patch(
                "app.routers.chat.supabase_db.get_ai_coach_usage_count",
                side_effect=AssertionError("coach usage count should not be read"),
            ),
            patch(
                "app.routers.chat.supabase_db.increment_ai_coach_usage",
                side_effect=AssertionError("coach usage should not be incremented"),
            ),
            patch("app.routers.chat.corpus_chat.answer", new=AsyncMock(return_value=result)),
        ):
            response = await chat.chat(body, profile_id="user-1")

        self.assertEqual(response.answer, "Keep moving.")
        self.assertEqual(response.citations, [])
        self.assertEqual(response.retrieval, [])


if __name__ == "__main__":
    unittest.main()
