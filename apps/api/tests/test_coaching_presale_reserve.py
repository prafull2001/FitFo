"""Presale "reserve now, charged at launch" webhook flow.

Covers the two money-critical halves: a reservation grants no access and takes no
money up front, and the launch-day charge (a paid invoice) activates it exactly
once — never on the $0 trial invoice, never twice.
"""

from __future__ import annotations

import unittest
from unittest.mock import MagicMock, patch

from tests.coaching_fakes import FakeSupabase


def _db():
    return FakeSupabase(
        {
            "coaching_entitlements": [],
            "coaching_coaches": [{"id": "coach-1", "name": "Rohan", "handle": "rohan"}],
        }
    )


def _reserve_session():
    return {
        "id": "cs_reserve_1",
        "mode": "setup",
        "payment_status": "no_payment_required",
        "amount_total": 0,
        "currency": "usd",
        "customer": "cus_1",
        "customer_details": {"email": "buyer@example.com"},
        "metadata": {
            "coach_id": "coach-1",
            "reserve": "true",
            "launch_at": "2026-07-01T00:00:00+00:00",
            "trial_end": "1782864000",
            "reserve_amount_cents": "9900",
            "reserve_currency": "usd",
            "reserve_interval": "month",
            "reserve_product_name": "Coaching",
        },
    }


class PresaleReserveWebhookTests(unittest.TestCase):
    def setUp(self):
        self.db = _db()
        self.emails = MagicMock()
        self.record_txn = MagicMock()
        self._patches = [
            patch(
                "app.services.coaching_webhook_handlers.get_coaching_supabase",
                return_value=self.db,
            ),
            patch("app.services.coaching_webhook_handlers.coaching_emails", self.emails),
            patch("app.services.coaching_webhook_handlers._auto_link_purchase"),
            patch(
                "app.services.coaching_webhook_handlers._record_transaction",
                self.record_txn,
            ),
            patch(
                "app.services.coaching_webhook_handlers.stripe_billing.create_presale_reserve_subscription",
                return_value="sub_1",
            ),
        ]
        for p in self._patches:
            p.start()
        self.addCleanup(lambda: [p.stop() for p in self._patches])

    def _ent(self):
        rows = self.db.tables["coaching_entitlements"]
        return rows[0] if rows else None

    def test_reservation_grants_no_access_and_takes_no_money(self):
        from app.services import coaching_webhook_handlers as wh

        wh._grant_from_session(_reserve_session())

        ent = self._ent()
        self.assertIsNotNone(ent)
        self.assertEqual(ent["status"], "reserved")
        self.assertFalse(ent["access_active"])
        self.assertIsNone(ent["granted_at"])  # the "not yet charged" marker
        self.assertEqual(ent["stripe_subscription_id"], "sub_1")
        self.assertTrue(ent.get("claim_code"))  # code minted, withheld until charge
        # No money moved, no receipt — only the reservation email.
        self.record_txn.assert_not_called()
        self.emails.send_reservation_confirmation.assert_called_once()
        self.emails.send_payment_confirmation.assert_not_called()

    def test_launch_charge_activates_reservation_once(self):
        from app.services import coaching_webhook_handlers as wh

        wh._grant_from_session(_reserve_session())
        invoice = {
            "id": "in_1",
            "subscription": "sub_1",
            "amount_paid": 9900,
            "currency": "usd",
            "billing_reason": "subscription_cycle",
            "payment_intent": "pi_1",
        }

        activated = wh._fulfill_subscription_payment(invoice)

        self.assertTrue(activated)
        ent = self._ent()
        self.assertEqual(ent["status"], "active")
        self.assertTrue(ent["access_active"])
        self.assertIsNotNone(ent["granted_at"])
        self.record_txn.assert_called_once()
        self.assertEqual(
            self.record_txn.call_args.kwargs["kind"], "subscription_initial"
        )
        self.emails.send_payment_confirmation.assert_called_once()

        # A second paid invoice (renewal) must not re-activate or double-charge.
        again = wh._fulfill_subscription_payment(invoice)
        self.assertFalse(again)
        self.record_txn.assert_called_once()

    def test_zero_dollar_trial_invoice_does_not_activate(self):
        from app.services import coaching_webhook_handlers as wh

        wh._grant_from_session(_reserve_session())
        zero_invoice = {
            "id": "in_0",
            "subscription": "sub_1",
            "amount_paid": 0,
            "currency": "usd",
            "billing_reason": "subscription_create",
        }

        activated = wh._fulfill_subscription_payment(zero_invoice)

        self.assertFalse(activated)
        ent = self._ent()
        self.assertEqual(ent["status"], "reserved")
        self.assertFalse(ent["access_active"])
        self.assertIsNone(ent["granted_at"])
        self.record_txn.assert_not_called()


if __name__ == "__main__":
    unittest.main()
