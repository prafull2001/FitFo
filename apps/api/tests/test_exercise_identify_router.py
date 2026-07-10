from __future__ import annotations

import io
import unittest
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

from app.main import app
from app.routers.deps import require_profile_id
from app.services.exercise_photo_identify import (
    ExerciseIdentifyCandidate,
    ExerciseIdentifyResult,
)
from app.services.rate_limit import voice_draft_limiter


def _photo_file(content: bytes = b"fake-image-bytes"):
    return {"photo": ("machine.jpg", io.BytesIO(content), "image/jpeg")}


class ExerciseIdentifyRouterTests(unittest.TestCase):
    def setUp(self) -> None:
        voice_draft_limiter.reset()
        app.dependency_overrides[require_profile_id] = lambda: "user-1"
        self.client = TestClient(app)

    def tearDown(self) -> None:
        app.dependency_overrides.pop(require_profile_id, None)
        voice_draft_limiter.reset()

    def test_free_user_rejected(self) -> None:
        with patch(
            "app.routers.exercises.supabase_db.get_profile_by_id",
            return_value={"id": "user-1"},
        ), patch(
            "app.routers.exercises.fitfo_pro_access.profile_has_fitfo_pro_access",
            return_value=False,
        ):
            resp = self.client.post(
                "/exercises/identify-from-photo",
                files=_photo_file(),
            )
        self.assertEqual(resp.status_code, 403, resp.text)
        self.assertIn("Pro", resp.json()["detail"])

    def test_pro_user_gets_candidates(self) -> None:
        mock_result = ExerciseIdentifyResult(
            candidates=[
                ExerciseIdentifyCandidate(
                    exercise_id="lat_pulldown",
                    name="Lat Pulldown",
                    confidence=0.91,
                    method="fuzzy",
                )
            ],
            equipment_label="Cable lat pulldown machine",
            vision_confidence=0.88,
        )
        with patch(
            "app.routers.exercises.supabase_db.get_profile_by_id",
            return_value={"id": "user-1"},
        ), patch(
            "app.routers.exercises.fitfo_pro_access.profile_has_fitfo_pro_access",
            return_value=True,
        ), patch(
            "app.routers.exercises.identify_exercise_from_photo",
            new=AsyncMock(return_value=mock_result),
        ):
            resp = self.client.post(
                "/exercises/identify-from-photo",
                files=_photo_file(),
            )
        self.assertEqual(resp.status_code, 200, resp.text)
        body = resp.json()
        self.assertEqual(body["candidates"][0]["exercise_id"], "lat_pulldown")
        self.assertEqual(body["equipment_label"], "Cable lat pulldown machine")


if __name__ == "__main__":
    unittest.main()
