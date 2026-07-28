from __future__ import annotations

import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app
from app.services.coaching_auth import require_coach


class ClientsExportTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)
        app.dependency_overrides[require_coach] = lambda: {
            "id": "coach-1",
            "handle": "nunoliftz",
            "name": "Nuno",
        }

    def tearDown(self):
        app.dependency_overrides.pop(require_coach, None)

    def test_export_returns_xlsx_attachment(self):
        payload = b"PK\x03\x04fake-xlsx"
        with patch(
            "app.routers.coaching_coach.coaching_cohort.export_roster_contacts_xlsx",
            return_value=(payload, "fitfo-clients-nunoliftz-2026-07-28.xlsx"),
        ):
            resp = self.client.get("/coaching/clients/export")

        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.content, payload)
        self.assertIn(
            "spreadsheetml.sheet",
            resp.headers.get("content-type", ""),
        )
        self.assertIn(
            "fitfo-clients-nunoliftz-2026-07-28.xlsx",
            resp.headers.get("content-disposition", ""),
        )


if __name__ == "__main__":
    unittest.main()
