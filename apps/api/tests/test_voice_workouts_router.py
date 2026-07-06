from __future__ import annotations

import io
import unittest
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

from app.main import app
from app.routers.deps import require_profile_id
from app.services.rate_limit import voice_draft_limiter


def _audio_file(content: bytes = b"fake-audio-bytes"):
    return {"audio": ("clip.m4a", io.BytesIO(content), "audio/m4a")}


def _llm_draft():
    return {
        "intent": "create_full_workout",
        "title": "Chest & Triceps Dumbbell Workout",
        "durationMinutes": 45,
        "difficulty": "beginner",
        "muscleGroups": ["chest", "arms"],
        "equipment": ["dumbbell", "bench"],
        "exercises": [
            {
                "requestedName": "Dumbbell Bench Press",
                "matchedExerciseId": "db_bench_press",
                "matchedExerciseName": "Dumbbell Bench Press",
                "sets": 3,
                "reps": "8-12",
                "restSeconds": 90,
                "notes": "Controlled tempo",
            }
        ],
        "missingInfo": [],
        "warnings": [],
        "confidence": 0.92,
        "_model": "test-model",
    }


class VoiceDraftRouterTests(unittest.TestCase):
    def setUp(self) -> None:
        voice_draft_limiter.reset()
        app.dependency_overrides[require_profile_id] = lambda: "user-1"
        self.client = TestClient(app)

    def tearDown(self) -> None:
        app.dependency_overrides.pop(require_profile_id, None)
        voice_draft_limiter.reset()

    def _patches(self, *, transcript="Create a 45 minute chest and triceps workout", llm=None, pro=True):
        return (
            patch("app.routers.voice_workouts.supabase_db.get_profile_by_id",
                  return_value={"id": "user-1", "onboarding": {"experience_level": "beginner"}}),
            patch("app.routers.voice_workouts.supabase_db.list_completed_workouts",
                  return_value=[]),
            patch("app.routers.voice_workouts.fitfo_pro_access.profile_has_fitfo_pro_access",
                  return_value=pro),
            patch("app.services.voice_workout.whisper.transcribe_file",
                  new=AsyncMock(return_value={"text": transcript})),
            patch("app.services.voice_workout.request_llm_draft",
                  new=AsyncMock(return_value=llm if llm is not None else _llm_draft())),
        )

    def test_happy_path_returns_draft(self) -> None:
        p = self._patches()
        with p[0], p[1], p[2], p[3], p[4]:
            resp = self.client.post(
                "/workouts/voice-draft",
                data={"source": "create_modal"},
                files=_audio_file(),
            )
        self.assertEqual(resp.status_code, 200, resp.text)
        body = resp.json()
        self.assertTrue(body["success"])
        self.assertIn("chest", body["transcript"].lower())
        plan = body["draft"]["plan"]
        self.assertEqual(plan["blocks"][0]["exercises"][0]["name"], "Dumbbell Bench Press")
        self.assertEqual(plan["blocks"][0]["exercises"][0]["reps"], 10)

    def test_unclear_request_asks_followup(self) -> None:
        unclear = _llm_draft()
        unclear.update(intent="unclear", confidence=0.3,
                       missingInfo=["Strength, muscle growth, or endurance?"], exercises=[])
        p = self._patches(transcript="make me a workout", llm=unclear)
        with p[0], p[1], p[2], p[3], p[4]:
            resp = self.client.post(
                "/workouts/voice-draft",
                data={"source": "create_modal"},
                files=_audio_file(),
            )
        self.assertEqual(resp.status_code, 200, resp.text)
        body = resp.json()
        self.assertFalse(body["success"])
        self.assertEqual(body["reason"], "missing_info")
        self.assertIn("endurance", body["message"])

    def test_invalid_source_rejected(self) -> None:
        resp = self.client.post(
            "/workouts/voice-draft",
            data={"source": "nope"},
            files=_audio_file(),
        )
        self.assertEqual(resp.status_code, 400)

    def test_empty_audio_rejected(self) -> None:
        resp = self.client.post(
            "/workouts/voice-draft",
            data={"source": "create_modal"},
            files={"audio": ("clip.m4a", io.BytesIO(b""), "audio/m4a")},
        )
        self.assertEqual(resp.status_code, 400)

    def test_rate_limit_returns_429(self) -> None:
        p = self._patches()
        with p[0], p[1], p[2], p[3], p[4]:
            last = None
            for _ in range(12):
                last = self.client.post(
                    "/workouts/voice-draft",
                    data={"source": "create_modal"},
                    files=_audio_file(),
                )
            self.assertEqual(last.status_code, 429)

    def test_manual_merge_uses_existing_draft(self) -> None:
        existing = {
            "title": "Custom Routine Draft",
            "blocks": [{"name": None, "exercises": [
                {"name": "Barbell Bench Press", "sets": 4, "reps": 8,
                 "duration_sec": None, "rest_sec": 120, "notes": None},
            ]}],
        }
        add = _llm_draft()
        add.update(intent="add_exercises", title=None, exercises=[{
            "requestedName": "Tricep Pushdown", "matchedExerciseId": "tricep_pushdown",
            "matchedExerciseName": "Tricep Pushdown", "sets": 3, "reps": "12",
            "restSeconds": 60, "notes": None,
        }])
        p = self._patches(transcript="add tricep pushdowns", llm=add)
        with p[0], p[1], p[2], p[3], p[4]:
            resp = self.client.post(
                "/workouts/voice-draft",
                data={"source": "manual_workout_page",
                      "existingWorkoutDraft": __import__("json").dumps(existing)},
                files=_audio_file(),
            )
        self.assertEqual(resp.status_code, 200, resp.text)
        names = [e["name"] for e in resp.json()["draft"]["plan"]["blocks"][0]["exercises"]]
        self.assertIn("Barbell Bench Press", names)
        self.assertIn("Tricep Pushdown", names)

    def test_free_user_rejected(self) -> None:
        p = self._patches(pro=False)
        with p[0], p[1], p[2], p[3], p[4]:
            resp = self.client.post(
                "/workouts/voice-draft",
                data={"source": "create_modal"},
                files=_audio_file(),
            )
        self.assertEqual(resp.status_code, 403, resp.text)
        self.assertIn("Pro", resp.json()["detail"])


class RateLimiterUnitTests(unittest.TestCase):
    def test_allows_up_to_limit_then_blocks(self) -> None:
        from app.services.rate_limit import RateLimiter

        limiter = RateLimiter()
        now = 1000.0
        self.assertTrue(limiter.check("k", limit=2, window_seconds=60, now=now))
        self.assertTrue(limiter.check("k", limit=2, window_seconds=60, now=now))
        self.assertFalse(limiter.check("k", limit=2, window_seconds=60, now=now))
        # After the window slides, it allows again.
        self.assertTrue(limiter.check("k", limit=2, window_seconds=60, now=now + 61))


if __name__ == "__main__":
    unittest.main()
