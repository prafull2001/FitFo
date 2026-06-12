from __future__ import annotations

import unittest
from datetime import datetime, timezone
from unittest.mock import AsyncMock, patch

from fastapi import HTTPException

from app.routers import chat
from app.services import corpus_chat


def _completed_workout_row(user_id: str = "user-1") -> dict:
    return {
        "id": "completed-1",
        "user_id": user_id,
        "title": "Push day",
        "completed_at": datetime.now(timezone.utc).isoformat(),
        "average_rest_seconds": 90,
        "workout_plan": {"muscle_groups": ["chest"]},
        "exercises": [
            {
                "name": "Bench Press",
                "restSeconds": 90,
                "sets": [
                    {
                        "completed": True,
                        "loggedWeight": "185",
                        "loggedReps": "8",
                        "rir": "1",
                        "weightUnit": "lb",
                    },
                ],
            },
        ],
    }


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
            patch(
                "app.routers.chat.supabase_db.list_completed_workouts",
                return_value=[],
            ),
            patch(
                "app.routers.chat.corpus_chat.answer",
                new=AsyncMock(return_value=result),
            ),
        ):
            response = await chat.chat(body, profile_id="user-1")

        self.assertEqual(response.answer, "Keep moving.")
        self.assertEqual(response.citations, [])
        self.assertEqual(response.retrieval, [])

    async def test_chat_passes_recovery_context_scoped_to_current_user(self) -> None:
        body = chat.ChatRequest(
            message="When should I train chest again?",
            creator_id="not-the-profile-id",
        )
        result = corpus_chat.ChatResult(
            answer="Chest is still recovering.",
            citations=[],
            retrieval=[],
            model="test-model",
        )
        answer_mock = AsyncMock(return_value=result)

        with (
            patch(
                "app.routers.chat.supabase_db.get_profile_by_id",
                return_value={"id": "user-1"},
            ),
            patch(
                "app.routers.chat.supabase_db.list_completed_workouts",
                return_value=[_completed_workout_row("user-1")],
            ) as list_completed,
            patch("app.routers.chat.corpus_chat.answer", new=answer_mock),
        ):
            await chat.chat(body, profile_id="user-1")

        list_completed.assert_called_once_with("user-1")
        kwargs = answer_mock.await_args.kwargs
        context = kwargs["recovery_context"]
        self.assertTrue(context.available)
        self.assertIn("Recovery Map Context for authenticated user only", context.prompt_block)
        self.assertIn("Chest", context.prompt_block)
        self.assertEqual(kwargs["creator_id"], "not-the-profile-id")

    async def test_chat_passes_missing_recovery_data_fallback_context(self) -> None:
        body = chat.ChatRequest(message="Why am I not recovered?")
        result = corpus_chat.ChatResult(
            answer="I need more logged sets first.",
            citations=[],
            retrieval=[],
            model="test-model",
        )
        answer_mock = AsyncMock(return_value=result)

        with (
            patch(
                "app.routers.chat.supabase_db.get_profile_by_id",
                return_value={"id": "user-1"},
            ),
            patch(
                "app.routers.chat.supabase_db.list_completed_workouts",
                return_value=[],
            ),
            patch("app.routers.chat.corpus_chat.answer", new=answer_mock),
        ):
            await chat.chat(body, profile_id="user-1")

        context = answer_mock.await_args.kwargs["recovery_context"]
        self.assertFalse(context.available)
        self.assertIn("no meaningful logged set data", context.prompt_block)

    async def test_chat_recovery_context_load_failure_uses_fallback(self) -> None:
        body = chat.ChatRequest(message="Should I lift today?")
        result = corpus_chat.ChatResult(
            answer="I cannot see recovery right now.",
            citations=[],
            retrieval=[],
            model="test-model",
        )
        answer_mock = AsyncMock(return_value=result)

        with (
            patch(
                "app.routers.chat.supabase_db.get_profile_by_id",
                return_value={"id": "user-1"},
            ),
            patch(
                "app.routers.chat.supabase_db.list_completed_workouts",
                side_effect=RuntimeError("database unavailable"),
            ),
            patch("app.routers.chat.corpus_chat.answer", new=answer_mock),
        ):
            await chat.chat(body, profile_id="user-1")

        context = answer_mock.await_args.kwargs["recovery_context"]
        self.assertFalse(context.available)
        self.assertIn("could not be loaded", context.prompt_block)

    async def test_chat_does_not_load_recovery_for_missing_account(self) -> None:
        body = chat.ChatRequest(message="What muscle groups are fatigued?")
        answer_mock = AsyncMock()

        with (
            patch("app.routers.chat.supabase_db.get_profile_by_id", return_value=None),
            patch("app.routers.chat.supabase_db.list_completed_workouts") as list_completed,
            patch("app.routers.chat.corpus_chat.answer", new=answer_mock),
        ):
            with self.assertRaises(HTTPException) as exc:
                await chat.chat(body, profile_id="user-1")

        self.assertEqual(exc.exception.status_code, 401)
        list_completed.assert_not_called()
        answer_mock.assert_not_awaited()


if __name__ == "__main__":
    unittest.main()
