from __future__ import annotations

import unittest
from datetime import datetime, timezone
from unittest.mock import AsyncMock, patch

from fastapi import HTTPException

from app.routers import chat
from app.services import ai_coach_selection, corpus_chat


def _pro_profile() -> dict:
    return {"id": "user-1", "email": "pro@fitfo.app"}


def _selection_row() -> dict:
    return {
        "profile_id": "user-1",
        "coach_id": "coach-1",
        "creator_id": "creator-1",
        "coach_name": "Jacob",
        "can_switch": False,
        "locked_until": datetime.now(timezone.utc).isoformat(),
    }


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
    async def test_chat_requires_fitfo_pro(self) -> None:
        body = chat.ChatRequest(message="hello coach")

        with (
            patch(
                "app.routers.chat.supabase_db.get_profile_by_id",
                return_value={"id": "user-1"},
            ),
            patch(
                "app.routers.chat.fitfo_pro_access.profile_has_fitfo_pro_access",
                return_value=False,
            ),
        ):
            with self.assertRaises(HTTPException) as exc:
                await chat.chat(body, profile_id="user-1")

        self.assertEqual(exc.exception.status_code, 403)

    async def test_chat_allows_no_ai_coach_selection(self) -> None:
        body = chat.ChatRequest(message="hello coach")
        result = corpus_chat.ChatResult(
            answer="Keep moving.",
            citations=[],
            retrieval=[],
            model="test-model",
        )
        answer_mock = AsyncMock(return_value=result)

        with (
            patch(
                "app.routers.chat.supabase_db.get_profile_by_id",
                return_value=_pro_profile(),
            ),
            patch(
                "app.routers.chat.fitfo_pro_access.profile_has_fitfo_pro_access",
                return_value=True,
            ),
            patch(
                "app.routers.chat.ai_coach_selection.resolve_creator_for_chat",
                return_value=(None, {"coach_name": "Coach", "creator_id": None}),
            ),
            patch("app.routers.chat.corpus_chat.answer", new=answer_mock),
            patch(
                "app.routers.chat.supabase_db.list_completed_workouts",
                return_value=[],
            ),
            patch(
                "app.routers.chat.recovery_map.build_prompt_context",
                return_value=None,
            ),
        ):
            resp = await chat.chat(body, profile_id="user-1")

        self.assertEqual(resp.answer, "Keep moving.")
        self.assertEqual(answer_mock.await_args.kwargs.get("creator_id"), None)
        self.assertEqual(answer_mock.await_args.kwargs.get("coach_name"), "Coach")

    async def test_chat_uses_locked_creator_and_coach_name(self) -> None:
        body = chat.ChatRequest(message="hello coach", creator_id="other-creator")
        result = corpus_chat.ChatResult(
            answer="Keep moving.",
            citations=[],
            retrieval=[],
            model="test-model",
        )
        answer_mock = AsyncMock(return_value=result)

        with (
            patch(
                "app.routers.chat.supabase_db.get_profile_by_id",
                return_value=_pro_profile(),
            ),
            patch(
                "app.routers.chat.fitfo_pro_access.profile_has_fitfo_pro_access",
                return_value=True,
            ),
            patch(
                "app.routers.chat.ai_coach_selection.resolve_creator_for_chat",
                return_value=("creator-1", _selection_row()),
            ),
            patch(
                "app.routers.chat.supabase_db.list_completed_workouts",
                return_value=[],
            ),
            patch("app.routers.chat.corpus_chat.answer", new=answer_mock),
        ):
            response = await chat.chat(body, profile_id="user-1")

        self.assertEqual(response.answer, "Keep moving.")
        kwargs = answer_mock.await_args.kwargs
        self.assertEqual(kwargs["creator_id"], "creator-1")
        self.assertEqual(kwargs["coach_name"], "Jacob")

    async def test_chat_passes_recovery_context_scoped_to_current_user(self) -> None:
        body = chat.ChatRequest(message="When should I train chest again?")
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
                return_value=_pro_profile(),
            ),
            patch(
                "app.routers.chat.fitfo_pro_access.profile_has_fitfo_pro_access",
                return_value=True,
            ),
            patch(
                "app.routers.chat.ai_coach_selection.resolve_creator_for_chat",
                return_value=("creator-1", _selection_row()),
            ),
            patch(
                "app.routers.chat.supabase_db.list_completed_workouts",
                return_value=[_completed_workout_row("user-1")],
            ) as list_completed,
            patch("app.routers.chat.corpus_chat.answer", new=answer_mock),
        ):
            await chat.chat(body, profile_id="user-1")

        list_completed.assert_called_once_with("user-1", limit=60)
        kwargs = answer_mock.await_args.kwargs
        context = kwargs["recovery_context"]
        self.assertTrue(context.available)
        self.assertIn("Recovery Map Context for authenticated user only", context.prompt_block)
        self.assertIn("Chest", context.prompt_block)
        self.assertEqual(kwargs["creator_id"], "creator-1")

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
                return_value=_pro_profile(),
            ),
            patch(
                "app.routers.chat.fitfo_pro_access.profile_has_fitfo_pro_access",
                return_value=True,
            ),
            patch(
                "app.routers.chat.ai_coach_selection.resolve_creator_for_chat",
                return_value=("creator-1", _selection_row()),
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
                return_value=_pro_profile(),
            ),
            patch(
                "app.routers.chat.fitfo_pro_access.profile_has_fitfo_pro_access",
                return_value=True,
            ),
            patch(
                "app.routers.chat.ai_coach_selection.resolve_creator_for_chat",
                return_value=("creator-1", _selection_row()),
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
