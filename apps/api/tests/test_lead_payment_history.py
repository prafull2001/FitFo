from __future__ import annotations

from unittest.mock import MagicMock, patch

from app.services import stripe_billing


def test_list_customer_payment_history_merges_invoice_and_charge():
    inv = MagicMock()
    inv.to_dict.return_value = {
        "id": "in_1",
        "status": "paid",
        "amount_paid": 10000,
        "amount_due": 10000,
        "currency": "usd",
        "created": 1_700_000_000,
        "description": "Coaching",
        "hosted_invoice_url": "https://invoice.stripe.test/in_1",
        "charge": "ch_inv",
        "subscription": "sub_1",
        "payment_intent": "pi_1",
        "lines": {"data": []},
    }

    ch_extra = MagicMock()
    ch_extra.to_dict.return_value = {
        "id": "ch_deposit",
        "status": "succeeded",
        "amount": 100,
        "currency": "usd",
        "created": 1_699_000_000,
        "description": "Deposit",
        "receipt_url": "https://pay.stripe.test/ch_deposit",
        "invoice": None,
        "payment_intent": "pi_dep",
    }

    ch_dup = MagicMock()
    ch_dup.to_dict.return_value = {
        "id": "ch_inv",
        "status": "succeeded",
        "amount": 10000,
        "currency": "usd",
        "created": 1_700_000_000,
        "description": "dup",
        "receipt_url": None,
        "invoice": "in_1",
        "payment_intent": "pi_1",
    }

    inv_list = MagicMock()
    inv_list.auto_paging_iter.return_value = [inv]
    ch_list = MagicMock()
    ch_list.auto_paging_iter.return_value = [ch_extra, ch_dup]

    stripe = MagicMock()
    stripe.Invoice.list.return_value = inv_list
    stripe.Charge.list.return_value = ch_list

    with patch.object(stripe_billing, "_stripe", return_value=stripe):
        items = stripe_billing.list_customer_payment_history("cus_test", limit=50)

    assert len(items) == 2
    assert items[0]["id"] == "in_1"
    assert items[0]["kind"] == "invoice"
    assert items[0]["amount_cents"] == 10000
    assert items[1]["id"] == "ch_deposit"
    assert items[1]["kind"] == "charge"
    assert items[1]["amount_cents"] == 100


def test_resolve_lead_stripe_customer_from_2on1_row():
    class _Result:
        def __init__(self, data):
            self.data = data

    class _Query:
        def __init__(self, rows):
            self._rows = rows

        def select(self, *_a, **_k):
            return self

        def eq(self, *_a, **_k):
            return self

        def in_(self, *_a, **_k):
            return self

        def limit(self, *_a, **_k):
            return self

        def execute(self):
            return _Result(self._rows)

    class _Supa:
        def table(self, name):
            if name == "coaching_2on1_presale_leads":
                return _Query(
                    [
                        {
                            "id": "lead-1",
                            "email": "a@test.com",
                            "phone": "+15551234567",
                            "stripe_customer_id": "cus_abc",
                            "launch_subscription_id": "sub_1",
                        }
                    ]
                )
            return _Query([])

    with patch(
        "app.services.coaching_public.get_coaching_supabase", return_value=_Supa()
    ), patch(
        "app.services.coaching_cohort._full_coach",
        return_value={"id": "coach-1", "handle": "jacob"},
    ), patch(
        "app.services.coaching_cohort._is_jacob_nuno_coach", return_value=True
    ):
        from app.services.coaching_public import _resolve_lead_stripe_customer_id

        customer_id, kind, err = _resolve_lead_stripe_customer_id("coach-1", "lead-1")

    assert err is None
    assert kind == "2on1_presale"
    assert customer_id == "cus_abc"
