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
            ),
            discount=None,
        )
        self.assertEqual(metrics._subscription_mrr_cents(sub), 10_000)

    def test_subscription_mrr_applies_percent_discount(self):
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
            ),
            discount=SimpleNamespace(coupon=SimpleNamespace(percent_off=10, amount_off=None)),
        )
        self.assertEqual(metrics._subscription_mrr_cents(sub), 9_000)

    def test_unconfigured_returns_unavailable(self):
        with unittest.mock.patch("app.services.admin_stripe_metrics.stripe_billing.is_configured", return_value=False):
            out = metrics.get_stripe_business_metrics()
        self.assertFalse(out["available"])
        self.assertFalse(out["configured"])

    def test_latest_metric_values_picks_newest_bucket(self):
        rows = [
            {
                "timestamp": "2026-07-01T00:00:00Z",
                "results": [{"name": "revenue.mrr", "value": 1000}],
            },
            {
                "timestamp": "2026-07-03T00:00:00Z",
                "results": [
                    {"name": "revenue.mrr", "value": 610_300},
                    {"name": "revenue.arr", "value": 7_323_600},
                ],
            },
        ]
        values = metrics._latest_metric_values(rows, ("revenue.mrr", "revenue.arr"))
        self.assertEqual(values["revenue.mrr"], 610_300)
        self.assertEqual(values["revenue.arr"], 7_323_600)

    def test_active_subscriptions_and_mrr_from_analytics(self):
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
            ),
            discount=None,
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

            class Customer:
                @staticmethod
                def list(**kwargs):
                    return FakeList()

            class Payout:
                @staticmethod
                def list(**kwargs):
                    return FakeList()

            class Balance:
                @staticmethod
                def retrieve():
                    return SimpleNamespace(
                        available=[SimpleNamespace(currency="usd", amount=139_322)],
                        pending=[SimpleNamespace(currency="usd", amount=244_063)],
                    )

        analytics_payload = {
            "data": [
                {
                    "timestamp": "2026-07-04T00:00:00Z",
                    "results": [
                        {"name": "revenue.mrr", "value": 610_300},
                        {"name": "revenue.arr", "value": 7_323_600},
                    ],
                }
            ]
        }

        class FakeResponse:
            status_code = 200

            @staticmethod
            def json():
                return analytics_payload

        class FakeHttpClient:
            def __enter__(self):
                return self

            def __exit__(self, exc_type, exc, tb):
                return False

            def post(self, *args, **kwargs):
                return FakeResponse()

        with unittest.mock.patch(
            "app.services.admin_stripe_metrics.stripe_billing.is_configured",
            return_value=True,
        ), unittest.mock.patch(
            "app.services.admin_stripe_metrics.stripe_billing.secret_key",
            return_value="sk_test_x",
        ), unittest.mock.patch(
            "app.services.admin_stripe_metrics.stripe_billing.stripe_client",
            return_value=FakeStripe(),
        ), unittest.mock.patch(
            "app.services.admin_stripe_metrics.httpx.Client",
            return_value=FakeHttpClient(),
        ):
            out = metrics.get_stripe_business_metrics()

        self.assertTrue(out["available"])
        self.assertEqual(out["source"], "stripe_analytics")
        self.assertEqual(out["active_subscriptions"], 2)
        self.assertEqual(out["mrr_cents"], 610_300)
        self.assertEqual(out["arr_cents"], 7_323_600)
        self.assertEqual(out["balance_available_cents"], 139_322)

    def test_fallback_when_analytics_unavailable(self):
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
            ),
            discount=None,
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

            class Customer:
                @staticmethod
                def list(**kwargs):
                    return FakeList()

            class Payout:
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

        class FakeResponse:
            status_code = 403
            text = "forbidden"

        class FakeHttpClient:
            def __enter__(self):
                return self

            def __exit__(self, exc_type, exc, tb):
                return False

            def post(self, *args, **kwargs):
                return FakeResponse()

        with unittest.mock.patch(
            "app.services.admin_stripe_metrics.stripe_billing.is_configured",
            return_value=True,
        ), unittest.mock.patch(
            "app.services.admin_stripe_metrics.stripe_billing.secret_key",
            return_value="sk_test_x",
        ), unittest.mock.patch(
            "app.services.admin_stripe_metrics.stripe_billing.stripe_client",
            return_value=FakeStripe(),
        ), unittest.mock.patch(
            "app.services.admin_stripe_metrics.httpx.Client",
            return_value=FakeHttpClient(),
        ):
            out = metrics.get_stripe_business_metrics()

        self.assertTrue(out["available"])
        self.assertEqual(out["source"], "subscription_fallback")
        self.assertEqual(out["mrr_cents"], 20_000)
        self.assertEqual(out["arr_cents"], 240_000)
