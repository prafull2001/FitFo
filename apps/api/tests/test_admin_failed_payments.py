import unittest
import unittest.mock
from types import SimpleNamespace

from app.services import admin_business


class StripePastDueRowsTests(unittest.TestCase):
    def test_reads_email_from_stripe_objects_not_plain_dicts(self):
        """Stripe SDK returns StripeObject/SimpleNamespace — not dicts."""
        sub = SimpleNamespace(
            id="sub_past_due_1",
            customer=SimpleNamespace(id="cus_1", email="pastdue@example.com"),
            latest_invoice=SimpleNamespace(
                created=1_700_000_000,
                amount_due=10_000,
                currency="usd",
                status="open",
                hosted_invoice_url="https://invoice.stripe.com/i/test",
                customer_email=None,
            ),
            items=SimpleNamespace(
                data=[SimpleNamespace(current_period_end=1_800_000_000)]
            ),
            current_period_end=None,
        )

        class FakeList:
            def __init__(self, *, status: str):
                self._status = status

            def auto_paging_iter(self):
                if self._status == "past_due":
                    yield sub
                return iter(())

        fake_stripe = SimpleNamespace(
            Subscription=SimpleNamespace(
                list=lambda status, limit, expand: FakeList(status=status)
            )
        )

        with unittest.mock.patch(
            "app.services.stripe_billing.stripe_client", return_value=fake_stripe
        ):
            rows, err = admin_business._stripe_past_due_rows()

        self.assertIsNone(err)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["email"], "pastdue@example.com")
        self.assertEqual(rows[0]["stripe_subscription_id"], "sub_past_due_1")
        self.assertEqual(rows[0]["amount_label"], "$100.00")
        self.assertEqual(rows[0]["invoice_url"], "https://invoice.stripe.com/i/test")


if __name__ == "__main__":
    unittest.main()
