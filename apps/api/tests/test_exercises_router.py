from __future__ import annotations

import unittest
from unittest.mock import patch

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

    def _patch_resolve(self, row=None):
        return patch(
            "app.routers.exercises.exercise_catalog_db.resolve_exercise_by_name",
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
        with self._patch_resolve(row):
            resp = self.client.get("/exercises/resolve?name=Barbell+Bench+Press")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["name"], "Barbell Bench Press")

    def test_resolve_returns_404_when_not_found(self):
        with self._patch_resolve(None):
            resp = self.client.get("/exercises/resolve?name=Nonexistent+Exercise")
        self.assertEqual(resp.status_code, 404)

    def test_resolve_requires_name_param(self):
        resp = self.client.get("/exercises/resolve")
        self.assertEqual(resp.status_code, 422)
