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
            patch(
                "app.services.coaching_public.get_coaching_supabase",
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
            patch(
                "app.services.coaching_webhook_handlers.stripe_billing.ensure_customer_default_payment_method",
                return_value="pm_test",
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

    def test_reservation_with_deposit_ledgers_one_time_and_stays_reserved(self):
        from app.services import coaching_webhook_handlers as wh

        session = _reserve_session()
        session["mode"] = "payment"
        session["payment_status"] = "paid"
        session["amount_total"] = 100
        session["payment_intent"] = "pi_deposit"
        session["metadata"]["deposit_cents"] = "100"

        wh._grant_from_session(session)

        ent = self._ent()
        self.assertIsNotNone(ent)
        self.assertEqual(ent["status"], "reserved")
        self.assertFalse(ent["access_active"])
        self.assertIsNone(ent["granted_at"])
        self.record_txn.assert_called_once()
        self.assertEqual(self.record_txn.call_args.kwargs["kind"], "one_time")
        self.assertEqual(self.record_txn.call_args.kwargs["gross_cents"], 100)
        self.emails.send_reservation_confirmation.assert_called_once()
        self.assertEqual(
            self.emails.send_reservation_confirmation.call_args.kwargs["deposit_cents"],
            100,
        )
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

    def test_deposit_sized_invoice_does_not_activate(self):
        from app.services import coaching_webhook_handlers as wh

        wh._grant_from_session(_reserve_session())
        deposit_invoice = {
            "id": "in_deposit",
            "subscription": "sub_1",
            "amount_paid": 100,
            "currency": "usd",
            "billing_reason": "subscription_create",
        }

        activated = wh._fulfill_subscription_payment(deposit_invoice)

        self.assertFalse(activated)
        ent = self._ent()
        self.assertEqual(ent["status"], "reserved")
        self.assertIsNone(ent["granted_at"])
        self.record_txn.assert_not_called()

    def test_subscription_active_without_granted_at_stays_reserved(self):
        from app.services import coaching_webhook_handlers as wh

        wh._grant_from_session(_reserve_session())
        wh._update_by_subscription(
            {"id": "sub_1", "cancel_at_period_end": False},
            status="active",
            access_active=True,
        )

        ent = self._ent()
        self.assertEqual(ent["status"], "reserved")
        self.assertFalse(ent["access_active"])
        self.assertIsNone(ent.get("revoked_at"))
        self.assertIsNone(ent["granted_at"])

    def test_reservation_stamps_solo_presale_lead_card_saved(self):
        from app.services import coaching_webhook_handlers as wh

        session = _reserve_session()
        session["metadata"]["phone"] = "+15551212"
        session["metadata"]["name"] = "Buyer"
        session["metadata"]["source"] = "storefront_reserve"
        wh._grant_from_session(session)

        leads = self.db.tables.get("coaching_presale_leads") or []
        self.assertEqual(len(leads), 1)
        lead = leads[0]
        self.assertEqual(lead.get("phone"), "+15551212")
        self.assertEqual(lead.get("email"), "buyer@example.com")
        self.assertIsNotNone(lead.get("card_saved_at"))
        self.assertEqual(lead.get("stripe_customer_id"), "cus_1")
        self.assertEqual(lead.get("source"), "storefront_reserve")

    def test_charge_now_stamps_growth_lead(self):
        """Immediate storefront pay must land on Growth (not only entitlement)."""
        from app.services import coaching_webhook_handlers as wh

        session = {
            "id": "cs_paid_1",
            "mode": "subscription",
            "payment_status": "paid",
            "amount_total": 10000,
            "currency": "usd",
            "customer": "cus_paid",
            "subscription": "sub_paid",
            "customer_details": {"email": "paid@example.com"},
            "metadata": {
                "coach_id": "coach-1",
                "phone": "+15559876",
                "name": "Paid Buyer",
                "source": "storefront",
            },
        }
        with patch(
            "app.services.coaching_webhook_handlers.ensure_purchase_access_email"
        ), patch(
            "app.services.coaching_presale_access.issue_access_code_for_phone",
            return_value={"access_code": "DE6N-HH2B"},
        ):
            wh._grant_from_session(session)

        ent = self._ent()
        self.assertIsNotNone(ent)
        self.assertEqual(ent["status"], "active")
        self.assertTrue(ent["access_active"])
        self.assertIsNotNone(ent.get("granted_at"))

        leads = self.db.tables.get("coaching_presale_leads") or []
        self.assertEqual(len(leads), 1)
        lead = leads[0]
        self.assertEqual(lead.get("phone"), "+15559876")
        self.assertEqual(lead.get("email"), "paid@example.com")
        self.assertEqual(lead.get("name"), "Paid Buyer")
        self.assertIsNotNone(lead.get("card_saved_at"))
        self.assertEqual(lead.get("stripe_customer_id"), "cus_paid")
        self.assertEqual(lead.get("source"), "storefront")

    def test_charge_now_updates_webinar_rsvp_lead(self):
        """Same phone as a webinar RSVP → flip source so Growth shows Paid."""
        from app.services import coaching_webhook_handlers as wh

        self.db.tables["coaching_presale_leads"] = [
            {
                "id": "rsvp-1",
                "coach_id": "coach-1",
                "phone": "+15559876",
                "name": "RSVP Name",
                "email": None,
                "source": "webinar",
                "card_saved_at": None,
            }
        ]
        session = {
            "id": "cs_paid_rsvp",
            "mode": "subscription",
            "payment_status": "paid",
            "amount_total": 10000,
            "currency": "usd",
            "customer": "cus_paid",
            "subscription": "sub_paid",
            "customer_details": {"email": "paid@example.com"},
            "metadata": {
                "coach_id": "coach-1",
                "phone": "+15559876",
                "name": "Paid Buyer",
                "source": "webinar",
            },
        }
        with patch(
            "app.services.coaching_webhook_handlers.ensure_purchase_access_email"
        ), patch(
            "app.services.coaching_presale_access.issue_access_code_for_phone",
            return_value={"access_code": "DE6N-HH2B"},
        ):
            wh._grant_from_session(session)

        leads = self.db.tables.get("coaching_presale_leads") or []
        self.assertEqual(len(leads), 1)
        lead = leads[0]
        self.assertEqual(lead.get("source"), "storefront")
        self.assertIsNotNone(lead.get("card_saved_at"))
        self.assertEqual(lead.get("email"), "paid@example.com")


if __name__ == "__main__":
    unittest.main()
