import io
import unittest
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

from app.main import app
from app.routers.deps import require_profile_id
from app.services.rate_limit import voice_draft_limiter
from app.services.weight_photo_read import WeightPhotoReadResult


def _photo_file(content: bytes = b"fake-image-bytes"):
    return {"photo": ("scale.jpg", io.BytesIO(content), "image/jpeg")}


class WeightPhotoReadRouterTests(unittest.TestCase):
    def setUp(self) -> None:
        voice_draft_limiter.reset()
        app.dependency_overrides[require_profile_id] = lambda: "user-1"
        self.client = TestClient(app)

    def tearDown(self) -> None:
        app.dependency_overrides.pop(require_profile_id, None)
        voice_draft_limiter.reset()

    def test_signed_in_user_gets_weight(self) -> None:
        mock_result = WeightPhotoReadResult(
            weight=140.0,
            unit="lb",
            confidence=0.91,
            label="Stack pin at 140 lb",
        )
        with patch(
            "app.routers.exercises.read_weight_from_photo",
            new=AsyncMock(return_value=mock_result),
        ):
            resp = self.client.post(
                "/exercises/read-weight-from-photo",
                files=_photo_file(),
            )
        self.assertEqual(resp.status_code, 200, resp.text)
        body = resp.json()
        self.assertEqual(body["weight"], 140.0)
        self.assertEqual(body["unit"], "lb")
        self.assertAlmostEqual(body["confidence"], 0.91)
