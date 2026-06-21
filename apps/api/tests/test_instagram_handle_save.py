from __future__ import annotations

import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app
from app.routers.deps import require_profile_id
from app.services import supabase_db


class InstagramHandleSaveTests(unittest.TestCase):
    def setUp(self) -> None:
        app.dependency_overrides[require_profile_id] = lambda: "profile-1"
        self.client = TestClient(app)

    def tearDown(self) -> None:
        app.dependency_overrides.pop(require_profile_id, None)

    @patch(
        "app.routers.auth.supabase_db.update_profile_instagram_handle",
        side_effect=supabase_db.InstagramHandleTakenError(
            "That Instagram handle is already linked to another Fitfo account."
        ),
    )
    def test_save_instagram_handle_returns_409_when_taken(
        self,
        _mock_update,
    ) -> None:
        response = self.client.put(
            "/auth/instagram-handle",
            json={"instagram_handle": "arjunnkulkarni"},
        )

        self.assertEqual(response.status_code, 409)
        self.assertEqual(
            response.json()["detail"],
            "That Instagram handle is already linked to another Fitfo account.",
        )

    @patch(
        "app.services.supabase_db.get_supabase",
    )
    def test_update_profile_instagram_handle_prechecks_existing_owner(
        self,
        mock_get_supabase,
    ) -> None:
        mock_table = mock_get_supabase.return_value.table.return_value
        mock_table.select.return_value.eq.return_value.limit.return_value.execute.return_value.data = [
            {"id": "other-profile", "instagram_handle": "taken.handle"}
        ]

        with self.assertRaises(supabase_db.InstagramHandleTakenError) as raised:
            supabase_db.update_profile_instagram_handle(
                "profile-1",
                instagram_handle="taken.handle",
            )

        self.assertIn("already linked", str(raised.exception))


if __name__ == "__main__":
    unittest.main()
