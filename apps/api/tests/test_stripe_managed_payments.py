"""Checkout Session params for Stripe Managed Payments."""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from app.services import stripe_billing


def _offer(**overrides):
    base = {
        "offer_type": "subscription",
        "amount_cents": 9900,
        "currency": "usd",
        "name": "Coaching",
        "billing_interval": "month",
    }
    base.update(overrides)
    return base


def test_create_checkout_session_enables_managed_payments():
    fake_session = SimpleNamespace(id="cs_test_1", client_secret="sec_1", url=None)
    mock_stripe = MagicMock()
    mock_stripe.checkout.Session.create.return_value = fake_session

    with (
        patch.object(stripe_billing, "_stripe", return_value=mock_stripe),
        patch.object(stripe_billing, "managed_payments_enabled", return_value=True),
        patch.object(
            stripe_billing,
            "managed_payments_tax_code",
            return_value="txcd_10000000",
        ),
    ):
        out = stripe_billing.create_checkout_session(
            offer=_offer(),
            customer_email="buyer@example.com",
            success_url="https://fitfo.app/ok",
            cancel_url="https://fitfo.app/cancel",
            metadata={"offer_id": "off_1"},
            embedded=True,
        )

    assert out["id"] == "cs_test_1"
    kwargs = mock_stripe.checkout.Session.create.call_args.kwargs
    assert kwargs["managed_payments"] == {"enabled": True}
    assert kwargs["ui_mode"] == "embedded"
    assert "payment_method_collection" not in kwargs
    assert "automatic_tax" not in kwargs
    assert "payment_method_types" not in kwargs
    assert "customer_update" not in kwargs
    product_data = kwargs["line_items"][0]["price_data"]["product_data"]
    assert product_data["tax_code"] == "txcd_10000000"
    assert kwargs["billing_address_collection"] == "required"


def test_create_checkout_session_presale_reserve_charges_dollar_deposit():
    """All reserves charge $1 today + save card (no mode=setup / no Managed Payments)."""
    fake_session = SimpleNamespace(id="cs_test_2", client_secret="sec_2", url=None)
    mock_stripe = MagicMock()
    mock_stripe.checkout.Session.create.return_value = fake_session

    with (
        patch.object(stripe_billing, "_stripe", return_value=mock_stripe),
        patch.object(stripe_billing, "managed_payments_enabled", return_value=True),
    ):
        stripe_billing.create_checkout_session(
            offer=_offer(),
            customer_email="buyer@example.com",
            success_url="https://fitfo.app/ok",
            cancel_url="https://fitfo.app/cancel",
            metadata={"offer_id": "off_2", "reserve": "true"},
            embedded=True,
            trial_end=1_800_000_000,
        )

    kwargs = mock_stripe.checkout.Session.create.call_args.kwargs
    assert "managed_payments" not in kwargs
    assert kwargs["mode"] == "payment"
    assert kwargs["ui_mode"] == "embedded"
    assert kwargs["line_items"][0]["price_data"]["unit_amount"] == 100
    assert kwargs["metadata"]["trial_end"] == "1800000000"
    assert kwargs["metadata"]["reserve_amount_cents"] == "9900"
    assert kwargs["metadata"]["deposit_cents"] == "100"
    assert kwargs["payment_intent_data"] == {"setup_future_usage": "off_session"}
    assert kwargs["customer_creation"] == "always"
    assert "Pay $1 today" in kwargs["custom_text"]["submit"]["message"]


def test_create_checkout_session_presale_deposit_saves_card_without_managed_payments():
    """Deposit + Managed Payments cannot use setup_future_usage — MP must be off."""
    fake_session = SimpleNamespace(id="cs_test_dep", client_secret="sec_dep", url=None)
    mock_stripe = MagicMock()
    mock_stripe.checkout.Session.create.return_value = fake_session

    with (
        patch.object(stripe_billing, "_stripe", return_value=mock_stripe),
        patch.object(stripe_billing, "managed_payments_enabled", return_value=True),
        patch.object(
            stripe_billing,
            "managed_payments_tax_code",
            return_value="txcd_10000000",
        ),
    ):
        stripe_billing.create_checkout_session(
            offer=_offer(),
            customer_email="buyer@example.com",
            success_url="https://fitfo.app/ok",
            cancel_url="https://fitfo.app/cancel",
            metadata={"offer_id": "off_dep", "reserve": "true"},
            embedded=True,
            trial_end=1_800_000_000,
            deposit_cents=100,
        )

    kwargs = mock_stripe.checkout.Session.create.call_args.kwargs
    assert kwargs["mode"] == "payment"
    assert "managed_payments" not in kwargs
    assert kwargs["line_items"][0]["price_data"]["unit_amount"] == 100
    assert kwargs["metadata"]["deposit_cents"] == "100"
    assert kwargs["metadata"]["reserve_amount_cents"] == "9900"
    assert kwargs["payment_intent_data"] == {"setup_future_usage": "off_session"}
    assert kwargs["customer_creation"] == "always"
    assert "Pay $1 today" in kwargs["custom_text"]["submit"]["message"]
    assert "tax_code" not in kwargs["line_items"][0]["price_data"]["product_data"]


def test_presale_deposit_cents_charge_full_price_today():
    """Storefront quiz checkout charges monthly price now — no $1 deposit."""
    assert stripe_billing.presale_deposit_cents_for_handle("jesse") == 0
    assert stripe_billing.presale_deposit_cents_for_handle("gabeoreki") == 0
    assert stripe_billing.presale_deposit_cents_for_handle("rohan") == 0


def test_create_checkout_session_can_disable_managed_payments():
    fake_session = SimpleNamespace(id="cs_test_3", client_secret="sec_3", url=None)
    mock_stripe = MagicMock()
    mock_stripe.checkout.Session.create.return_value = fake_session

    with (
        patch.object(stripe_billing, "_stripe", return_value=mock_stripe),
        patch.object(stripe_billing, "managed_payments_enabled", return_value=False),
    ):
        stripe_billing.create_checkout_session(
            offer=_offer(offer_type="one_time"),
            customer_email="buyer@example.com",
            success_url="https://fitfo.app/ok",
            cancel_url="https://fitfo.app/cancel",
            metadata={"offer_id": "off_3"},
            embedded=True,
        )

    kwargs = mock_stripe.checkout.Session.create.call_args.kwargs
    assert "managed_payments" not in kwargs
    product_data = kwargs["line_items"][0]["price_data"]["product_data"]
    assert "tax_code" not in product_data
