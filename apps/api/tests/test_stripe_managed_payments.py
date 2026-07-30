"""Checkout Session params for coaching — card-only, no Cash App Pay."""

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


def test_create_checkout_session_is_card_only():
    """Coaching Checkout locks to cards so Cash App Pay cannot be saved."""
    fake_session = SimpleNamespace(id="cs_test_1", client_secret="sec_1", url=None)
    mock_stripe = MagicMock()
    mock_stripe.checkout.Session.create.return_value = fake_session

    with (
        patch.object(stripe_billing, "_stripe", return_value=mock_stripe),
        patch.object(stripe_billing, "managed_payments_enabled", return_value=True),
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
    assert kwargs["payment_method_types"] == ["card"]
    # Managed Payments rejects payment_method_types — card-only wins.
    assert "managed_payments" not in kwargs
    assert kwargs["ui_mode"] == "embedded"
    assert "payment_method_collection" not in kwargs
    assert "automatic_tax" not in kwargs
    assert "customer_update" not in kwargs
    product_data = kwargs["line_items"][0]["price_data"]["product_data"]
    assert "tax_code" not in product_data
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
    assert kwargs["payment_method_types"] == ["card"]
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
    """Deposit + card-only cannot use Managed Payments."""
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
    assert kwargs["payment_method_types"] == ["card"]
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


def test_create_customer_card_setup_session_is_card_only():
    fake_session = SimpleNamespace(id="cs_setup", url="https://checkout.stripe.com/setup")
    mock_stripe = MagicMock()
    mock_stripe.checkout.Session.create.return_value = fake_session

    with patch.object(stripe_billing, "_stripe", return_value=mock_stripe):
        url = stripe_billing.create_customer_card_setup_session(
            customer_id="cus_123",
            return_url="https://fitfo.app/ok",
            metadata={"repair_card": "true"},
        )

    assert url.startswith("https://checkout.stripe.com/")
    kwargs = mock_stripe.checkout.Session.create.call_args.kwargs
    assert kwargs["mode"] == "setup"
    assert kwargs["payment_method_types"] == ["card"]
    assert "managed_payments" not in kwargs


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
    assert kwargs["payment_method_types"] == ["card"]
    product_data = kwargs["line_items"][0]["price_data"]["product_data"]
    assert "tax_code" not in product_data


def test_one_time_checkout_always_saves_card():
    """Bundles / one-time charges must still attach a reusable card on file."""
    fake_session = SimpleNamespace(id="cs_bundle", client_secret="sec_b", url=None)
    mock_stripe = MagicMock()
    mock_stripe.checkout.Session.create.return_value = fake_session

    with (
        patch.object(stripe_billing, "_stripe", return_value=mock_stripe),
        patch.object(stripe_billing, "managed_payments_enabled", return_value=True),
    ):
        stripe_billing.create_checkout_session(
            offer=_offer(offer_type="one_time", amount_cents=49900),
            customer_email="buyer@example.com",
            success_url="https://fitfo.app/ok",
            cancel_url="https://fitfo.app/cancel",
            metadata={"offer_id": "off_bundle"},
            embedded=True,
        )

    kwargs = mock_stripe.checkout.Session.create.call_args.kwargs
    assert kwargs["mode"] == "payment"
    assert kwargs["payment_method_types"] == ["card"]
    assert kwargs["payment_intent_data"] == {"setup_future_usage": "off_session"}
    assert kwargs["customer_creation"] == "always"


def test_subscription_checkout_does_not_set_payment_intent_setup():
    """Subscription mode saves the PM via the Subscription — not PI setup."""
    fake_session = SimpleNamespace(id="cs_sub", client_secret="sec_s", url=None)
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
            metadata={"offer_id": "off_sub"},
            embedded=True,
        )

    kwargs = mock_stripe.checkout.Session.create.call_args.kwargs
    assert kwargs["mode"] == "subscription"
    assert "payment_intent_data" not in kwargs
    assert "customer_creation" not in kwargs


def test_create_checkout_session_free_trial_requires_card():
    """$0 intro links use trial_period_days and always collect a card.

    A $0 intro row carries no coupon (coaching_promo returns
    ``stripe_coupon_id: None`` for it), so nothing to discount reaches Stripe.
    """
    fake_session = SimpleNamespace(id="cs_trial", client_secret="sec_t", url=None)
    mock_stripe = MagicMock()
    mock_stripe.checkout.Session.create.return_value = fake_session

    with (
        patch.object(stripe_billing, "_stripe", return_value=mock_stripe),
        patch.object(stripe_billing, "managed_payments_enabled", return_value=True),
    ):
        stripe_billing.create_checkout_session(
            offer=_offer(amount_cents=10000),
            customer_email="buyer@example.com",
            success_url="https://fitfo.app/ok",
            cancel_url="https://fitfo.app/cancel",
            metadata={"offer_id": "off_trial", "intro_price_cents": "0"},
            embedded=True,
            trial_period_days=7,
        )

    kwargs = mock_stripe.checkout.Session.create.call_args.kwargs
    assert kwargs["mode"] == "subscription"
    assert kwargs["subscription_data"]["trial_period_days"] == 7
    assert kwargs["payment_method_collection"] == "always"
    assert kwargs["payment_method_types"] == ["card"]
    assert "discounts" not in kwargs
    assert kwargs["line_items"][0]["price_data"]["unit_amount"] == 10000


def test_create_checkout_session_applies_coupon_alongside_a_trial():
    """"N days free, then X% off the first month" must send BOTH to Stripe.

    Whether a coupon belongs on a trialing subscription is the caller's call
    (coaching_billing only forwards one for the trial+percent combo, and the
    JN 2:1 funnel always runs a trial), so create_checkout_session no longer
    strips it. The coupon lands on the first real invoice after the trial.
    """
    fake_session = SimpleNamespace(id="cs_combo", client_secret="sec_c", url=None)
    mock_stripe = MagicMock()
    mock_stripe.checkout.Session.create.return_value = fake_session

    with (
        patch.object(stripe_billing, "_stripe", return_value=mock_stripe),
        patch.object(stripe_billing, "managed_payments_enabled", return_value=True),
    ):
        stripe_billing.create_checkout_session(
            offer=_offer(amount_cents=12499),
            customer_email="buyer@example.com",
            success_url="https://fitfo.app/ok",
            cancel_url="https://fitfo.app/cancel",
            metadata={"offer_id": "off_combo"},
            embedded=True,
            trial_period_days=3,
            discount_coupon_id="fitfo_coach_pct25_once",
        )

    kwargs = mock_stripe.checkout.Session.create.call_args.kwargs
    assert kwargs["subscription_data"]["trial_period_days"] == 3
    assert kwargs["discounts"] == [{"coupon": "fitfo_coach_pct25_once"}]
    # The subscription price itself stays at full price: only the first
    # invoice is discounted, so month two onward bills normally.
    assert kwargs["line_items"][0]["price_data"]["unit_amount"] == 12499


def test_create_checkout_session_skips_coupon_on_an_explicit_trial_end():
    """trial_end is migration/backdating, where an extra discount would be wrong."""
    fake_session = SimpleNamespace(id="cs_end", client_secret="sec_e", url=None)
    mock_stripe = MagicMock()
    mock_stripe.checkout.Session.create.return_value = fake_session

    with (
        patch.object(stripe_billing, "_stripe", return_value=mock_stripe),
        patch.object(stripe_billing, "managed_payments_enabled", return_value=True),
    ):
        stripe_billing.create_checkout_session(
            offer=_offer(amount_cents=10000),
            customer_email="buyer@example.com",
            success_url="https://fitfo.app/ok",
            cancel_url="https://fitfo.app/cancel",
            metadata={"offer_id": "off_end"},
            embedded=True,
            trial_end=2_000_000_000,
            discount_coupon_id="should_not_apply",
        )

    kwargs = mock_stripe.checkout.Session.create.call_args.kwargs
    assert "discounts" not in kwargs
