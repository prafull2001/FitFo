"""RevenueCat Charts metrics for admin business dashboard."""

import unittest
from unittest.mock import patch

from app.services import admin_revenuecat_metrics as metrics


class RevenueCatMetricsTests(unittest.TestCase):
    def test_not_configured_without_env(self) -> None:
        with patch.dict("os.environ", {}, clear=True):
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
        self.assertEqual(out["mrr_cents"], 610_300)
        self.assertEqual(out["arr_cents"], 610_300 * 12)
        self.assertEqual(out["active_subscriptions"], 42)
        self.assertEqual(out["active_trials"], 7)
        self.assertEqual(out["revenue_7d_cents"], 123_456)
        self.assertEqual(out["source"], "revenuecat_charts_v2")


if __name__ == "__main__":
    unittest.main()
