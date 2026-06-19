from __future__ import annotations

import json
import os
import unittest
from unittest.mock import AsyncMock, patch

from app.services import corpus_chat, corpus_retrieval


class _FakeResponse:
    def __init__(self, payload: dict, status_code: int = 200) -> None:
        self._payload = payload
        self.status_code = status_code
        self.text = json.dumps(payload)

    def json(self) -> dict:
        return self._payload


class _FakeAsyncClient:
    def __init__(self, response: _FakeResponse, capture: dict | None = None) -> None:
        self.response = response
        self.capture = capture if capture is not None else {}

    async def __aenter__(self):
        return self

    async def __aexit__(self, exc_type, exc, tb):
        return False

    async def post(self, url: str, headers: dict, json: dict):
        self.capture["url"] = url
        self.capture["headers"] = headers
        self.capture["json"] = json
        return self.response


def _retrieval_chunk(text: str, *, chunk_id: str, similarity: float = 0.7) -> corpus_retrieval.RetrievedChunk:
    return corpus_retrieval.RetrievedChunk(
        chunk_id=chunk_id,
        source_id=f"src-{chunk_id}",
        chunk_text=text,
        chunk_type="tip",
        exercise=[],
        muscle_group=["arms"],
        equipment=[],
        goal=["hypertrophy"],
        source_url=f"https://www.tiktok.com/@jacoboestreichercoaching/video/{chunk_id}",
        creator_id="creator-uuid",
        similarity=similarity,
    )


class BuildContextBlockTests(unittest.TestCase):
    def test_indexes_chunks_starting_at_one(self) -> None:
        chunks = [
            _retrieval_chunk("first", chunk_id="a"),
            _retrieval_chunk("second", chunk_id="b"),
        ]
        block = corpus_chat._build_context_block(chunks)
        self.assertIn("[1] first", block)
        self.assertIn("[2] second", block)

    def test_empty_chunks_emits_explicit_marker(self) -> None:
        block = corpus_chat._build_context_block([])
        self.assertIn("no relevant", block.lower())

    def test_context_block_has_no_urls(self) -> None:
        chunks = [_retrieval_chunk("tip body", chunk_id="z")]
        block = corpus_chat._build_context_block(chunks)
        self.assertNotIn("http", block.lower())


class BuildWorkoutBlockTests(unittest.TestCase):
    def test_athlete_position_and_per_exercise_completion(self) -> None:
        workout = corpus_chat.WorkoutContext(
            title="Legs",
            completed_set_count=4,
            total_set_count=12,
            elapsed_sec=185,
            timer_paused=False,
            current_exercise_index=2,
            current_exercise_name="RDL",
            current_set_number=2,
            current_set_target_summary="8 reps target",
            current_set_logged_summary="185 lb · 10 reps",
            source_workout_id="sw_abc",
            exercises=[
                corpus_chat.WorkoutExerciseContext(
                    "Squat", 4, 8, None, 120, None, sets_completed=2,
                ),
                corpus_chat.WorkoutExerciseContext(
                    "RDL", 3, 8, None, 90, None, sets_completed=1,
                ),
            ],
        )
        block = corpus_chat._build_workout_block(workout)
        self.assertIsNotNone(block)
        assert block is not None
        self.assertIn("ATHLETE POSITION", block)
        self.assertIn("Sets logged vs planned: 4/12", block)
        self.assertIn("03:05", block)
        self.assertIn("Athlete focus: exercise 2 of 2 - RDL", block)
        self.assertIn("Working set #: 2 of 3", block)
        self.assertIn("saved/template id=sw_abc", block)
        self.assertIn("(2/4 sets done)", block)
        self.assertIn("(1/3 sets done)", block)

    def test_logged_sets_and_last_completed_summary(self) -> None:
        workout = corpus_chat.WorkoutContext(
            title="Push",
            last_completed_set_summary="Bench set 2: 185 lb · 8 reps",
            exercises=[
                corpus_chat.WorkoutExerciseContext(
                    name="Bench",
                    sets=3,
                    reps=8,
                    duration_sec=None,
                    rest_sec=120,
                    notes=None,
                    sets_completed=2,
                    logged_sets=[
                        corpus_chat.WorkoutLoggedSetContext(
                            set_number=1,
                            weight="135",
                            weight_unit="lb",
                            reps="10",
                            completed=True,
                        ),
                        corpus_chat.WorkoutLoggedSetContext(
                            set_number=2,
                            weight="185",
                            weight_unit="lb",
                            reps="8",
                            completed=True,
                        ),
                    ],
                ),
            ],
        )
        block = corpus_chat._build_workout_block(workout)
        self.assertIsNotNone(block)
        assert block is not None
        self.assertIn("Last completed set: Bench set 2: 185 lb · 8 reps", block)
        self.assertIn("logged: set 1 · 135 lb · 10 reps ✓", block)
        self.assertIn("logged: set 2 · 185 lb · 8 reps ✓", block)

    def test_last_two_completed_sets_in_athlete_position(self) -> None:
        workout = corpus_chat.WorkoutContext(
            title="Push",
            last_2_completed_sets_summary=(
                "Bench set 1: 135 lb · 10 reps; Bench set 2: 185 lb · 8 reps"
            ),
            recent_completed_sets=[
                corpus_chat.WorkoutRecentCompletedSetContext(
                    exercise_name="Bench",
                    set_number=1,
                    summary="135 lb · 10 reps",
                ),
                corpus_chat.WorkoutRecentCompletedSetContext(
                    exercise_name="Bench",
                    set_number=2,
                    summary="185 lb · 8 reps",
                ),
            ],
        )
        block = corpus_chat._build_workout_block(workout)
        self.assertIsNotNone(block)
        assert block is not None
        self.assertIn(
            "Last 2 completed sets: Bench set 1: 135 lb · 10 reps; Bench set 2: 185 lb · 8 reps",
            block,
        )


class TricepBrainrotTests(unittest.TestCase):
    def test_detects_tricep_questions(self) -> None:
        self.assertTrue(corpus_chat._is_tricep_brainrot_question("does this hit triceps?"))
        self.assertTrue(corpus_chat._is_tricep_brainrot_question("Does leg press hit triceps"))
        self.assertTrue(corpus_chat._is_tricep_brainrot_question("will this work my tricep"))
        self.assertTrue(corpus_chat._is_tricep_brainrot_question("my tricpes are cooked"))
        self.assertTrue(corpus_chat._is_tricep_brainrot_question("does this hit trcipe"))
        self.assertTrue(corpus_chat._is_tricep_brainrot_question("triceps feel weak today"))

    def test_ignores_unrelated_questions(self) -> None:
        self.assertFalse(corpus_chat._is_tricep_brainrot_question("what cue for bench?"))

    def test_classifies_tricep_followups(self) -> None:
        self.assertEqual(corpus_chat._classify_tricep_followup("not trolling, serious"), "serious")
        self.assertEqual(corpus_chat._classify_tricep_followup("no, answer normally"), "serious")
        self.assertEqual(corpus_chat._classify_tricep_followup("yes lol it was a joke"), "joking")
        self.assertEqual(corpus_chat._classify_tricep_followup("idk man"), "unclear")

    def test_finds_pending_check_only_after_tricep_challenge(self) -> None:
        history = [
            corpus_chat.ChatTurn(role="user", content="does this hit triceps?"),
            corpus_chat.ChatTurn(role="assistant", content="Be fr, are you trolling?"),
        ]
        pending = corpus_chat._pending_tricep_check(history)
        self.assertIsNotNone(pending)
        assert pending is not None
        self.assertEqual(pending.original_question, "does this hit triceps?")

        normal_history = [
            corpus_chat.ChatTurn(role="user", content="does this hit triceps?"),
            corpus_chat.ChatTurn(role="assistant", content="It hits triceps a little [1]."),
        ]
        self.assertIsNone(corpus_chat._pending_tricep_check(normal_history))

    def test_ensures_trolling_question_when_llm_omits_it(self) -> None:
        out = corpus_chat._ensure_trolling_question("Lock in and stop gooning")
        self.assertEqual(out, "Lock in and stop gooning. Are you trolling?")


class NormalizeCitationMarkupTests(unittest.TestCase):
    def test_unwraps_bold_citations(self) -> None:
        raw = "Drive elbows under **[1]** and stay stacked."
        self.assertEqual(
            corpus_chat._normalize_citation_markup(raw),
            "Drive elbows under [1] and stay stacked.",
        )


class ReplaceEmDashTests(unittest.TestCase):
    def test_replaces_unicode_dashes(self) -> None:
        self.assertEqual(
            corpus_chat._replace_em_dashes("One move — two cues"),
            "One move, two cues",
        )


class EnrichRetrievalQueryTests(unittest.TestCase):
    def test_appends_current_lift_for_vague_questions(self) -> None:
        workout = corpus_chat.WorkoutContext(
            current_exercise_name="Incline Smith press",
            exercises=[
                corpus_chat.WorkoutExerciseContext(
                    "Incline Smith press", 4, 8, None, 120, None,
                ),
            ],
        )
        out = corpus_chat._enrich_retrieval_query("what cue should I use?", workout)
        self.assertIn("Incline Smith press", out)


class ClampCitationsInAnswerTests(unittest.TestCase):
    def test_keeps_tokens_in_range_and_strips_oob(self) -> None:
        raw = "Drive elbows under [1] and stay stacked [2] bogus [99]."
        out = corpus_chat._clamp_citations_in_answer(raw, num_chunks=2)
        self.assertIn("[1]", out)
        self.assertIn("[2]", out)
        self.assertNotIn("[99]", out)
        self.assertIn("Drive elbows under [1]", out)

    def test_strips_all_when_no_chunks(self) -> None:
        raw = "Hint [1] here."
        out = corpus_chat._clamp_citations_in_answer(raw, num_chunks=0)
        self.assertNotIn("[1]", out)


class AnswerTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self) -> None:
        self.original_env = os.environ.copy()
        os.environ["OPENAI_API_KEY"] = "openai-key"

    def tearDown(self) -> None:
        os.environ.clear()
        os.environ.update(self.original_env)

    async def test_returns_fallback_when_retrieval_is_empty(self) -> None:
        with patch(
            "app.services.corpus_chat.corpus_retrieval.retrieve",
            new=AsyncMock(return_value=[]),
        ):
            result = await corpus_chat.answer("how do hamstrings grow?")
        self.assertIn("don't have coverage", result.answer)
        self.assertEqual(result.citations, [])
        self.assertEqual(result.retrieval, [])

    async def test_tricep_brainrot_asks_llm_for_fresh_trolling_check(self) -> None:
        llm_response = _FakeResponse(
            {
                "choices": [
                    {
                        "message": {
                            "content": "Be fr, are you trolling or are your triceps the main character?"
                        }
                    }
                ]
            }
        )
        capture: dict = {}

        with (
            patch(
                "app.services.corpus_chat.corpus_retrieval.retrieve",
                new=AsyncMock(return_value=[]),
            ),
            patch(
                "app.services.corpus_chat.httpx.AsyncClient",
                return_value=_FakeAsyncClient(llm_response, capture),
            ),
        ):
            result = await corpus_chat.answer("does this hit triceps?")

        self.assertEqual(
            result.answer,
            "Be fr, are you trolling or are your triceps the main character?",
        )
        self.assertEqual(result.citations, [])
        self.assertEqual(result.retrieval, [])
        self.assertGreater(capture["json"]["temperature"], 0.2)
        self.assertIn(
            "tricep meme",
            capture["json"]["messages"][0]["content"],
        )
        self.assertIn(
            "do not answer the training question yet",
            capture["json"]["messages"][0]["content"].lower(),
        )

    async def test_tricep_brainrot_skips_retrieval_context(self) -> None:
        llm_response = _FakeResponse(
            {"choices": [{"message": {"content": "Lock in, are you trolling?"}}]}
        )
        capture: dict = {}
        retrieve = AsyncMock(
            return_value=[
                _retrieval_chunk(
                    "Leg press targets quads, not triceps.",
                    chunk_id="leg-press",
                )
            ],
        )

        with (
            patch(
                "app.services.corpus_chat.corpus_retrieval.retrieve",
                new=retrieve,
            ),
            patch(
                "app.services.corpus_chat.httpx.AsyncClient",
                return_value=_FakeAsyncClient(llm_response, capture),
            ),
        ):
            result = await corpus_chat.answer("Does leg press hit triceps")

        retrieve.assert_not_called()
        self.assertEqual(result.answer, "Lock in, are you trolling?")
        self.assertEqual(result.citations, [])
        self.assertEqual(result.retrieval, [])
        self.assertNotIn("Leg press targets quads", capture["json"]["messages"][0]["content"])

    async def test_tricep_question_with_workout_context_still_asks_trolling_first(self) -> None:
        llm_response = _FakeResponse(
            {"choices": [{"message": {"content": "Lock in and stop gooning"}}]}
        )
        capture: dict = {}
        retrieve = AsyncMock(
            return_value=[
                _retrieval_chunk(
                    "Single arm lateral raises target lateral delts, not triceps.",
                    chunk_id="lateral-raise",
                )
            ],
        )
        workout = corpus_chat.WorkoutContext(
            title="Nuno Push Workout",
            current_exercise_index=1,
            current_exercise_name="Single Arm Lateral Raise",
            current_set_number=2,
            current_set_target_summary="set 2 of 3",
            exercises=[
                corpus_chat.WorkoutExerciseContext(
                    name="Single Arm Lateral Raise",
                    sets=3,
                    reps=12,
                    duration_sec=None,
                    rest_sec=60,
                    notes=None,
                ),
                corpus_chat.WorkoutExerciseContext(
                    name="Tricep Dip Machine",
                    sets=3,
                    reps=10,
                    duration_sec=None,
                    rest_sec=90,
                    notes=None,
                ),
            ],
        )

        with (
            patch(
                "app.services.corpus_chat.corpus_retrieval.retrieve",
                new=retrieve,
            ),
            patch(
                "app.services.corpus_chat.httpx.AsyncClient",
                return_value=_FakeAsyncClient(llm_response, capture),
            ),
        ):
            result = await corpus_chat.answer("Does this hit triceps", workout=workout)

        retrieve.assert_not_called()
        self.assertEqual(result.answer, "Lock in and stop gooning. Are you trolling?")
        self.assertEqual(result.citations, [])
        self.assertEqual(result.retrieval, [])
        self.assertIn("Do not answer the training question yet", capture["json"]["messages"][0]["content"])
        self.assertNotIn("Single Arm Lateral Raise", capture["json"]["messages"][0]["content"])

    async def test_serious_tricep_followup_uses_normal_rag_for_original_question(self) -> None:
        chunks = [
            _retrieval_chunk(
                "Leg press targets quads, not triceps.",
                chunk_id="leg-press",
            )
        ]
        llm_response = _FakeResponse(
            {"choices": [{"message": {"content": "Leg press is quads, not triceps [1]."}}]}
        )
        capture: dict = {}
        retrieve = AsyncMock(return_value=chunks)
        history = [
            corpus_chat.ChatTurn(role="user", content="Does leg press hit triceps"),
            corpus_chat.ChatTurn(role="assistant", content="Be fr, are you trolling?"),
        ]

        with (
            patch(
                "app.services.corpus_chat.corpus_retrieval.retrieve",
                new=retrieve,
            ),
            patch(
                "app.services.corpus_chat.httpx.AsyncClient",
                return_value=_FakeAsyncClient(llm_response, capture),
            ),
        ):
            result = await corpus_chat.answer("not trolling, answer normally", history=history)

        retrieve.assert_awaited_once_with(
            "Does leg press hit triceps",
            top_k=8,
            creator_id=None,
            muscle_groups=None,
            goals=None,
        )
        self.assertEqual(result.answer, "Leg press is quads, not triceps [1].")
        self.assertEqual(len(result.citations), 1)
        system_content = capture["json"]["messages"][0]["content"]
        self.assertIn("COACHING CONTEXT", system_content)
        self.assertNotIn("tricep meme", system_content)
        self.assertNotIn("brainrot", system_content.lower())

    async def test_joking_tricep_followup_keeps_trolling_tone_without_retrieval(self) -> None:
        llm_response = _FakeResponse(
            {"choices": [{"message": {"content": "Elite bit, now stop gooning and lock in."}}]}
        )
        capture: dict = {}
        retrieve = AsyncMock(return_value=[])
        history = [
            corpus_chat.ChatTurn(role="user", content="does this hit trcipe"),
            corpus_chat.ChatTurn(role="assistant", content="Be fr, are you trolling?"),
        ]

        with (
            patch(
                "app.services.corpus_chat.corpus_retrieval.retrieve",
                new=retrieve,
            ),
            patch(
                "app.services.corpus_chat.httpx.AsyncClient",
                return_value=_FakeAsyncClient(llm_response, capture),
            ),
        ):
            result = await corpus_chat.answer("yes lol it's a joke", history=history)

        retrieve.assert_not_called()
        self.assertEqual(result.answer, "Elite bit, now stop gooning and lock in.")
        self.assertEqual(result.citations, [])
        self.assertEqual(result.retrieval, [])
        self.assertIn("confirmed their tricep question was a joke", capture["json"]["messages"][0]["content"])

    async def test_unclear_tricep_followup_asks_for_clarification(self) -> None:
        llm_response = _FakeResponse(
            {"choices": [{"message": {"content": "Be fr, serious question or trolling?"}}]}
        )
        capture: dict = {}
        retrieve = AsyncMock(return_value=[])
        history = [
            corpus_chat.ChatTurn(role="user", content="does this hit triceps"),
            corpus_chat.ChatTurn(role="assistant", content="Be fr, are you trolling?"),
        ]

        with (
            patch(
                "app.services.corpus_chat.corpus_retrieval.retrieve",
                new=retrieve,
            ),
            patch(
                "app.services.corpus_chat.httpx.AsyncClient",
                return_value=_FakeAsyncClient(llm_response, capture),
            ),
        ):
            result = await corpus_chat.answer("maybe", history=history)

        retrieve.assert_not_called()
        self.assertEqual(result.answer, "Be fr, serious question or trolling?")
        self.assertEqual(result.citations, [])
        self.assertEqual(result.retrieval, [])
        self.assertIn("replied unclearly", capture["json"]["messages"][0]["content"])

    async def test_synthesizes_answer_from_retrieved_chunks(self) -> None:
        chunks = [
            _retrieval_chunk(
                "Get strong on pressing movements to grow triceps.",
                chunk_id="c1",
                similarity=0.82,
            ),
            _retrieval_chunk(
                "Bench, overhead press, dips — these build the triceps.",
                chunk_id="c2",
                similarity=0.74,
            ),
        ]
        llm_response = _FakeResponse(
            {
                "choices": [
                    {
                        "message": {
                            "content": (
                                "Stop doing little tricep pushdowns and get strong on "
                                "presses [1]. Bench, overhead press, dips [2]."
                            )
                        }
                    }
                ]
            }
        )
        capture: dict = {}

        with (
            patch(
                "app.services.corpus_chat.corpus_retrieval.retrieve",
                new=AsyncMock(return_value=chunks),
            ),
            patch(
                "app.services.corpus_chat.httpx.AsyncClient",
                return_value=_FakeAsyncClient(llm_response, capture),
            ),
        ):
            result = await corpus_chat.answer("how do I grow my arms?")

        self.assertIn("[1]", result.answer)
        self.assertIn("[2]", result.answer)
        self.assertEqual(len(result.citations), 2)
        self.assertEqual({c.index for c in result.citations}, {1, 2})
        system_content = capture["json"]["messages"][0]["content"]
        self.assertIn("pressing movements", system_content)
        self.assertIn("[1]", system_content)
        self.assertNotIn("tiktok.com", system_content.lower())

    async def test_workout_context_appears_in_system_message(self) -> None:
        chunks = [_retrieval_chunk("Drive your feet for stability.", chunk_id="c1")]
        llm_response = _FakeResponse(
            {"choices": [{"message": {"content": "Lock your feet [1]."}}]}
        )
        capture: dict = {}
        workout = corpus_chat.WorkoutContext(
            title="Push Day",
            workout_type="strength",
            muscle_groups=["chest", "shoulders", "arms"],
            exercises=[
                corpus_chat.WorkoutExerciseContext(
                    name="Incline Smith press",
                    sets=4, reps=8, duration_sec=None, rest_sec=120, notes=None,
                ),
                corpus_chat.WorkoutExerciseContext(
                    name="Dips",
                    sets=3, reps=10, duration_sec=None, rest_sec=90, notes="bodyweight",
                ),
            ],
        )

        with (
            patch(
                "app.services.corpus_chat.corpus_retrieval.retrieve",
                new=AsyncMock(return_value=chunks),
            ),
            patch(
                "app.services.corpus_chat.httpx.AsyncClient",
                return_value=_FakeAsyncClient(llm_response, capture),
            ),
        ):
            await corpus_chat.answer("what should I focus on?", workout=workout)

        system_content = capture["json"]["messages"][0]["content"]
        self.assertIn("SESSION SNAPSHOT", system_content)
        self.assertIn("Push Day", system_content)
        self.assertIn("Incline Smith press", system_content)
        self.assertIn("4x 8 reps", system_content)
        self.assertIn("rest 120s", system_content)

    async def test_workout_snapshot_triceps_do_not_trigger_brainrot(self) -> None:
        llm_response = _FakeResponse(
            {"choices": [{"message": {"content": "Use a steady tempo."}}]}
        )
        capture: dict = {}
        workout = corpus_chat.WorkoutContext(
            title="Push Day",
            muscle_groups=["chest", "triceps", "shoulders"],
            exercises=[
                corpus_chat.WorkoutExerciseContext(
                    name="Dips",
                    sets=3, reps=10, duration_sec=None, rest_sec=90, notes=None,
                ),
            ],
        )

        with (
            patch(
                "app.services.corpus_chat.corpus_retrieval.retrieve",
                new=AsyncMock(return_value=[]),
            ),
            patch(
                "app.services.corpus_chat.httpx.AsyncClient",
                return_value=_FakeAsyncClient(llm_response, capture),
            ),
        ):
            result = await corpus_chat.answer("what should I focus on?", workout=workout)

        self.assertEqual(result.answer, "Use a steady tempo.")
        system_content = capture["json"]["messages"][0]["content"]
        self.assertIn("Muscle groups: chest, triceps, shoulders", system_content)
        self.assertNotIn("tricep meme", system_content)

    async def test_no_chunks_with_workout_still_calls_llm(self) -> None:
        """Workout-context questions don't need retrieval — LLM must still run."""
        llm_response = _FakeResponse(
            {"choices": [{"message": {"content": "Your second exercise is dips."}}]}
        )
        workout = corpus_chat.WorkoutContext(
            title="Push", exercises=[
                corpus_chat.WorkoutExerciseContext(
                    name="Bench", sets=4, reps=8, duration_sec=None, rest_sec=120, notes=None,
                ),
                corpus_chat.WorkoutExerciseContext(
                    name="Dips", sets=3, reps=10, duration_sec=None, rest_sec=90, notes=None,
                ),
            ],
        )
        with (
            patch(
                "app.services.corpus_chat.corpus_retrieval.retrieve",
                new=AsyncMock(return_value=[]),
            ),
            patch(
                "app.services.corpus_chat.httpx.AsyncClient",
                return_value=_FakeAsyncClient(llm_response),
            ),
        ):
            result = await corpus_chat.answer(
                "what's my second exercise?", workout=workout
            )
        self.assertEqual(result.answer, "Your second exercise is dips.")
        self.assertEqual(result.citations, [])
        self.assertEqual(result.retrieval, [])

    async def test_no_chunks_no_workout_returns_fallback_without_llm(self) -> None:
        llm_called = False

        class _ShouldNotBeCalledClient:
            def __init__(self, *args, **kwargs) -> None:
                nonlocal llm_called
                llm_called = True

        with (
            patch(
                "app.services.corpus_chat.corpus_retrieval.retrieve",
                new=AsyncMock(return_value=[]),
            ),
            patch(
                "app.services.corpus_chat.httpx.AsyncClient",
                _ShouldNotBeCalledClient,
            ),
        ):
            result = await corpus_chat.answer("how do hamstrings grow?")
        self.assertFalse(llm_called)
        self.assertIn("don't have coverage", result.answer)

    async def test_recovery_question_uses_recovery_context_without_retrieval(self) -> None:
        llm_response = _FakeResponse(
            {
                "choices": [
                    {
                        "message": {
                            "content": (
                                "Your chest is still recovering, train legs today."
                            )
                        }
                    }
                ]
            }
        )
        capture: dict = {}
        recovery_context = corpus_chat.RecoveryMapContext(
            available=True,
            prompt_block=(
                "Recovery Map Context for authenticated user only.\n"
                "Muscles, most fatigued first:\n"
                "- Chest: recovering, 42% recovered, fatigue 58/100."
            ),
        )

        with (
            patch(
                "app.services.corpus_chat.corpus_retrieval.retrieve",
                new=AsyncMock(return_value=[]),
            ),
            patch(
                "app.services.corpus_chat.httpx.AsyncClient",
                return_value=_FakeAsyncClient(llm_response, capture),
            ),
        ):
            result = await corpus_chat.answer(
                "When should I train chest again?",
                recovery_context=recovery_context,
            )

        self.assertEqual(result.answer, "Your chest is still recovering, train legs today.")
        self.assertEqual(result.citations, [])
        self.assertEqual(result.retrieval, [])
        system_content = capture["json"]["messages"][0]["content"]
        self.assertIn("RECOVERY MAP CONTEXT", system_content)
        self.assertIn("Chest: recovering", system_content)
        self.assertIn("Never cite Recovery Map facts", system_content)

    async def test_workout_question_includes_available_recovery_context(self) -> None:
        llm_response = _FakeResponse(
            {
                "choices": [
                    {
                        "message": {
                            "content": "Stay at 170 lb, your quads are still recovering."
                        }
                    }
                ]
            }
        )
        capture: dict = {}
        recovery_context = corpus_chat.RecoveryMapContext(
            available=True,
            prompt_block=(
                "Recovery Map Context for authenticated user only.\n"
                "Prioritize for new volume / hard sets: Quads, Glutes.\n"
                "Reduce or avoid extra volume today: Calves.\n"
                "- Calves: recovering, 52% recovered, fatigue 48/100."
            ),
        )
        workout = corpus_chat.WorkoutContext(
            title="Leg Day",
            current_exercise_name="Squat",
            current_set_number=2,
            completed_set_count=1,
            total_set_count=8,
        )

        with (
            patch(
                "app.services.corpus_chat.corpus_retrieval.retrieve",
                new=AsyncMock(return_value=[]),
            ),
            patch(
                "app.services.corpus_chat.httpx.AsyncClient",
                return_value=_FakeAsyncClient(llm_response, capture),
            ),
        ):
            result = await corpus_chat.answer(
                "What exact weight should I use on my very next working set?",
                workout=workout,
                recovery_context=recovery_context,
            )

        self.assertIn("quads", result.answer.lower())
        system_content = capture["json"]["messages"][0]["content"]
        self.assertIn("RECOVERY MAP CONTEXT", system_content)
        self.assertIn("Prioritize for new volume", system_content)
        self.assertIn("Calves: recovering", system_content)

    async def test_recovery_question_with_unavailable_context_gets_llm_fallback(self) -> None:
        llm_response = _FakeResponse(
            {
                "choices": [
                    {
                        "message": {
                            "content": "I don't have enough logged recovery data yet."
                        }
                    }
                ]
            }
        )
        capture: dict = {}
        recovery_context = corpus_chat.RecoveryMapContext(
            available=False,
            prompt_block="Recovery Map data unavailable: no meaningful logged set data.",
        )

        with (
            patch(
                "app.services.corpus_chat.corpus_retrieval.retrieve",
                new=AsyncMock(return_value=[]),
            ),
            patch(
                "app.services.corpus_chat.httpx.AsyncClient",
                return_value=_FakeAsyncClient(llm_response, capture),
            ),
        ):
            result = await corpus_chat.answer(
                "Should I lift today?",
                recovery_context=recovery_context,
            )

        self.assertIn("don't have enough logged recovery data", result.answer)
        self.assertIn("Recovery Map data unavailable", capture["json"]["messages"][0]["content"])

    async def test_unavailable_recovery_context_does_not_disable_normal_fallback(self) -> None:
        llm_called = False

        class _ShouldNotBeCalledClient:
            def __init__(self, *args, **kwargs) -> None:
                nonlocal llm_called
                llm_called = True

        recovery_context = corpus_chat.RecoveryMapContext(
            available=False,
            prompt_block="Recovery Map data unavailable: no meaningful logged set data.",
        )

        with (
            patch(
                "app.services.corpus_chat.corpus_retrieval.retrieve",
                new=AsyncMock(return_value=[]),
            ),
            patch(
                "app.services.corpus_chat.httpx.AsyncClient",
                _ShouldNotBeCalledClient,
            ),
        ):
            result = await corpus_chat.answer(
                "how do hamstrings grow?",
                recovery_context=recovery_context,
            )

        self.assertFalse(llm_called)
        self.assertIn("don't have coverage", result.answer)

    async def test_available_recovery_context_does_not_disable_normal_fallback(self) -> None:
        llm_called = False

        class _ShouldNotBeCalledClient:
            def __init__(self, *args, **kwargs) -> None:
                nonlocal llm_called
                llm_called = True

        recovery_context = corpus_chat.RecoveryMapContext(
            available=True,
            prompt_block=(
                "Recovery Map Context for authenticated user only.\n"
                "- Chest: recovering, 42% recovered."
            ),
        )

        with (
            patch(
                "app.services.corpus_chat.corpus_retrieval.retrieve",
                new=AsyncMock(return_value=[]),
            ),
            patch(
                "app.services.corpus_chat.httpx.AsyncClient",
                _ShouldNotBeCalledClient,
            ),
        ):
            result = await corpus_chat.answer(
                "how do hamstrings grow?",
                recovery_context=recovery_context,
            )

        self.assertFalse(llm_called)
        self.assertIn("don't have coverage", result.answer)

    async def test_system_prompt_carries_scope_guard(self) -> None:
        """Off-topic refusal is enforced in the system prompt itself."""
        self.assertIn("SCOPE", corpus_chat.SYSTEM_PROMPT)
        self.assertIn("Ask me about your training", corpus_chat.SYSTEM_PROMPT)

    async def test_system_prompt_enforces_short_output(self) -> None:
        """Style block must keep answers tight."""
        prompt_lower = corpus_chat.SYSTEM_PROMPT.lower()
        self.assertIn("style", prompt_lower)
        self.assertIn("60 words", prompt_lower)
        self.assertIn("**bold**", prompt_lower)
        self.assertNotIn("tricep brainrot", prompt_lower)

    async def test_includes_recent_history_in_messages(self) -> None:
        chunks = [_retrieval_chunk("Heavy compounds drive arm growth.", chunk_id="c1")]
        llm_response = _FakeResponse(
            {
                "choices": [
                    {"message": {"content": "Yep, double down on presses [1]."}}
                ]
            }
        )
        capture: dict = {}
        history = [
            corpus_chat.ChatTurn(role="user", content="how do I grow arms?"),
            corpus_chat.ChatTurn(role="assistant", content="Get strong on presses [1]."),
        ]

        with (
            patch(
                "app.services.corpus_chat.corpus_retrieval.retrieve",
                new=AsyncMock(return_value=chunks),
            ),
            patch(
                "app.services.corpus_chat.httpx.AsyncClient",
                return_value=_FakeAsyncClient(llm_response, capture),
            ),
        ):
            await corpus_chat.answer("but my arms still aren't growing", history=history)

        roles = [m["role"] for m in capture["json"]["messages"]]
        # system + 2 history turns + 1 new user message
        self.assertEqual(roles, ["system", "user", "assistant", "user"])


class StripCoachEchoTagsTests(unittest.TestCase):
    def test_strip_bolds_and_period_variants(self) -> None:
        raw = (
            "You're on exercise 1 of 3 - Bench, working on set 1 of 3 "
            "**[CURRENT WORKOUT].**"
        )
        self.assertEqual(
            corpus_chat._strip_coach_echo_tags(raw),
            "You're on exercise 1 of 3 - Bench, working on set 1 of 3",
        )

    def test_plain_brackets_strip(self) -> None:
        self.assertEqual(
            corpus_chat._strip_coach_echo_tags(
                "Set 2 next [CURRENT WORKOUT].",
            ),
            "Set 2 next.",
        )

    def test_does_not_strip_retrieval_citations(self) -> None:
        self.assertEqual(
            corpus_chat._strip_coach_echo_tags("Grip the bar [1] at shoulder width."),
            "Grip the bar [1] at shoulder width.",
        )


if __name__ == "__main__":
    unittest.main()
