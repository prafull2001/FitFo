from __future__ import annotations

import io
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app
from app.routers.deps import require_profile_id
from app.services.rate_limit import voice_draft_limiter


def _image_file(content: bytes = b"fake-image-bytes"):
    return {"document": ("workout.png", io.BytesIO(content), "image/png")}


class DocumentDraftRouterTests(unittest.TestCase):
    def setUp(self) -> None:
        voice_draft_limiter.reset()
        app.dependency_overrides[require_profile_id] = lambda: "user-1"
        self.client = TestClient(app)

    def tearDown(self) -> None:
        app.dependency_overrides.pop(require_profile_id, None)
        voice_draft_limiter.reset()

    def test_free_user_rejected(self) -> None:
        with (
            patch(
                "app.routers.document_workouts.supabase_db.get_profile_by_id",
                return_value={"id": "user-1", "onboarding": {}},
            ),
            patch(
                "app.routers.document_workouts._recovery_block",
                return_value="",
            ),
            patch(
                "app.routers.document_workouts.fitfo_pro_access.profile_has_fitfo_pro_access",
                return_value=False,
            ),
        ):
            resp = self.client.post(
                "/workouts/document-draft",
                data={"source": "create_modal"},
                files=_image_file(),
            )
        self.assertEqual(resp.status_code, 403, resp.text)
        self.assertIn("Pro", resp.json()["detail"])


if __name__ == "__main__":
    unittest.main()
