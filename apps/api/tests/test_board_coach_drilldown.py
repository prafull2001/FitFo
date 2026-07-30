"""Tests for the per-coach board drilldown (subscriptions/MRR/escrow)."""

from __future__ import annotations

import unittest
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import patch

from app.services import board_coach_drilldown


class FakeQuery:
    """Chainable stand-in: every builder method returns self; execute()
    resolves to the canned rows for that table."""

    def __init__(self, data):
        self._data = data

    def execute(self):
        return SimpleNamespace(data=self._data, count=None)

    def __getattr__(self, _name):
        def method(*_args, **_kwargs):
            return self

        return method


class FakeSupabase:
    def __init__(self, data_by_table):
        self._data_by_table = data_by_table

    def table(self, name):
        return FakeQuery(self._data_by_table.get(name, []))


NOW = datetime.now(timezone.utc)


def _base_tables():
    return {
        "coaching_coaches": [
            {
                "id": "coach-1",
                "name": "Jordan",
                "handle": "coachjordan",
                "brand_name": "Blake Performance",
                "platform_fee_bps": 3000,
            }
        ],
        "coaching_offers": [
            {
                "id": "offer-month",
                "slug": "premium-monthly",
                "offer_type": "subscription",
                "amount_cents": 19900,
                "currency": "usd",
                "billing_interval": "month",
                "active": True,
                "tier": "high_tier",
            },
            {
                "id": "offer-year",
                "slug": "annual",
                "offer_type": "subscription",
                "amount_cents": 120000,
                "currency": "usd",
                "billing_interval": "year",
                "active": True,
                "tier": None,
            },
            {
                "id": "offer-onetime",
                "slug": "12-week",
                "offer_type": "one_time",
                "amount_cents": 34900,
                "currency": "usd",
                "billing_interval": None,
                "active": True,
                "tier": None,
            },
        ],
        "coaching_entitlements": [
            # Two live monthly subs (one Commas), one live annual, one live
            # one-time (no MRR), one churned monthly.
            {
                "id": "e1",
                "status": "active",
                "access_active": True,
                "tier": "high_tier",
                "payment_provider": None,
                "granted_at": (NOW - timedelta(days=3)).isoformat(),
                "revoked_at": None,
                "offer_id": "offer-month",
            },
            {
                "id": "e2",
                "status": "active",
                "access_active": True,
                "tier": "high_tier",
                "payment_provider": "commas",
                "granted_at": (NOW - timedelta(days=100)).isoformat(),
                "revoked_at": None,
                "offer_id": "offer-month",
            },
            {
                "id": "e3",
                "status": "active",
                "access_active": True,
                "tier": None,
                "payment_provider": None,
                "granted_at": (NOW - timedelta(days=40)).isoformat(),
                "revoked_at": None,
                "offer_id": "offer-year",
            },
            {
                "id": "e4",
                "status": "active",
                "access_active": True,
                "tier": None,
                "payment_provider": None,
                "granted_at": (NOW - timedelta(days=10)).isoformat(),
                "revoked_at": None,
                "offer_id": "offer-onetime",
            },
            {
                "id": "e5",
                "status": "cancelled",
                "access_active": False,
                "tier": None,
                "payment_provider": None,
                "granted_at": (NOW - timedelta(days=60)).isoformat(),
                "revoked_at": (NOW - timedelta(days=5)).isoformat(),
                "offer_id": "offer-month",
            },
        ],
        "coaching_payment_allocations": [
            {"amount_cents": 5000, "escrow_status": "held"},
            {"amount_cents": 7000, "escrow_status": "held"},
            {"amount_cents": 9000, "escrow_status": "released"},
        ],
        "coaching_transactions": [
            {
                "id": "t1",
                "kind": "subscription",
                "status": "succeeded",
                "gross_cents": 19900,
                "platform_fee_cents": 5970,
                "net_cents": 13930,
                "refunded_cents": 0,
                "payment_provider": None,
                "created_at": NOW.isoformat(),
            }
        ],
    }


class CoachDrilldownTests(unittest.TestCase):
    def _drilldown(self, tables, **kwargs):
        with patch.object(
            board_coach_drilldown,
            "get_coaching_supabase",
            return_value=FakeSupabase(tables),
        ):
            return board_coach_drilldown.get_coach_drilldown("coach-1", **kwargs)

    def test_unknown_coach_is_unavailable(self) -> None:
        result = self._drilldown({**_base_tables(), "coaching_coaches": []})
        self.assertFalse(result["available"])

    def test_mrr_uses_the_monetization_board_formula(self) -> None:
        result = self._drilldown(_base_tables(), days=30)

        subs = result["subscriptions"]
        # 2 × $199 monthly + $1200/12 annual; one-time contributes nothing.
        self.assertEqual(subs["mrr_cents"], 19900 * 2 + 10000)
        self.assertEqual(subs["active_total"], 4)
        # NULL provider means Stripe.
        self.assertEqual(subs["by_provider"], {"stripe": 3, "commas": 1})
        self.assertEqual(subs["by_status"]["active"], 4)
        self.assertEqual(subs["by_status"]["cancelled"], 1)
        # granted within 30d: e1, e4; revoked within 30d: e5.
        self.assertEqual(subs["new_in_window"], 2)
        self.assertEqual(subs["churned_in_window"], 1)

    def test_offer_book_carries_live_subscriber_counts(self) -> None:
        result = self._drilldown(_base_tables())

        offers = {row["slug"]: row for row in result["offers"]}
        self.assertEqual(offers["premium-monthly"]["active_subscribers"], 2)
        self.assertEqual(offers["annual"]["active_subscribers"], 1)
        self.assertEqual(offers["12-week"]["active_subscribers"], 1)

    def test_escrow_grouped_by_status(self) -> None:
        result = self._drilldown(_base_tables())

        self.assertEqual(
            result["escrow"]["held"], {"count": 2, "cents": 12000}
        )
        self.assertEqual(
            result["escrow"]["released"], {"count": 1, "cents": 9000}
        )

    def test_platform_fee_defaults_to_30_pct(self) -> None:
        tables = _base_tables()
        tables["coaching_coaches"][0]["platform_fee_bps"] = None
        result = self._drilldown(tables)
        self.assertEqual(result["coach"]["platform_fee_bps"], 3000)


if __name__ == "__main__":
    unittest.main()
