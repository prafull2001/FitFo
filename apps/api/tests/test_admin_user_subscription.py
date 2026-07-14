"""Tests for admin_user_subscription helpers."""

from app.services import admin_user_subscription


def test_payment_history_from_subscriber() -> None:
    payload = {
        "subscriber": {
            "subscriptions": {
                "fitfo_pro_monthly": {
                    "store": "app_store",
                    "period_type": "normal",
                    "purchase_date": "2025-01-01T00:00:00Z",
                    "expires_date": "2025-02-01T00:00:00Z",
                }
            },
            "entitlements": {
                "pro": {
                    "product_identifier": "fitfo_pro_monthly",
                    "purchase_date": "2025-01-01T00:00:00Z",
                    "expires_date": "2025-02-01T00:00:00Z",
                    "store": "app_store",
                }
            },
        }
    }
    rows = admin_user_subscription._payment_history_from_subscriber(payload)
    assert len(rows) == 2
    assert rows[0]["kind"] in ("subscription", "entitlement")
