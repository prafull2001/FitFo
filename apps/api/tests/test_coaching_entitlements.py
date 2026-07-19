from __future__ import annotations

import unittest
from unittest.mock import patch

from tests.coaching_fakes import FakeSupabase


def _db():
    return FakeSupabase(
        {
            "coaching_entitlements": [
                {
                    "id": "ent-1",
                    "profile_id": "prof-1",
                    "coach_id": "coach-1",
                    "offer_id": "offer-1",
                    "client_id": "client-1",
                    "access_active": True,
                },
                {
                    "id": "ent-2",
                    "profile_id": "prof-1",
                    "coach_id": "coach-2",
                    "offer_id": None,
                    "client_id": "client-2",
                    "access_active": False,
                },
            ],
            "coaching_coaches": [
                {"id": "coach-1", "name": "Rohan", "handle": "rohan", "photo_url": "u", "bio": "b"},
                {"id": "coach-2", "name": "Nuno", "handle": "nuno"},
            ],
            "coaching_offers": [
                {"id": "offer-1", "name": "Elite Coaching"},
            ],
        }
    )


class EntitlementHelperTests(unittest.TestCase):
    def test_get_active_entitlements_only_returns_active_with_coach(self):
        from app.services import coaching_entitlements as svc

        with patch(
            "app.services.coaching_entitlements.get_coaching_supabase", return_value=_db()
        ):
            out = svc.get_active_entitlements("prof-1")

        self.assertEqual(len(out), 1)
        ent = out[0]
        self.assertEqual(ent["id"], "ent-1")
        self.assertEqual(ent["coach"]["name"], "Rohan")
        self.assertEqual(ent["offer"]["name"], "Elite Coaching")

    def test_require_entitlement_returns_active_for_coach(self):
        from app.services import coaching_entitlements as svc

        with patch(
            "app.services.coaching_entitlements.get_coaching_supabase", return_value=_db()
        ):
            ent = svc.require_entitlement("prof-1", "coach-1")
        self.assertEqual(ent["id"], "ent-1")
        self.assertEqual(ent["client_id"], "client-1")

    def test_require_entitlement_raises_without_access(self):
        from app.services import coaching_entitlements as svc

        with patch(
            "app.services.coaching_entitlements.get_coaching_supabase", return_value=_db()
        ):
            with self.assertRaises(PermissionError):
                svc.require_entitlement("prof-1", "coach-2")  # inactive
            with self.assertRaises(PermissionError):
                svc.require_entitlement("prof-1", "coach-nope")  # no row

    def test_require_entitlement_for_coach_group_accepts_duo_partner(self):
        from app.services import coaching_entitlements as svc

        with patch(
            "app.services.coaching_entitlements.get_coaching_supabase", return_value=_db()
        ):
            with patch(
                "app.services.coaching_entitlements._duo_partner_coach_ids",
                return_value=["coach-1"],
            ):
                # Entitlement is under coach-1; hub opens chat as coach-2.
                ent = svc.require_entitlement_for_coach_group("prof-1", "coach-2")
        self.assertEqual(ent["id"], "ent-1")
        self.assertEqual(ent["coach_id"], "coach-1")

    def test_require_chat_access_direct_allows_community_member(self):
        from app.services import coaching_entitlements as svc

        with patch(
            "app.services.coaching_entitlements.get_coaching_supabase", return_value=_db()
        ):
            with patch(
                "app.services.coaching_entitlements.require_entitlement_for_coach_group",
                side_effect=PermissionError("no_entitlement"),
            ):
                with patch(
                    "app.services.coaching_entitlements.is_community_member_for_coach",
                    return_value=True,
                ):
                    with patch(
                        "app.services.coaching_client.ensure_client_for_coach",
                        return_value={"id": "client-community"},
                    ):
                        ent = svc.require_chat_access(
                            "prof-1", "coach-2", kind="direct"
                        )
        self.assertEqual(ent["client_id"], "client-community")
        self.assertEqual(ent["coach_id"], "coach-2")

    def test_require_chat_access_direct_allows_waitlist_outreach_lead(self):
        from app.services import coaching_entitlements as svc

        with patch(
            "app.services.coaching_entitlements.require_entitlement_for_coach_group",
            side_effect=PermissionError("no_entitlement"),
        ), patch(
            "app.services.coaching_entitlements.is_community_member_for_coach",
            return_value=False,
        ), patch(
            "app.services.coaching_entitlements.is_presale_preview_member",
            return_value=False,
        ), patch(
            "app.services.coaching_entitlements._linked_client_for_direct_chat",
            return_value={
                "id": "client-waitlist",
                "status": "waitlist",
                "source": "webinar_followup",
            },
        ):
            ent = svc.require_chat_access("prof-1", "coach-jesse", kind="direct")
        self.assertEqual(ent["client_id"], "client-waitlist")
        self.assertEqual(ent["coach_id"], "coach-jesse")

    def test_require_chat_access_general_still_blocks_waitlist_only(self):
        from app.services import coaching_entitlements as svc

        with patch(
            "app.services.coaching_entitlements.require_entitlement_for_coach_group",
            side_effect=PermissionError("no_entitlement"),
        ), patch(
            "app.services.coaching_entitlements.is_community_member_for_coach",
            return_value=False,
        ), patch(
            "app.services.coaching_entitlements.is_presale_preview_member",
            return_value=False,
        ), patch(
            "app.services.coaching_entitlements._linked_client_for_direct_chat",
            return_value={
                "id": "client-waitlist",
                "status": "waitlist",
                "source": "webinar_followup",
            },
        ):
            with self.assertRaises(PermissionError):
                svc.require_chat_access("prof-1", "coach-jesse", kind="general")

    @patch("app.services.coaching_entitlements.is_active_community_member", return_value=False)
    @patch("app.services.coaching_entitlements.get_active_entitlements")
    def test_can_view_community_leaderboard_allows_launch_entitlement(
        self,
        get_active,
        _is_member,
    ):
        from app.services import coaching_entitlements as svc

        get_active.return_value = [{"coach_id": "coach-jacob"}]
        with patch(
            "app.services.coaching_entitlements._community_record",
            return_value={"id": "comm-1", "name": "Jacob & Nuno", "coach_id": "coach-nuno"},
        ):
            with patch(
                "app.services.coaching_cohort._jacob_nuno_coach_ids",
                return_value=frozenset({"coach-jacob", "coach-nuno"}),
            ):
                allowed = svc.can_view_community_leaderboard("prof-1", "comm-1")
        self.assertTrue(allowed)


if __name__ == "__main__":
    unittest.main()
