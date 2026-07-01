from __future__ import annotations

import json

from app.services import stripe_billing


def test_normalize_stripe_customer_id_plain():
    assert stripe_billing.normalize_stripe_customer_id("cus_abc123") == "cus_abc123"


def test_normalize_stripe_customer_id_expanded_dict():
    assert (
        stripe_billing.normalize_stripe_customer_id(
            {"id": "cus_Und57fHavBDSvW", "object": "customer", "email": "a@test.com"}
        )
        == "cus_Und57fHavBDSvW"
    )


def test_normalize_stripe_customer_id_json_string():
    blob = json.dumps(
        {
            "id": "cus_Und57fHavBDSvW",
            "object": "customer",
            "email": "seahawksforlife57@gmail.com",
        }
    )
    assert stripe_billing.normalize_stripe_customer_id(blob) == "cus_Und57fHavBDSvW"


def test_normalize_stripe_customer_id_invalid():
    assert stripe_billing.normalize_stripe_customer_id("not-a-customer") is None
    assert stripe_billing.normalize_stripe_customer_id(None) is None
