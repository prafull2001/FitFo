"""Charge-now Jacob & Nuno checkout must stamp card_saved_at for Growth BILLING."""

from __future__ import annotations

import unittest
from unittest.mock import MagicMock, patch


class Fulfill2on1LaunchPaidCardStampTests(unittest.TestCase):
    def test_stamps_card_saved_at_and_subscription(self) -> None:
        from app.services import coaching_public as cp

        upserts: list[dict] = []

        class _Table:
            def upsert(self, payload, on_conflict=None):
                upserts.append(payload)
                return self

            def execute(self):
                return MagicMock(data=[{}])

        fake_supa = MagicMock()
        fake_supa.table.return_value = _Table()

        session = {
            "id": "cs_test_123",
            "metadata": {
                "2on1_launch": "true",
                "phone": "+15551234567",
                "name": "Test Buyer",
                "source": "jacob-and-nuno",
                "buyer_email": "buyer@example.com",
            },
            "customer": "cus_test",
            "subscription": "sub_test",
            "customer_details": {"email": "buyer@example.com"},
        }

        with (
            patch.object(cp, "get_coaching_supabase", return_value=fake_supa),
            patch.object(
                cp.stripe_billing,
                "normalize_stripe_customer_id",
                return_value="cus_test",
            ),
            patch.object(
                cp.stripe_billing,
                "normalize_stripe_subscription_id",
                return_value="sub_test",
            ),
            patch(
                "app.services.coaching_2on1_launch.record_launch_paid"
            ) as record_paid,
        ):
            cp.fulfill_2on1_launch_paid(session)

        self.assertEqual(len(upserts), 1)
        payload = upserts[0]
        self.assertEqual(payload["phone"], "+15551234567")
        self.assertTrue(payload.get("card_saved_at"))
        self.assertEqual(payload.get("stripe_customer_id"), "cus_test")
        self.assertEqual(payload.get("launch_subscription_id"), "sub_test")
        self.assertEqual(payload.get("stripe_checkout_session_id"), "cs_test_123")
        record_paid.assert_called_once()


class RecordLaunchPaidCardStampTests(unittest.TestCase):
    def test_first_paid_also_sets_card_saved_at(self) -> None:
        from app.services import coaching_2on1_launch as launch

        updates: list[dict] = []

        class _Query:
            def update(self, patch):
                updates.append(patch)
                return self

            def eq(self, *_a, **_k):
                return self

            def execute(self):
                return MagicMock(data=[{}])

        fake_supa = MagicMock()
        fake_supa.table.return_value = _Query()

        with (
            patch.object(
                launch,
                "query_presale_leads_by_phone",
                return_value=[
                    {
                        "id": "lead-1",
                        "name": "Buyer",
                        "phone": "+15551234567",
                        "email": None,
                        "launch_paid_at": None,
                        "card_saved_at": None,
                        "community_access_code": None,
                    }
                ],
            ),
            patch.object(launch, "get_coaching_supabase", return_value=fake_supa),
            patch.object(launch, "issue_access_code", return_value="JN-TEST"),
            patch.object(launch, "_send_launch_welcome_email"),
            patch.object(launch, "sync_launch_billing_for_profile"),
        ):
            launch.record_launch_paid(
                phone="+15551234567",
                subscription_id="sub_abc",
                email="buyer@example.com",
            )

        self.assertEqual(len(updates), 1)
        update_payload = updates[0]
        self.assertEqual(update_payload["pipeline_status"], "paid")
        self.assertTrue(update_payload.get("launch_paid_at"))
        self.assertTrue(update_payload.get("card_saved_at"))
        self.assertEqual(update_payload.get("launch_subscription_id"), "sub_abc")


if __name__ == "__main__":
    unittest.main()
