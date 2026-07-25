from __future__ import annotations

import unittest
from unittest.mock import patch

from app.community_programming.contracts import EntitlementMismatchError
from app.community_programming.entitlements import (
    require_community_programming_entitlement,
)


class CommunityProgrammingEntitlementTests(unittest.TestCase):
    @patch("app.community_programming.entitlements.coaching_entitlements.get_active_entitlements")
    def test_low_tier_is_allowed(self, get_active):
        get_active.return_value = [
            {"id": "ent-low", "tier": "low_tier", "access_active": True}
        ]
        entitlement = require_community_programming_entitlement("profile-1")
        self.assertEqual(entitlement["id"], "ent-low")

    @patch("app.community_programming.entitlements.coaching_entitlements.get_active_entitlements")
    def test_offer_derived_low_tier_is_allowed(self, get_active):
        get_active.return_value = [
            {
                "id": "ent-low",
                "tier": None,
                "offer": {"tier": "low_tier"},
                "access_active": True,
            }
        ]
        entitlement = require_community_programming_entitlement("profile-1")
        self.assertEqual(entitlement["id"], "ent-low")

    @patch("app.community_programming.entitlements.coaching_entitlements.get_active_entitlements")
    def test_high_tier_is_never_silently_routed_here(self, get_active):
        get_active.return_value = [
            {"id": "ent-high", "tier": "high_tier", "access_active": True}
        ]
        with self.assertRaisesRegex(
            EntitlementMismatchError,
            "community_programming_replaced_by_full_coaching",
        ):
            require_community_programming_entitlement("profile-1")

    @patch("app.community_programming.entitlements.coaching_entitlements.get_active_entitlements")
    def test_upgrade_wins_over_stale_low_tier_grant(self, get_active):
        get_active.return_value = [
            {"id": "ent-low", "tier": "low_tier", "access_active": True},
            {"id": "ent-high", "tier": "high_tier", "access_active": True},
        ]
        with self.assertRaises(EntitlementMismatchError):
            require_community_programming_entitlement("profile-1")

    @patch("app.community_programming.entitlements.coaching_entitlements.get_active_entitlements")
    def test_missing_community_entitlement_is_rejected(self, get_active):
        get_active.return_value = []
        with self.assertRaisesRegex(
            EntitlementMismatchError, "community_30_entitlement_required"
        ):
            require_community_programming_entitlement("profile-1")


if __name__ == "__main__":
    unittest.main()

