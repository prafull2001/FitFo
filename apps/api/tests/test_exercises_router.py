from __future__ import annotations

import unittest
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient

from app.main import app


def _fake_rows(count: int = 2) -> list[dict]:
    return [
        {
            "id": f"ex_{i}",
            "name": f"Exercise {i}",
            "coarse_group": "chest",
            "primary_muscles": ["chest"],
            "secondary_muscles": [],
            "equipment": ["dumbbell"],
            "movement": "compound",
            "default_sets": 3,
            "default_reps": 10,
            "default_rest_sec": 90,
            "default_duration_sec": None,
            "unilateral": False,
            "image_key": None,
            "status": "approved",
            "updated_at": "2026-06-17T00:00:00+00:00",
            # Form guide fields
            "benefits": [],
            "step_instructions": [],
            "common_mistakes": [],
            "about": None,
            "poster_path": f"movekit/v1/posters/exercise-{i}.webp",
            "animation_path": f"movekit/v1/videos/exercise-{i}.mp4",
            "poster_url": f"https://example.r2.dev/movekit/v1/posters/exercise-{i}.webp",
            "animation_url": f"https://example.r2.dev/movekit/v1/videos/exercise-{i}.mp4",
            "media_provider": "movekit",
            "media_match_quality": "exact",
            "media_canonical_name": None,
            "catalog_source": "movekit",
            "catalog_visible": True,
        }
        for i in range(count)
    ]


class ExercisesRouterTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)

    def _patch_list(self, rows=None):
        return patch(
            "app.routers.exercises.exercise_catalog_db.list_exercises",
            return_value=rows if rows is not None else _fake_rows(),
        )

    def _patch_get(self, row=None):
        return patch(
            "app.routers.exercises.exercise_catalog_db.get_exercise",
            return_value=row,
        )

    def test_list_exercises_returns_200_with_rows(self):
        with self._patch_list():
            resp = self.client.get("/exercises")
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertIsInstance(body, list)
        self.assertEqual(len(body), 2)
        self.assertEqual(body[0]["id"], "ex_0")
        self.assertIn("primary_muscles", body[0])
        self.assertIn("updated_at", body[0])

    def test_list_exercises_filters_by_coarse_group(self):
        with self._patch_list(_fake_rows(1)) as mock_fn:
            resp = self.client.get("/exercises?coarse_group=chest")
        self.assertEqual(resp.status_code, 200)
        mock_fn.assert_called_once_with(status="approved", coarse_group="chest",
                                        equipment=None, updated_since=None)

    def test_list_exercises_deprecated_not_returned(self):
        with self._patch_list([]) as mock_fn:
            resp = self.client.get("/exercises")
        mock_fn.assert_called_once_with(
            status="approved", coarse_group=None, equipment=None, updated_since=None
        )
        self.assertEqual(resp.json(), [])

    def test_get_exercise_returns_404_when_not_found(self):
        with self._patch_get(None):
            resp = self.client.get("/exercises/nonexistent")
        self.assertEqual(resp.status_code, 404)

    def test_get_exercise_returns_row(self):
        row = _fake_rows(1)[0]
        row["id"] = "bb_bench_press"
        with self._patch_get(row):
            resp = self.client.get("/exercises/bb_bench_press")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["id"], "bb_bench_press")

    def test_get_exercise_applies_video_fallback_when_direct_media_missing(self):
        row = _fake_rows(1)[0]
        row.update({
            "id": "pec_deck",
            "poster_path": None,
            "animation_path": None,
            "poster_url": None,
            "animation_url": None,
            "media_match_quality": None,
            "media_canonical_name": None,
        })
        source_row = _fake_rows(1)[0]
        source_row.update({
            "id": "machine_pec_fly",
            "name": "Machine Pec Fly",
            "benefits": ["Isolates the chest."],
            "step_instructions": [{"step": 1, "text": "Set the handles at chest height."}],
            "common_mistakes": ["Rushing the stretch."],
            "about": "A seated chest fly machine.",
        })
        video = SimpleNamespace(
            poster_path="movekit/v1/posters/machine-pec-fly.webp",
            animation_path="movekit/v1/videos/machine-pec-fly.mp4",
            poster_url="https://example.r2.dev/movekit/v1/posters/machine-pec-fly.webp",
            animation_url="https://example.r2.dev/movekit/v1/videos/machine-pec-fly.mp4",
            is_fallback=True,
            source_exercise_id="machine_pec_fly",
        )
        resolver = MagicMock()
        resolver.get_video_for_exercise.return_value = video
        with (
            self._patch_get(row),
            patch("app.routers.exercises.get_resolver", return_value=resolver),
            patch(
                "app.routers.exercises.exercise_catalog_db.get_exercise_by_id",
                return_value=source_row,
            ),
        ):
            resp = self.client.get("/exercises/pec_deck")

        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["animation_url"], video.animation_url)
        self.assertEqual(body["media_match_quality"], "similar_movement")
        self.assertEqual(body["media_canonical_name"], "Machine Pec Fly")
        self.assertEqual(body["benefits"], ["Isolates the chest."])
        self.assertEqual(
            body["step_instructions"],
            [{"step": 1, "text": "Set the handles at chest height."}],
        )
        self.assertEqual(body["common_mistakes"], ["Rushing the stretch."])
        self.assertEqual(body["about"], "A seated chest fly machine.")

    def test_get_exercise_enriches_form_guide_when_media_exists_without_copy(self):
        row = _fake_rows(1)[0]
        row.update({
            "id": "lat_pulldown",
            "name": "Lat Pulldown",
            "poster_url": "https://example.r2.dev/movekit/v1/posters/lat-pulldown.webp",
            "animation_url": None,
            "benefits": [],
            "step_instructions": [],
            "common_mistakes": [],
            "about": None,
            "media_match_quality": "exact",
        })
        source_row = _fake_rows(1)[0]
        source_row.update({
            "id": "wide_grip_lat_pulldown",
            "name": "Wide-Grip Lat Pulldown",
            "benefits": ["Builds back width."],
            "step_instructions": [{"step": 1, "text": "Drive elbows down to your sides."}],
            "common_mistakes": ["Leaning too far back."],
            "about": "A vertical pull for the lats.",
        })
        resolver = MagicMock()
        resolver.find_form_guide_source_exercise.return_value = "wide_grip_lat_pulldown"
        with (
            self._patch_get(row),
            patch("app.routers.exercises.get_resolver", return_value=resolver),
            patch(
                "app.routers.exercises.exercise_catalog_db.get_exercise_by_id",
                return_value=source_row,
            ),
        ):
            resp = self.client.get("/exercises/lat_pulldown")

        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["poster_url"], row["poster_url"])
        self.assertEqual(body["benefits"], ["Builds back width."])
        self.assertEqual(
            body["step_instructions"],
            [{"step": 1, "text": "Drive elbows down to your sides."}],
        )
        resolver.get_video_for_exercise.assert_not_called()

    def test_get_exercise_enriches_steps_when_about_exists_without_steps(self):
        row = _fake_rows(1)[0]
        row.update({
            "id": "single_arm_pulldown",
            "name": "Single-Arm Lat Pulldown",
            "poster_url": "https://example.r2.dev/movekit/v1/posters/single-arm-pulldown.webp",
            "animation_url": None,
            "benefits": [],
            "step_instructions": [],
            "common_mistakes": [],
            "about": "Unilateral lat pulldown.",
            "media_match_quality": "similar_movement",
        })
        source_row = _fake_rows(1)[0]
        source_row.update({
            "id": "lat_pulldown",
            "name": "Lat Pulldown",
            "benefits": ["Builds back width."],
            "step_instructions": [{"step": 1, "text": "Drive elbows down to your sides."}],
            "common_mistakes": ["Leaning too far back."],
            "about": "A vertical pull for the lats.",
        })
        resolver = MagicMock()
        resolver.find_form_guide_source_exercise.return_value = "lat_pulldown"
        with (
            self._patch_get(row),
            patch("app.routers.exercises.get_resolver", return_value=resolver),
            patch(
                "app.routers.exercises.exercise_catalog_db.get_exercise_by_id",
                return_value=source_row,
            ),
        ):
            resp = self.client.get("/exercises/single_arm_pulldown")

        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["about"], "Unilateral lat pulldown.")
        self.assertEqual(
            body["step_instructions"],
            [{"step": 1, "text": "Drive elbows down to your sides."}],
        )

    def test_get_exercise_upgrades_inexact_direct_media(self):
        row = _fake_rows(1)[0]
        row.update({
            "id": "incline_bb_press",
            "name": "Incline Barbell Press",
            "poster_path": "movekit/v1/posters/barbell-bench-press.webp",
            "animation_path": "movekit/v1/videos/barbell-bench-press.mp4",
            "poster_url": "https://example.r2.dev/movekit/v1/posters/barbell-bench-press.webp",
            "animation_url": "https://example.r2.dev/movekit/v1/videos/barbell-bench-press.mp4",
            "media_match_quality": "similar_movement",
            "media_canonical_name": "Barbell Bench Press",
        })
        source_row = _fake_rows(1)[0]
        source_row.update({
            "id": "barbell_incline_bench_press",
            "name": "Barbell Incline Bench Press",
            "benefits": ["Targets the upper chest."],
        })
        video = SimpleNamespace(
            poster_path="movekit/v1/posters/barbell-incline-bench-press.webp",
            animation_path="movekit/v1/videos/barbell-incline-bench-press.mp4",
            poster_url="https://example.r2.dev/movekit/v1/posters/barbell-incline-bench-press.webp",
            animation_url="https://example.r2.dev/movekit/v1/videos/barbell-incline-bench-press.mp4",
            is_fallback=True,
            source_exercise_id="barbell_incline_bench_press",
        )
        resolver = MagicMock()
        resolver.get_video_for_exercise.return_value = video
        with (
            self._patch_get(row),
            patch("app.routers.exercises.get_resolver", return_value=resolver),
            patch(
                "app.routers.exercises.exercise_catalog_db.get_exercise_by_id",
                return_value=source_row,
            ),
        ):
            resp = self.client.get("/exercises/incline_bb_press")

        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["animation_url"], video.animation_url)
        self.assertEqual(body["media_match_quality"], "similar_movement")
        self.assertEqual(body["media_canonical_name"], "Barbell Incline Bench Press")
        self.assertEqual(body["benefits"], ["Targets the upper chest."])

    def test_no_auth_required(self):
        """Public endpoint — no Authorization header needed."""
        with self._patch_list():
            resp = self.client.get("/exercises")
        self.assertNotEqual(resp.status_code, 401)

    def test_list_exercises_returns_media_urls(self):
        with self._patch_list():
            resp = self.client.get("/exercises")
        body = resp.json()
        self.assertEqual(resp.status_code, 200)
        self.assertIn("poster_url", body[0])
        self.assertIn("animation_url", body[0])
        self.assertIn("benefits", body[0])
        self.assertIn("step_instructions", body[0])
        self.assertIn("catalog_visible", body[0])

    def test_resolve_returns_exercise_by_name(self):
        row = _fake_rows(1)[0]
        row["name"] = "Barbell Bench Press"
        resolver = MagicMock()
        resolver.resolve_exercise.return_value = SimpleNamespace(
            exercise_id=row["id"], is_fallback=False
        )
        with (
            patch("app.routers.exercises.get_resolver", return_value=resolver),
            patch(
                "app.routers.exercises.exercise_catalog_db.get_exercise_by_id",
                return_value=row,
            ),
        ):
            resp = self.client.get("/exercises/resolve?name=Barbell+Bench+Press")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["name"], "Barbell Bench Press")
        resolver.resolve_exercise.assert_called_once_with(
            "Barbell Bench Press",
            source="exercise_router",
        )

    def test_resolve_applies_video_fallback_for_name_only_workouts(self):
        row = _fake_rows(1)[0]
        row.update({
            "id": "pec_deck",
            "name": "Pec Deck",
            "poster_path": None,
            "animation_path": None,
            "poster_url": None,
            "animation_url": None,
            "media_match_quality": None,
            "media_canonical_name": None,
        })
        source_row = _fake_rows(1)[0]
        source_row.update({
            "id": "machine_pec_fly",
            "name": "Machine Pec Fly",
            "benefits": ["Isolates the chest."],
            "step_instructions": [{"step": 1, "text": "Set the handles at chest height."}],
            "common_mistakes": ["Rushing the stretch."],
            "about": "A seated chest fly machine.",
        })
        video = SimpleNamespace(
            poster_path="movekit/v1/posters/machine-pec-fly.webp",
            animation_path="movekit/v1/videos/machine-pec-fly.mp4",
            poster_url="https://example.r2.dev/movekit/v1/posters/machine-pec-fly.webp",
            animation_url="https://example.r2.dev/movekit/v1/videos/machine-pec-fly.mp4",
            is_fallback=True,
            source_exercise_id="machine_pec_fly",
        )
        resolver = MagicMock()
        resolver.resolve_exercise.return_value = SimpleNamespace(
            exercise_id="pec_deck", is_fallback=False
        )
        resolver.get_video_for_exercise.return_value = video
        with (
            patch("app.routers.exercises.get_resolver", return_value=resolver),
            patch(
                "app.routers.exercises.exercise_catalog_db.get_exercise_by_id",
                side_effect=[row, source_row],
            ),
        ):
            resp = self.client.get("/exercises/resolve?name=Pec+dec")

        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["id"], "pec_deck")
        self.assertEqual(body["animation_url"], video.animation_url)
        self.assertEqual(body["media_canonical_name"], "Machine Pec Fly")
        self.assertEqual(body["benefits"], ["Isolates the chest."])
        self.assertEqual(
            body["step_instructions"],
            [{"step": 1, "text": "Set the handles at chest height."}],
        )
        self.assertEqual(body["common_mistakes"], ["Rushing the stretch."])
        self.assertEqual(body["about"], "A seated chest fly machine.")

    def test_resolve_uses_closest_media_exercise_when_name_is_unmatched(self):
        row = _fake_rows(1)[0]
        row.update({
            "id": "dumbbell_incline_bench_press",
            "name": "Dumbbell Incline Bench Press",
            "media_match_quality": "exact",
            "media_canonical_name": None,
            "benefits": ["Builds the upper chest."],
            "step_instructions": [{"step": 1, "text": "Set the bench to an incline."}],
        })
        resolver = MagicMock()
        resolver.resolve_exercise.return_value = None
        resolver.resolve_closest_media_exercise.return_value = SimpleNamespace(
            exercise_id="dumbbell_incline_bench_press",
        )

        with (
            patch("app.routers.exercises.get_resolver", return_value=resolver),
            patch(
                "app.routers.exercises.exercise_catalog_db.get_exercise_by_id",
                return_value=row,
            ),
        ):
            resp = self.client.get("/exercises/resolve?name=Incline+press")

        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["id"], "dumbbell_incline_bench_press")
        self.assertEqual(body["animation_url"], row["animation_url"])
        self.assertEqual(body["media_match_quality"], "similar_movement")
        self.assertEqual(body["media_canonical_name"], "Dumbbell Incline Bench Press")
        self.assertEqual(body["benefits"], ["Builds the upper chest."])

    def test_resolve_returns_404_when_not_found(self):
        resolver = MagicMock()
        resolver.resolve_exercise.return_value = None
        resolver.resolve_closest_media_exercise.return_value = None
        with patch("app.routers.exercises.get_resolver", return_value=resolver):
            resp = self.client.get("/exercises/resolve?name=Nonexistent+Exercise")
        self.assertEqual(resp.status_code, 404)

    def test_resolve_requires_name_param(self):
        resp = self.client.get("/exercises/resolve")
        self.assertEqual(resp.status_code, 422)
