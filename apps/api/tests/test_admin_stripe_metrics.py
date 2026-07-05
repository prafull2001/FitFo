import unittest
import unittest.mock
from types import SimpleNamespace

from app.services import admin_stripe_metrics as metrics


class StripeMetricsTests(unittest.TestCase):
    def test_subscription_mrr_monthly(self):
        sub = SimpleNamespace(
            items=SimpleNamespace(
                data=[
                    SimpleNamespace(
                        quantity=1,
                        price=SimpleNamespace(
                            unit_amount=10_000,
                            recurring=SimpleNamespace(interval="month", interval_count=1),
                        ),
                    )
                ]
            )
        )
        self.assertEqual(metrics._subscription_mrr_cents(sub), 10_000)

    def test_unconfigured_returns_unavailable(self):
        with unittest.mock.patch("app.services.admin_stripe_metrics.stripe_billing.is_configured", return_value=False):
            out = metrics.get_stripe_business_metrics()
        self.assertFalse(out["available"])
        self.assertFalse(out["configured"])

    def test_active_subscriptions_and_mrr(self):
        sub = SimpleNamespace(
            items=SimpleNamespace(
                data=[
                    SimpleNamespace(
                        quantity=1,
                        price=SimpleNamespace(
                            unit_amount=10_000,
                            recurring=SimpleNamespace(interval="month", interval_count=1),
                        ),
                    )
                ]
            )
        )

        class FakeList:
            def auto_paging_iter(self):
                yield sub

        class FakeStripe:
            class Subscription:
                @staticmethod
                def list(**kwargs):
                    return FakeList()

            class BalanceTransaction:
                @staticmethod
                def list(**kwargs):
                    return FakeList()

            class Balance:
                @staticmethod
                def retrieve():
                    return SimpleNamespace(
                        available=[SimpleNamespace(currency="usd", amount=50_000)],
                        pending=[SimpleNamespace(currency="usd", amount=10_000)],
                    )

        with unittest.mock.patch(
            "app.services.admin_stripe_metrics.stripe_billing.is_configured",
            return_value=True,
        ), unittest.mock.patch(
            "app.services.admin_stripe_metrics.stripe_billing.secret_key",
            return_value="sk_test_x",
        ), unittest.mock.patch(
            "app.services.admin_stripe_metrics.stripe_billing.stripe_client",
            return_value=FakeStripe(),
        ):
            out = metrics.get_stripe_business_metrics()

        self.assertTrue(out["available"])
        self.assertEqual(out["active_subscriptions"], 1)
        self.assertEqual(out["mrr_cents"], 10_000)
        self.assertEqual(out["balance_available_cents"], 50_000)
