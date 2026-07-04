from __future__ import annotations

import unittest
from unittest.mock import patch

from tests.coaching_fakes import FakeSupabase


def _db(**overrides):
    tables = {
        "coaching_2on1_presale_leads": [
            {
                "id": "lead-1",
                "name": "Alex",
                "email": "alex@example.com",
                "phone": "+15551234567",
                "community_access_code": "JN-ABC123",
                "code_redeemed_at": None,
                "redeemed_profile_id": None,
                "launch_paid_at": None,
                "launch_subscription_id": None,
                "launch_token": "tok-abc",
            }
        ],
        "coaching_communities": [
            {
                "id": "comm-1",
                "name": "Jacob & Nuno",
                "coach_id": "coach-jacob",
            }
        ],
        "coaching_coaches": [
            {"id": "coach-jacob", "handle": "jacob", "email": "jacob@fitfo.app"},
            {"id": "coach-nuno", "handle": "nuno", "email": "nuno@fitfo.app"},
        ],
        "coaching_community_members": [],
        "coaching_entitlements": [],
        "coaching_clients": [],
    }
    tables.update(overrides)
    return FakeSupabase(tables)


class LaunchRedeemBillingTests(unittest.TestCase):
    def test_redeem_rejects_unpaid_code(self):
        from app.services import coaching_2on1_launch as launch

        db = _db()
        with patch.object(launch, "get_coaching_supabase", return_value=db), patch.object(
            launch, "ensure_launch_community",
            return_value={"community_id": "comm-1", "owner_coach_id": "coach-jacob"},
        ):
            with self.assertRaises(ValueError) as ctx:
                launch.redeem_code(code="JN-ABC123", profile_id="prof-1")
        self.assertEqual(str(ctx.exception), "payment_required")

    def test_redeem_allows_paid_code(self):
        from app.services import coaching_2on1_launch as launch

        db = _db(
            coaching_2on1_presale_leads=[
                {
                    "id": "lead-1",
                    "name": "Alex",
                    "email": "alex@example.com",
                    "phone": "+15551234567",
                    "community_access_code": "JN-ABC123",
                    "code_redeemed_at": None,
                    "redeemed_profile_id": None,
                    "launch_paid_at": "2026-07-01T00:00:00Z",
                    "launch_subscription_id": "sub_123",
                    "launch_token": "tok-abc",
                }
            ]
        )
        with patch.object(launch, "get_coaching_supabase", return_value=db), patch.object(
            launch, "ensure_launch_community",
            return_value={"community_id": "comm-1", "owner_coach_id": "coach-jacob"},
        ), patch.object(
            launch, "sync_launch_client_for_all_coaches", return_value="client-1"
        ), patch.object(
            launch, "sync_launch_billing_for_profile"
        ), patch.object(
            launch, "get_launch_owner_coach",
            return_value={"id": "coach-jacob", "name": "Jacob"},
        ):
            result = launch.redeem_code(code="JN-ABC123", profile_id="prof-1")

        self.assertTrue(result["ok"])
        lead = db.tables["coaching_2on1_presale_leads"][0]
        self.assertEqual(lead["redeemed_profile_id"], "prof-1")

if __name__ == "__main__":
    unittest.main()
