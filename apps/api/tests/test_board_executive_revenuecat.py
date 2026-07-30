from __future__ import annotations

import unittest
from unittest.mock import patch

from app.services import board_executive


class BoardExecutiveRevenueCatTests(unittest.TestCase):
    def test_apply_revenuecat_active_users_overrides_sql_metrics(self) -> None:
        metrics = {
            "mau": 3,
            "prior_mau": 2,
            "wau": 3,
            "prior_wau": 2,
            "dau": 3,
            "prior_dau": 2,
            "dau_mau_ratio": 1.0,
            "prior_dau_mau_ratio": 1.0,
            "latest_activity_date": "2026-07-29",
            "dau_series": [{"label": "Jul 29", "value": 3.0}],
        }
        rc = {
            "available": True,
            "source": "revenuecat_charts_v2",
            "mau": 10200,
            "prior_mau": 9800,
            "wau": 4300,
            "prior_wau": 4100,
            "dau": 1350,
            "prior_dau": 1200,
            "dau_mau_ratio": 0.132,
            "prior_dau_mau_ratio": 0.122,
            "latest_activity_date": "2026-07-29",
            "dau_series": [{"label": "Jul 29", "value": 1350.0}],
        }

        with patch(
            "app.services.board_executive.get_revenuecat_active_user_metrics",
            return_value=rc,
        ):
            merged = board_executive._apply_revenuecat_active_users(metrics, days=30)

        self.assertEqual(merged["mau"], 10200)
        self.assertEqual(merged["dau"], 1350)
        self.assertEqual(merged["active_users_source"], "revenuecat_charts_v2")


if __name__ == "__main__":
    unittest.main()
