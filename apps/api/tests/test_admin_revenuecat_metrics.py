"""RevenueCat Charts metrics for admin business dashboard."""

import unittest
from unittest.mock import patch

from app.services import admin_revenuecat_metrics as metrics


class RevenueCatMetricsTests(unittest.TestCase):
    def test_not_configured_without_env(self) -> None:
        with (
            patch.dict("os.environ", {}, clear=True),
            patch(
                "app.services.admin_revenuecat_metrics._fetch_db_mirror_metrics",
                return_value=None,
            ),
        ):
            out = metrics.get_revenuecat_business_metrics()
        self.assertFalse(out["configured"])
        self.assertFalse(out["available"])

    def test_parses_overview_and_revenue(self) -> None:
        overview = {
            "object": "overview_metrics",
            "currency": "USD",
            "metrics": [
                {"id": "mrr", "value": 610_300},
                {"id": "active_subscriptions", "value": 42},
                {"id": "active_trials", "value": 7},
            ],
        }
        revenue = {"object": "revenue_metric", "value": 1234.56, "currency": "USD"}

        class FakeResponse:
            def __init__(self, payload):
                self._payload = payload

            def raise_for_status(self) -> None:
                return None

            def json(self):
                return self._payload

        class FakeClient:
            def __init__(self, *args, **kwargs):
                pass

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def get(self, url, **kwargs):
                if url.endswith("/metrics/overview"):
                    return FakeResponse(overview)
                if url.endswith("/metrics/revenue"):
                    return FakeResponse(revenue)
                raise AssertionError(f"unexpected url {url}")

        with (
            patch.dict(
                "os.environ",
                {
                    "REVENUECAT_V2_SECRET_API_KEY": "sk_test_v2",
                    "REVENUECAT_PROJECT_ID": "proj_test123",
                },
                clear=True,
            ),
            patch("app.services.admin_revenuecat_metrics.httpx.Client", FakeClient),
        ):
            out = metrics.get_revenuecat_business_metrics()

        self.assertTrue(out["available"])
        self.assertEqual(out["mrr_cents"], 42 * metrics.FITFO_SUBSCRIPTION_MRR_CENTS)
        self.assertEqual(out["arr_cents"], 42 * metrics.FITFO_SUBSCRIPTION_MRR_CENTS * 12)
        self.assertEqual(out["active_subscriptions"], 42)
        self.assertEqual(out["active_trials"], 7)
        self.assertEqual(out["revenue_7d_cents"], 123_456)
        self.assertEqual(out["source"], "revenuecat_charts_v2")

    def test_charts_mrr_derived_from_active_subs_at_list_price(self) -> None:
        overview = {
            "object": "overview_metrics",
            "currency": "USD",
            "metrics": [
                {"id": "mrr", "value": 27.32},
                {"id": "active_subscriptions", "value": 489},
                {"id": "active_trials", "value": 283},
            ],
        }

        class FakeResponse:
            def __init__(self, payload):
                self._payload = payload

            def raise_for_status(self) -> None:
                return None

            def json(self):
                return self._payload

        class FakeClient:
            def __init__(self, *args, **kwargs):
                pass

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def get(self, url, **kwargs):
                if url.endswith("/metrics/overview"):
                    return FakeResponse(overview)
                if url.endswith("/metrics/revenue"):
                    return FakeResponse({"object": "revenue_metric", "value": 0})
                raise AssertionError(f"unexpected url {url}")

        with (
            patch.dict(
                "os.environ",
                {
                    "REVENUECAT_V2_SECRET_API_KEY": "sk_test_v2",
                    "REVENUECAT_PROJECT_ID": "proj_test123",
                },
                clear=True,
            ),
            patch("app.services.admin_revenuecat_metrics.httpx.Client", FakeClient),
        ):
            out = metrics.get_revenuecat_business_metrics()

        self.assertEqual(out["active_subscriptions"], 489)
        self.assertEqual(out["mrr_cents"], 489 * metrics.FITFO_SUBSCRIPTION_MRR_CENTS)
        self.assertEqual(out["arr_cents"], 489 * metrics.FITFO_SUBSCRIPTION_MRR_CENTS * 12)

    def test_db_mirror_fallback(self) -> None:
        rows = [
            {
                "subscription_status": "active",
                "product_id": "fitfo_premium_monthly",
                "expires_at": "2099-01-01T00:00:00+00:00",
            },
            {
                "subscription_status": "trialing",
                "product_id": "fitfo_premium_annual",
                "expires_at": "2099-01-01T00:00:00+00:00",
            },
        ]

        class FakeResult:
            data = rows

        class FakeTable:
            def select(self, *_args, **_kwargs):
                return self

            def execute(self):
                return FakeResult()

        class FakeSupa:
            def table(self, _name):
                return FakeTable()

        with (
            patch.dict("os.environ", {}, clear=True),
            patch(
                "app.services.admin_revenuecat_metrics.get_supabase",
                FakeSupa,
                create=True,
            ),
            patch(
                "app.services.supabase_db.get_supabase",
                FakeSupa,
            ),
            patch(
                "app.services.supabase_db._revenuecat_row_is_active_subscriber",
                return_value=True,
            ),
        ):
            out = metrics.get_revenuecat_business_metrics()

        self.assertTrue(out["available"])
        self.assertEqual(out["source"], "revenuecat_db_mirror")
        self.assertEqual(out["active_subscriptions"], 1)
        self.assertEqual(out["active_trials"], 1)
        self.assertEqual(out["mrr_cents"], metrics.FITFO_SUBSCRIPTION_MRR_CENTS)
        self.assertEqual(out["arr_cents"], metrics.FITFO_SUBSCRIPTION_MRR_CENTS * 12)


class RevenueCatActiveUserMetricsTests(unittest.TestCase):
    def test_parses_customers_active_day_week_month(self) -> None:
        day_chart = {
            "object": "chart_data",
            "periods": [
                {"display_name": "2026-07-28", "incomplete": False},
                {"display_name": "2026-07-29", "incomplete": False},
            ],
            "values": [[1200], [1350]],
        }
        week_chart = {
            "object": "chart_data",
            "periods": [
                {"display_name": "Jul 14", "incomplete": False},
                {"display_name": "Jul 21", "incomplete": False},
            ],
            "values": [[4100], [4300]],
        }
        month_chart = {
            "object": "chart_data",
            "periods": [
                {"display_name": "Jun 2026", "incomplete": False},
                {"display_name": "Jul 2026", "incomplete": False},
            ],
            "values": [[9800], [10200]],
        }

        class FakeResponse:
            def __init__(self, payload):
                self._payload = payload

            def raise_for_status(self) -> None:
                return None

            def json(self):
                return self._payload

        class FakeClient:
            def __init__(self, *args, **kwargs):
                pass

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def get(self, url, **kwargs):
                params = kwargs.get("params") or {}
                resolution = params.get("resolution")
                if url.endswith("/charts/customers_active"):
                    if resolution == "day":
                        return FakeResponse(day_chart)
                    if resolution == "week":
                        return FakeResponse(week_chart)
                    if resolution == "month":
                        return FakeResponse(month_chart)
                raise AssertionError(f"unexpected url {url} params={params}")

        with (
            patch.dict(
                "os.environ",
                {
                    "REVENUECAT_V2_SECRET_API_KEY": "sk_test_v2",
                    "REVENUECAT_PROJECT_ID": "proj_test123",
                },
                clear=True,
            ),
            patch("app.services.admin_revenuecat_metrics.httpx.Client", FakeClient),
        ):
            out = metrics.get_revenuecat_active_user_metrics(days=30)

        self.assertTrue(out["available"])
        self.assertEqual(out["dau"], 1350)
        self.assertEqual(out["prior_dau"], 1200)
        self.assertEqual(out["wau"], 4300)
        self.assertEqual(out["prior_wau"], 4100)
        self.assertEqual(out["mau"], 10200)
        self.assertEqual(out["prior_mau"], 9800)
        self.assertEqual(out["dau_mau_ratio"], round(1350 / 10200, 3))
        self.assertEqual(out["source"], "revenuecat_charts_v2")
        self.assertEqual(len(out["dau_series"]), 2)


if __name__ == "__main__":
    unittest.main()
