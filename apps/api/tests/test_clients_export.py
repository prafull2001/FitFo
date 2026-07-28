from __future__ import annotations

import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app
from app.services import coaching_cohort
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

    def test_export_returns_csv_attachment(self):
        payload = b"\xef\xbb\xbfName,Phone,Email\nJoe,+15551212,joe@example.com\n"
        with patch(
            "app.routers.coaching_coach.coaching_cohort.export_roster_contacts_csv",
            return_value=(payload, "fitfo-clients-nunoliftz-2026-07-28.csv"),
        ):
            resp = self.client.get("/coaching/clients/export")

        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.content, payload)
        self.assertIn("text/csv", resp.headers.get("content-type", ""))
        self.assertIn(
            "fitfo-clients-nunoliftz-2026-07-28.csv",
            resp.headers.get("content-disposition", ""),
        )


class CheckinEligibleTests(unittest.TestCase):
    def test_excludes_community_and_paused(self):
        self.assertTrue(
            coaching_cohort._is_daily_checkin_eligible(
                {"profile_id": "p1", "client_type": "one_on_one", "status": "active"}
            )
        )
        self.assertFalse(
            coaching_cohort._is_daily_checkin_eligible(
                {"profile_id": "p1", "client_type": "community", "status": "active"}
            )
        )
        self.assertFalse(
            coaching_cohort._is_daily_checkin_eligible(
                {"profile_id": "p1", "client_type": "one_on_one", "status": "paused"}
            )
        )
        self.assertFalse(
            coaching_cohort._is_daily_checkin_eligible(
                {"profile_id": None, "client_type": "one_on_one", "status": "active"}
            )
        )


class PhoneResolveTests(unittest.TestCase):
    def test_as_phone_text_rejects_object_and_null_literals(self):
        self.assertEqual(coaching_cohort._as_phone_text(None), "")
        self.assertEqual(coaching_cohort._as_phone_text("null"), "")
        self.assertEqual(coaching_cohort._as_phone_text("[object Object]"), "")
        self.assertEqual(coaching_cohort._as_phone_text({"foo": 1}), "")
        self.assertEqual(
            coaching_cohort._as_phone_text({"phone": "+15551234567"}),
            "+15551234567",
        )
        self.assertEqual(coaching_cohort._as_phone_text("+1 (555) 123-4567"), "+1 (555) 123-4567")

    def test_resolve_prefers_stripe_buyer_phone_over_blank_roster(self):
        phone = coaching_cohort._resolve_export_phone(
            {"email": "joe@example.com", "phone": None, "profile_id": "p1"},
            {"email": "joe@example.com", "phone": None},
            by_email={"joe@example.com": "+15550001111"},
            by_profile={"p1": "+15550002222"},
        )
        # profile_id match wins over email when both present (see resolve order).
        self.assertEqual(phone, "+15550002222")

    def test_resolve_falls_back_to_entitlement_email(self):
        phone = coaching_cohort._resolve_export_phone(
            {"email": "joe@example.com", "phone": "", "profile_id": None},
            {},
            by_email={"joe@example.com": "+15550001111"},
            by_profile={},
        )
        self.assertEqual(phone, "+15550001111")

    def test_excel_force_text_prevents_scientific_notation(self):
        # UK-length numbers get mangled to 4.47E+11 when Excel treats them as nums.
        forced = coaching_cohort.excel_force_text("447544123456")
        self.assertEqual(forced, '="447544123456"')
        self.assertEqual(coaching_cohort.excel_force_text(""), "")
        # Idempotent if already wrapped.
        self.assertEqual(
            coaching_cohort.excel_force_text('="447544123456"'),
            '="447544123456"',
        )

    def test_as_phone_text_from_float_keeps_full_digits(self):
        # Simulate a float that would print as 4.47544E+11
        self.assertEqual(
            coaching_cohort._as_phone_text(4.47544123456e11),
            "447544123456",
        )


if __name__ == "__main__":
    unittest.main()
