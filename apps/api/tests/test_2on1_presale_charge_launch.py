from __future__ import annotations

import os
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient

from app.main import app

_ADMIN_HEADERS = {"X-Admin-Token": "test-admin-token"}


class _FakeResult:
    def __init__(self, data):
        self.data = data


class _FakeQuery:
    def __init__(self, rows):
        self._rows = rows

    def select(self, *_a, **_k):
        return self

    def not_(self):
        return self

    def is_(self, *_a, **_k):
        return self

    def limit(self, *_a, **_k):
        return self

    def order(self, *_a, **_k):
        return self

    def eq(self, *_a, **_k):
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


def test_charge_launch_dry_run_preview():
    rows = [
        {
            "id": "lead-1",
            "phone": "+15551234567",
            "email": "n@test.com",
            "name": "Nicholas",
            "source": "jacob-and-nuno",
            "stripe_customer_id": "cus_1",
            "launch_subscription_id": "sub_trialing",
            "launch_paid_at": None,
            "card_saved_at": "2026-06-30T00:00:00+00:00",
        },
    ]

    trialing_sub = {
        "status": "trialing",
        "cancel_at_period_end": True,
        "cancel_at": None,
    }

    with patch.dict(
        os.environ,
        {
            "ADMIN_USERS_ENABLED": "1",
            "ADMIN_API_TOKEN": "test-admin-token",
            "COACHING_STRIPE_SECRET_KEY": "sk_test_x",
        },
        clear=False,
    ), patch(
        "app.services.coaching_public.get_coaching_supabase",
        return_value=_FakeSupabase(rows),
    ), patch(
        "app.services.stripe_billing.retrieve_subscription",
        return_value=trialing_sub,
    ):
        client = TestClient(app)
        res = client.post(
            "/admin/notifications/2on1-presale/charge-launch?dry_run=true&limit=500",
            headers=_ADMIN_HEADERS,
        )

    assert res.status_code == 200, res.text
    body = res.json()
    assert body["dry_run"] is True
    assert body["card_down"] == 1
    assert body["already_paid"] == 0
    assert body["charged"] == 1
    assert body["reactivated"] == 1


def test_charge_launch_dry_run_skips_already_paid_in_stripe():
    rows = [
        {
            "id": "lead-paid",
            "phone": "+15551111111",
            "email": "paid@test.com",
            "name": "Paid",
            "source": "jacob-and-nuno",
            "stripe_customer_id": "cus_paid",
            "launch_subscription_id": "sub_active",
            "launch_paid_at": None,
            "card_saved_at": "2026-06-30T00:00:00+00:00",
        },
        {
            "id": "lead-due",
            "phone": "+15552222222",
            "email": "due@test.com",
            "name": "Due",
            "source": "jacob-and-nuno",
            "stripe_customer_id": "cus_due",
            "launch_subscription_id": "sub_trialing",
            "launch_paid_at": None,
            "card_saved_at": "2026-06-30T00:00:00+00:00",
        },
    ]

    def fake_retrieve(sub_id: str, **kwargs):
        if sub_id == "sub_active":
            return {"status": "active"}
        return {"status": "trialing", "cancel_at_period_end": False}

    with patch.dict(
        os.environ,
        {
            "ADMIN_USERS_ENABLED": "1",
            "ADMIN_API_TOKEN": "test-admin-token",
            "COACHING_STRIPE_SECRET_KEY": "sk_test_x",
        },
        clear=False,
    ), patch(
        "app.services.coaching_public.get_coaching_supabase",
        return_value=_FakeSupabase(rows),
    ), patch(
        "app.services.stripe_billing.retrieve_subscription",
        side_effect=fake_retrieve,
    ):
        client = TestClient(app)
        res = client.post(
            "/admin/notifications/2on1-presale/charge-launch?dry_run=true&limit=500",
            headers=_ADMIN_HEADERS,
        )

    assert res.status_code == 200, res.text
    body = res.json()
    assert body["card_down"] == 2
    assert body["already_paid"] == 1
    assert body["charged"] == 1


def test_charge_launch_end_trial():
    rows = [
        {
            "id": "lead-1",
            "phone": "+15551234567",
            "email": "n@test.com",
            "name": "Nicholas",
            "source": "jacob-and-nuno",
            "stripe_customer_id": "cus_1",
            "launch_subscription_id": "sub_trialing",
            "launch_paid_at": None,
            "card_saved_at": "2026-06-30T00:00:00+00:00",
        },
    ]

    trialing_sub = {
        "status": "trialing",
        "cancel_at_period_end": True,
    }

    with patch.dict(
        os.environ,
        {
            "ADMIN_USERS_ENABLED": "1",
            "ADMIN_API_TOKEN": "test-admin-token",
            "COACHING_STRIPE_SECRET_KEY": "sk_test_x",
        },
        clear=False,
    ), patch(
        "app.services.coaching_public.get_coaching_supabase",
        return_value=_FakeSupabase(rows),
    ), patch(
        "app.services.stripe_billing.retrieve_subscription",
        return_value=trialing_sub,
    ), patch(
        "app.services.stripe_billing.reactivate_subscription",
        return_value={"id": "sub_trialing"},
    ) as reactivate, patch(
        "app.services.stripe_billing.end_subscription_trial_now",
        return_value={"id": "sub_trialing", "status": "active"},
    ) as end_trial:
        from app.services.coaching_public import charge_2on1_presale_launch_subscriptions

        result = charge_2on1_presale_launch_subscriptions(limit=500, dry_run=False)

    assert result["charged"] == 1
    assert result["reactivated"] == 1
    reactivate.assert_called_once_with("sub_trialing")
    end_trial.assert_called_once_with("sub_trialing")


def test_charge_launch_trial_decline_mints_card_repair_link():
    rows = [
        {
            "id": "lead-raian",
            "phone": "+447561008579",
            "email": "raian@test.com",
            "name": "Raian",
            "source": "jacob-and-nuno",
            "stripe_customer_id": "cus_raian",
            "launch_subscription_id": "sub_trialing",
            "launch_paid_at": None,
            "card_saved_at": "2026-06-29T00:00:00+00:00",
        },
    ]

    trialing_sub = {"status": "trialing", "cancel_at_period_end": False}

    with patch.dict(
        os.environ,
        {"COACHING_STRIPE_SECRET_KEY": "sk_test_x"},
        clear=False,
    ), patch(
        "app.services.coaching_public.get_coaching_supabase",
        return_value=_FakeSupabase(rows),
    ), patch(
        "app.services.stripe_billing.retrieve_subscription",
        return_value=trialing_sub,
    ), patch(
        "app.services.stripe_billing.end_subscription_trial_now",
        side_effect=Exception("Your card was declined."),
    ), patch(
        "app.services.stripe_billing.create_customer_card_setup_session",
        return_value="https://checkout.stripe.test/repair",
    ) as mint:
        from app.services.coaching_public import charge_2on1_presale_launch_subscriptions

        result = charge_2on1_presale_launch_subscriptions(
            limit=500, dry_run=False, lead_id="lead-raian"
        )

    assert result["charged"] == 0
    assert (result["card_declined"] + result["failed"]) == 1
    assert result["card_links"]
    assert result["card_links"][0]["url"] == "https://checkout.stripe.test/repair"
    mint.assert_called_once()


def test_create_2on1_presale_subscription_uses_price_id():
    with patch.dict(
        os.environ,
        {"COACHING_STRIPE_SECRET_KEY": "sk_test_x"},
        clear=False,
    ), patch(
        "app.services.stripe_billing._stripe",
    ) as stripe_fn, patch(
        "app.services.stripe_billing._2on1_presale_price_id",
        return_value="price_2on1",
    ):
        fake_stripe = MagicMock()
        fake_stripe.Subscription.create.return_value = MagicMock(id="sub_new")
        stripe_fn.return_value = fake_stripe

        from app.services.stripe_billing import create_2on1_presale_subscription

        sub_id = create_2on1_presale_subscription(
            customer_id="cus_1",
            phone="+15551234567",
            trial_end=None,
            metadata={"2on1_presale": "true", "phone": "+15551234567"},
            payment_method_id="pm_test",
        )

    assert sub_id == "sub_new"
    fake_stripe.Subscription.create.assert_called_once()
    params = fake_stripe.Subscription.create.call_args.kwargs
    assert params["customer"] == "cus_1"
    assert params["items"] == [{"price": "price_2on1"}]
    assert params["default_payment_method"] == "pm_test"
    assert params["payment_behavior"] == "error_if_incomplete"
    assert "trial_end" not in params


def test_charge_launch_repairs_json_stripe_customer_id():
    import json

    customer_blob = json.dumps(
        {
            "id": "cus_Und57fHavBDSvW",
            "object": "customer",
            "email": "seahawksforlife57@gmail.com",
        }
    )
    rows = [
        {
            "id": "lead-1",
            "phone": "+15551234567",
            "email": "n@test.com",
            "name": "Nicholas",
            "source": "jacob-and-nuno",
            "stripe_customer_id": customer_blob,
            "launch_subscription_id": "sub_trialing",
            "launch_paid_at": None,
            "card_saved_at": "2026-06-30T00:00:00+00:00",
        },
    ]

    trialing_sub = {"status": "trialing", "cancel_at_period_end": False}

    with patch.dict(
        os.environ,
        {
            "ADMIN_USERS_ENABLED": "1",
            "ADMIN_API_TOKEN": "test-admin-token",
            "COACHING_STRIPE_SECRET_KEY": "sk_test_x",
        },
        clear=False,
    ), patch(
        "app.services.coaching_public.get_coaching_supabase",
        return_value=_FakeSupabase(rows),
    ), patch(
        "app.services.stripe_billing.retrieve_subscription",
        return_value=trialing_sub,
    ), patch(
        "app.services.stripe_billing.end_subscription_trial_now",
        return_value={"id": "sub_trialing", "status": "active"},
    ) as end_trial:
        from app.services.coaching_public import charge_2on1_presale_launch_subscriptions

        result = charge_2on1_presale_launch_subscriptions(limit=500, dry_run=False)

    assert result["charged"] == 1
    end_trial.assert_called_once_with("sub_trialing")


def test_charge_launch_filters_to_single_lead_id():
    rows = [
        {
            "id": "lead-keep",
            "phone": "+15551234567",
            "email": "keep@test.com",
            "name": "Keep",
            "source": "jacob-and-nuno",
            "stripe_customer_id": "cus_keep",
            "launch_subscription_id": "sub_keep",
            "launch_paid_at": None,
            "card_saved_at": "2026-06-30T00:00:00+00:00",
        },
        {
            "id": "lead-skip",
            "phone": "+15559876543",
            "email": "skip@test.com",
            "name": "Skip",
            "source": "jacob-and-nuno",
            "stripe_customer_id": "cus_skip",
            "launch_subscription_id": "sub_skip",
            "launch_paid_at": None,
            "card_saved_at": "2026-06-30T00:00:00+00:00",
        },
    ]

    trialing_sub = {"status": "trialing", "cancel_at_period_end": False}

    with patch.dict(
        os.environ,
        {"COACHING_STRIPE_SECRET_KEY": "sk_test_x"},
        clear=False,
    ), patch(
        "app.services.coaching_public.get_coaching_supabase",
        return_value=_FakeSupabase(rows),
    ), patch(
        "app.services.stripe_billing.retrieve_subscription",
        return_value=trialing_sub,
    ), patch(
        "app.services.stripe_billing.end_subscription_trial_now",
        return_value={"id": "sub_keep", "status": "active"},
    ) as end_trial:
        from app.services.coaching_public import charge_2on1_presale_launch_subscriptions

        result = charge_2on1_presale_launch_subscriptions(
            limit=500, dry_run=False, lead_id="lead-keep"
        )

    assert result["charged"] == 1
    assert result["scanned"] == 1
    end_trial.assert_called_once_with("sub_keep")
