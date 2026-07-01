from __future__ import annotations

import os
from unittest.mock import MagicMock, patch

from app.services import stripe_billing


def test_resolve_customer_payment_method_from_subscription():
    with patch.dict(
        os.environ,
        {"COACHING_STRIPE_SECRET_KEY": "sk_test_x"},
        clear=False,
    ), patch(
        "app.services.stripe_billing._stripe",
    ) as stripe_fn:
        fake_stripe = MagicMock()
        fake_stripe.Customer.retrieve.return_value = {
            "invoice_settings": {"default_payment_method": None},
        }
        fake_stripe.PaymentMethod.list.return_value = MagicMock(data=[])
        stripe_fn.return_value = fake_stripe

        pm = stripe_billing.resolve_customer_payment_method(
            "cus_1",
            subscription={"default_payment_method": "pm_from_sub"},
        )

    assert pm == "pm_from_sub"


def test_resolve_customer_payment_method_from_customer_default():
    with patch.dict(
        os.environ,
        {"COACHING_STRIPE_SECRET_KEY": "sk_test_x"},
        clear=False,
    ), patch(
        "app.services.stripe_billing._stripe",
    ) as stripe_fn:
        fake_stripe = MagicMock()
        fake_stripe.Customer.retrieve.return_value = {
            "invoice_settings": {"default_payment_method": "pm_default"},
        }
        stripe_fn.return_value = fake_stripe

        pm = stripe_billing.resolve_customer_payment_method("cus_1")

    assert pm == "pm_default"
    fake_stripe.PaymentMethod.list.assert_not_called()
