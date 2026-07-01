from __future__ import annotations

import unittest
from unittest.mock import patch

from tests.coaching_fakes import FakeSupabase


def _db(**overrides):
    tables = {
        "coaching_2on1_presale_leads": [
            {
                "id": "lead-1",
                "redeemed_profile_id": "prof-1",
                "launch_subscription_id": "sub_123",
                "launch_paid_at": "2026-06-01T00:00:00Z",
                "launch_token": "tok-abc",
                "code_redeemed_at": "2026-06-02T00:00:00Z",
            }
        ],
        "coaching_entitlements": [
            {
                "id": "ent-1",
                "profile_id": "prof-1",
                "coach_id": "coach-jacob",
                "stripe_subscription_id": None,
                "access_active": True,
                "status": "active",
                "cancel_at_period_end": False,
                "current_period_end": None,
            }
        ],
        "coaching_coaches": [
            {"id": "coach-jacob", "handle": "jacob", "email": "jacob@fitfo.app"},
        ],
    }
    tables.update(overrides)
    return FakeSupabase(tables)


class LaunchBillingSyncTests(unittest.TestCase):
    def test_sync_links_subscription_onto_entitlement(self):
        from app.services import coaching_2on1_launch as launch

        db = _db()
        with patch.object(launch, "get_coaching_supabase", return_value=db), patch.object(
            launch, "launch_coach_ids", return_value=["coach-jacob"]
        ), patch(
            "app.services.stripe_billing.retrieve_subscription",
            return_value={
                "status": "active",
                "cancel_at_period_end": False,
                "current_period_end": 1_800_000_000,
            },
        ):
            launch.sync_launch_billing_for_profile("prof-1")

        ent = db.tables["coaching_entitlements"][0]
        self.assertEqual(ent["stripe_subscription_id"], "sub_123")
        self.assertTrue(ent["access_active"])

    def test_launch_billing_status_active(self):
        from app.services import coaching_2on1_launch as launch

        db = _db(
            coaching_entitlements=[
                {
                    "id": "ent-1",
                    "profile_id": "prof-1",
                    "coach_id": "coach-jacob",
                    "stripe_subscription_id": "sub_123",
                    "access_active": True,
                    "status": "active",
                    "cancel_at_period_end": False,
                    "current_period_end": "2026-07-01T00:00:00Z",
                }
            ]
        )
        with patch.object(launch, "get_coaching_supabase", return_value=db), patch.object(
            launch, "launch_coach_ids", return_value=["coach-jacob"]
        ), patch.object(
            launch, "sync_launch_billing_for_profile"
        ), patch.object(
            launch, "launch_checkout_url_for_profile",
            return_value="https://www.fitfo.app/launch?u=tok-abc",
        ):
            snap = launch.launch_billing_status_for_profile("prof-1")
        self.assertEqual(snap["status"], "active")
        self.assertIn("launch?u=", snap["checkout_url"])


if __name__ == "__main__":
    unittest.main()
