from __future__ import annotations

import unittest
from unittest.mock import patch

from tests.coaching_fakes import FakeSupabase


def _db(**overrides):
    tables = {
        "coaching_presale_leads": [
            {
                "id": "lead-jesse",
                "coach_id": "coach-jesse",
                "name": "Rhett Reasons",
                "email": "rhett@example.com",
                "phone": "+17608143020",
                "community_access_code": None,
                "code_redeemed_at": None,
                "redeemed_profile_id": None,
            }
        ],
        "coaching_coaches": [
            {
                "id": "coach-jesse",
                "handle": "jesse",
                "name": "Jesse Wilson",
                "brand_name": "Jesse Wilson",
                "email": "jessekwilson7@gmail.com",
            }
        ],
        "coaching_communities": [],
        "coaching_community_members": [],
        "coaching_entitlements": [],
        "coaching_clients": [],
    }
    tables.update(overrides)
    return FakeSupabase(tables)


class PresaleAccessCodeTests(unittest.TestCase):
    def test_prefix_for_jesse(self):
        from app.services import coaching_presale_access as access

        self.assertEqual(access.prefix_for_coach({"handle": "jesse"}), "JW")
        self.assertEqual(access.prefix_for_coach({"handle": "jesse_wilson7"}), "JW")

    def test_issue_access_code_matches_ten_digit_phone(self):
        from app.services import coaching_presale_access as access

        db = _db(
            coaching_presale_leads=[
                {
                    "id": "lead-jesse",
                    "coach_id": "coach-jesse",
                    "name": "Rhett Reasons",
                    "email": "rhett@example.com",
                    "phone": "+17608143020",
                    "community_access_code": None,
                    "code_redeemed_at": None,
                    "redeemed_profile_id": None,
                }
            ],
        )
        with patch.object(access, "get_coaching_supabase", return_value=db):
            result = access.issue_access_code_for_phone(
                "7608143020",
                coach_id="coach-jesse",
                force_new=True,
            )
        self.assertIsNotNone(result)
        code = (result or {}).get("access_code") or ""
        self.assertTrue(code.startswith("JW-"), code)

    def test_issue_access_code_uses_jw_prefix(self):
        from app.services import coaching_presale_access as access

        db = _db()
        with patch.object(access, "get_coaching_supabase", return_value=db):
            result = access.issue_access_code_for_lead_id("lead-jesse", force_new=True)
        self.assertIsNotNone(result)
        code = (result or {}).get("access_code") or ""
        self.assertTrue(code.startswith("JW-"), code)
        lead = db.tables["coaching_presale_leads"][0]
        self.assertEqual(lead.get("community_access_code"), code)

    def test_redeem_grants_entitlement_without_payment(self):
        from app.services import coaching_presale_access as access

        db = _db(
            coaching_coaches=[
                {
                    "id": "coach-jesse",
                    "handle": "jesse",
                    "name": "Jesse Wilson",
                    "brand_name": "Jesse Wilson",
                    "email": "jessekwilson7@gmail.com",
                    "launch_at": "2099-07-18T00:00:00+00:00",
                }
            ],
            coaching_presale_leads=[
                {
                    "id": "lead-jesse",
                    "coach_id": "coach-jesse",
                    "name": "Rhett Reasons",
                    "email": "rhett@example.com",
                    "phone": "+17608143020",
                    "community_access_code": "JW-ABC123",
                    "code_redeemed_at": None,
                    "redeemed_profile_id": None,
                    "card_saved_at": "2026-07-10T12:00:00+00:00",
                }
            ],
            coaching_communities=[
                {
                    "id": "comm-jesse",
                    "coach_id": "coach-jesse",
                    "name": "Jesse Wilson",
                    "is_default": True,
                }
            ],
        )
        def fake_ensure_client_for_coach(profile_id, coach_id, *, email=None, name=None):
            row = {
                "id": "client-1",
                "coach_id": coach_id,
                "profile_id": profile_id,
                "email": email,
                "name": name,
                "status": "active",
            }
            db.tables.setdefault("coaching_clients", []).append(row)
            return row

        with patch.object(access, "get_coaching_supabase", return_value=db), patch(
            "app.services.coaching_community.ensure_default_community",
            return_value={"id": "comm-jesse", "coach_id": "coach-jesse", "name": "Jesse Wilson"},
        ), patch(
            "app.services.coaching_client.ensure_client_for_coach",
            side_effect=fake_ensure_client_for_coach,
        ), patch(
            "app.services.coaching_client.get_client_by_profile",
            return_value=None,
        ), patch(
            "app.services.coaching_client.sync_profile_intake_to_client",
            return_value=None,
        ):
            result = access.redeem_code(code="JW-ABC123", profile_id="prof-1")

        self.assertTrue(result.get("ok"))
        self.assertTrue(result.get("presale_preview"))
        self.assertEqual(result.get("community_name"), "Jesse Wilson")
        self.assertEqual(len(db.tables["coaching_entitlements"]), 1)
        ent = db.tables["coaching_entitlements"][0]
        self.assertEqual(ent.get("status"), "reserved")
        self.assertTrue(ent.get("access_active"))
        self.assertEqual(len(db.tables["coaching_clients"]), 1)
        lead = db.tables["coaching_presale_leads"][0]
        self.assertEqual(lead.get("redeemed_profile_id"), "prof-1")
        self.assertIsNotNone(lead.get("code_redeemed_at"))


if __name__ == "__main__":
    unittest.main()
