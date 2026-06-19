from __future__ import annotations

import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app
from app.routers.deps import require_profile_id


def _fake_post(post_id: str = "post-1") -> dict:
    return {
        "id": post_id,
        "user_id": "user-1",
        "completed_workout_id": "cw-1",
        "caption": "Crushed legs today",
        "photo_url": None,
        "stats": {"duration_min": 42},
        "created_at": "2026-06-19T00:00:00+00:00",
        "updated_at": "2026-06-19T00:00:00+00:00",
    }


class WorkoutPostsRouterTests(unittest.TestCase):
    def setUp(self) -> None:
        self.client = TestClient(app)
        app.dependency_overrides[require_profile_id] = lambda: "user-1"

    def tearDown(self) -> None:
        app.dependency_overrides.pop(require_profile_id, None)

    def test_list_posts_returns_rows(self) -> None:
        with patch(
            "app.routers.workout_posts.supabase_db.list_workout_posts",
            return_value=[_fake_post()],
        ) as mock_list:
            resp = self.client.get("/workout-posts")
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(len(body), 1)
        self.assertEqual(body[0]["caption"], "Crushed legs today")
        mock_list.assert_called_once_with("user-1")

    def test_create_post_persists_caption(self) -> None:
        with patch(
            "app.routers.workout_posts.supabase_db.create_workout_post",
            return_value=_fake_post(),
        ) as mock_create:
            resp = self.client.post(
                "/workout-posts",
                json={"caption": "Crushed legs today", "completed_workout_id": "cw-1"},
            )
        self.assertEqual(resp.status_code, 201)
        self.assertEqual(resp.json()["id"], "post-1")
        mock_create.assert_called_once()
        self.assertEqual(mock_create.call_args.kwargs["caption"], "Crushed legs today")

    def test_create_post_rejects_empty(self) -> None:
        resp = self.client.post("/workout-posts", json={})
        self.assertEqual(resp.status_code, 400)

    def test_delete_post_returns_204(self) -> None:
        with patch(
            "app.routers.workout_posts.supabase_db.delete_workout_post",
            return_value=None,
        ) as mock_delete:
            resp = self.client.delete("/workout-posts/post-1")
        self.assertEqual(resp.status_code, 204)
        mock_delete.assert_called_once_with("post-1", user_id="user-1")

    def test_delete_missing_post_returns_404(self) -> None:
        with patch(
            "app.routers.workout_posts.supabase_db.delete_workout_post",
            side_effect=RuntimeError("Workout post not found"),
        ):
            resp = self.client.delete("/workout-posts/missing")
        self.assertEqual(resp.status_code, 404)


if __name__ == "__main__":
    unittest.main()
