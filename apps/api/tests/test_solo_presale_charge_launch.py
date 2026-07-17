from __future__ import annotations

import os
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app


class _FakeResult:
    def __init__(self, data):
        self.data = data


class _FakeQuery:
    def __init__(self, rows):
        self._rows = rows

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

    def update(self, *_a, **_k):
        return self

    def execute(self):
        return _FakeResult(self._rows)


class _FakeSupabase:
    def __init__(self, rows):
        self._rows = rows

    def table(self, _name: str):
        return _FakeQuery(self._rows)


def test_solo_charge_launch_dry_run_ends_trial_count():
    ents = [
        {
            "id": "ent-1",
            "coach_id": "coach-1",
            "email": "a@test.com",
            "status": "reserved",
            "granted_at": None,
            "created_at": "2026-06-01T00:00:00+00:00",
            "stripe_customer_id": "cus_1",
            "stripe_subscription_id": "sub_trialing",
            "buyer_phone": "+15551234567",
        },
    ]
    trialing_sub = {
        "status": "trialing",
        "cancel_at_period_end": False,
        "cancel_at": None,
    }

    with patch(
        "app.services.coaching_public.get_coaching_supabase",
        return_value=_FakeSupabase(ents),
    ), patch(
        "app.services.coaching_public.community_member_coach_ids",
        return_value=["coach-1"],
    ), patch(
        "app.services.stripe_billing.is_configured",
        return_value=True,
    ), patch(
        "app.services.stripe_billing.normalize_stripe_subscription_id",
        side_effect=lambda v: v,
    ), patch(
        "app.services.stripe_billing.retrieve_subscription",
        return_value=trialing_sub,
    ):
        from app.services.coaching_public import charge_solo_presale_launch_subscriptions

        result = charge_solo_presale_launch_subscriptions(
            "coach-1", limit=50, dry_run=True
        )

    assert result["dry_run"] is True
    assert result["kind"] == "solo"
    assert result["card_down"] == 1
    assert result["charged"] == 1


def test_solo_charge_launch_ends_trial():
    ents = [
        {
            "id": "ent-1",
            "coach_id": "coach-1",
            "email": "a@test.com",
            "status": "reserved",
            "granted_at": None,
            "created_at": "2026-06-01T00:00:00+00:00",
            "stripe_customer_id": "cus_1",
            "stripe_subscription_id": "sub_trialing",
        },
    ]
    trialing_sub = {
        "status": "trialing",
        "cancel_at_period_end": True,
        "cancel_at": None,
    }

    with patch(
        "app.services.coaching_public.get_coaching_supabase",
        return_value=_FakeSupabase(ents),
    ), patch(
        "app.services.coaching_public.community_member_coach_ids",
        return_value=["coach-1"],
    ), patch(
        "app.services.stripe_billing.is_configured",
        return_value=True,
    ), patch(
        "app.services.stripe_billing.normalize_stripe_subscription_id",
        side_effect=lambda v: v,
    ), patch(
        "app.services.stripe_billing.retrieve_subscription",
        return_value=trialing_sub,
    ), patch(
        "app.services.stripe_billing.reactivate_subscription",
    ) as reactivate, patch(
        "app.services.stripe_billing.end_subscription_trial_now",
    ) as end_trial:
        from app.services.coaching_public import charge_solo_presale_launch_subscriptions

        result = charge_solo_presale_launch_subscriptions(
            "coach-1", limit=50, dry_run=False
        )

    assert result["charged"] == 1
    assert result["reactivated"] == 1
    reactivate.assert_called_once_with("sub_trialing")
    end_trial.assert_called_once_with("sub_trialing")


def test_coach_charge_launch_route_requires_auth():
    with patch.dict(os.environ, {"COACHING_STRIPE_SECRET_KEY": "sk_test_x"}, clear=False):
        client = TestClient(app)
        res = client.post("/coaching/me/presale/charge-launch?dry_run=true")
    assert res.status_code in (401, 403)
