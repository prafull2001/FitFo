"""Stale solo reserve holds must not rebill buyers who already paid."""

from __future__ import annotations

from unittest.mock import patch

from app.services import coaching_public


class _FakeResult:
    def __init__(self, data):
        self.data = data


class _FakeQuery:
    def __init__(self, rows, updates):
        self._rows = rows
        self._updates = updates
        self._payload = None

    def select(self, *_a, **_k):
        return self

    def in_(self, *_a, **_k):
        return self

    def limit(self, *_a, **_k):
        return self

    def eq(self, *_a, **_k):
        return self

    def is_(self, *_a, **_k):
        return self

    def update(self, payload):
        self._payload = payload
        self._updates.append(payload)
        return self

    def execute(self):
        return _FakeResult(self._rows)


class _FakeSupabase:
    def __init__(self, rows):
        self._rows = rows
        self.updates = []

    def table(self, _name: str):
        return _FakeQuery(self._rows, self.updates)


def test_fetch_unpaid_skips_holds_when_buyer_already_paid():
    rows = [
        {
            "id": "ent-paid",
            "coach_id": "coach-1",
            "email": "arjun@test.com",
            "status": "active",
            "granted_at": "2026-07-10T00:00:00+00:00",
            "stripe_customer_id": "cus_new",
            "stripe_subscription_id": "sub_paid",
            "buyer_phone": "+15550001111",
        },
        {
            "id": "ent-stale",
            "coach_id": "coach-1",
            "email": "arjun@test.com",
            "status": "reserved",
            "granted_at": None,
            "stripe_customer_id": "cus_old",
            "stripe_subscription_id": "sub_old",
            "buyer_phone": "+15550001111",
        },
        {
            "id": "ent-other",
            "coach_id": "coach-1",
            "email": "other@test.com",
            "status": "reserved",
            "granted_at": None,
            "stripe_customer_id": "cus_other",
            "stripe_subscription_id": "sub_other",
            "buyer_phone": "+15550002222",
        },
    ]
    with patch.object(
        coaching_public, "get_coaching_supabase", return_value=_FakeSupabase(rows)
    ), patch.object(
        coaching_public, "community_member_coach_ids", return_value=["coach-1"]
    ), patch.object(
        coaching_public.stripe_billing,
        "normalize_stripe_customer_id",
        side_effect=lambda v: v,
    ), patch.object(
        coaching_public.stripe_billing,
        "normalize_stripe_subscription_id",
        side_effect=lambda v: v,
    ):
        chargeable, stale = coaching_public._fetch_solo_presale_unpaid_entitlements(
            "coach-1", limit=50
        )

    assert [r["id"] for r in chargeable] == ["ent-other"]
    assert [r["id"] for r in stale] == ["ent-stale"]


def test_charge_dry_run_counts_stale_as_already_paid():
    rows = [
        {
            "id": "ent-paid",
            "coach_id": "coach-1",
            "email": "arjun@test.com",
            "status": "active",
            "granted_at": "2026-07-10T00:00:00+00:00",
            "stripe_customer_id": "cus_new",
            "stripe_subscription_id": "sub_paid",
            "buyer_phone": "+15550001111",
        },
        {
            "id": "ent-stale",
            "coach_id": "coach-1",
            "email": "arjun@test.com",
            "status": "reserved",
            "granted_at": None,
            "stripe_customer_id": "cus_old",
            "stripe_subscription_id": "sub_old",
            "buyer_phone": "+15550001111",
        },
    ]
    with patch.object(
        coaching_public, "get_coaching_supabase", return_value=_FakeSupabase(rows)
    ), patch.object(
        coaching_public, "community_member_coach_ids", return_value=["coach-1"]
    ), patch.object(
        coaching_public, "_solo_coach_charge_offer", return_value=(10000, "usd", "X")
    ), patch.object(
        coaching_public.stripe_billing, "is_configured", return_value=True
    ), patch.object(
        coaching_public.stripe_billing,
        "normalize_stripe_customer_id",
        side_effect=lambda v: v,
    ), patch.object(
        coaching_public.stripe_billing,
        "normalize_stripe_subscription_id",
        side_effect=lambda v: v,
    ):
        result = coaching_public.charge_solo_presale_launch_subscriptions(
            "coach-1", limit=50, dry_run=True
        )

    assert result["charged"] == 0
    assert result["already_paid"] == 1
    assert result["card_down"] == 0
