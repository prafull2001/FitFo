from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

import pytest

from app.routers import admin_users
from app.services import revenuecat_api


def test_subscriber_to_admin_snapshot_active_trial() -> None:
    payload = {
        "subscriber": {
            "entitlements": {
                "pro": {
                    "expires_date": "2026-07-01T00:00:00Z",
                    "product_identifier": "fitfo_premium_annual",
                    "purchase_date": "2026-06-01T00:00:00Z",
                }
            },
            "subscriptions": {
                "fitfo_premium_annual": {
                    "expires_date": "2026-07-01T00:00:00Z",
                    "purchase_date": "2026-06-01T00:00:00Z",
                    "period_type": "trial",
                    "unsubscribe_detected_at": None,
                    "billing_issues_detected_at": None,
                }
            },
        }
    }

    snapshot = revenuecat_api.subscriber_to_admin_snapshot(payload)

    assert snapshot is not None
    assert snapshot["revenuecat"]["subscription_status"] == "trialing"
    assert snapshot["revenuecat"]["product_id"] == "fitfo_premium_annual"
    assert snapshot["subscription"]["status"] == "trialing"
    assert snapshot["subscription"]["period_type"] == "trial"


def test_subscriber_to_admin_snapshot_cancelled() -> None:
    payload = {
        "subscriber": {
            "entitlements": {
                "pro": {
                    "expires_date": "2026-07-01T00:00:00Z",
                    "product_identifier": "fitfo_premium_monthly",
                    "purchase_date": "2026-06-01T00:00:00Z",
                }
            },
            "subscriptions": {
                "fitfo_premium_monthly": {
                    "expires_date": "2026-07-01T00:00:00Z",
                    "purchase_date": "2026-06-01T00:00:00Z",
                    "period_type": "normal",
                    "unsubscribe_detected_at": "2026-06-15T00:00:00Z",
                    "billing_issues_detected_at": None,
                }
            },
        }
    }

    snapshot = revenuecat_api.subscriber_to_admin_snapshot(payload)

    assert snapshot is not None
    assert snapshot["revenuecat"]["subscription_status"] == "cancelled"
    assert snapshot["subscription"]["cancelled_at"] == "2026-06-15T00:00:00+00:00"


def test_fetch_admin_subscription_snapshot_uses_secret_key(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("REVENUECAT_SECRET_API_KEY", raising=False)
    monkeypatch.setenv("REVENUE_CAT_API_KEY", "sk_test")

    captured: dict[str, Any] = {}

    class _FakeResponse:
        def raise_for_status(self) -> None:
            return None

        def json(self) -> dict[str, Any]:
            return {
                "subscriber": {
                    "entitlements": {
                        "pro": {
                            "expires_date": "2099-01-01T00:00:00Z",
                            "product_identifier": "fitfo_premium_annual",
                            "purchase_date": "2026-06-01T00:00:00Z",
                        }
                    },
                    "subscriptions": {
                        "fitfo_premium_annual": {
                            "expires_date": "2099-01-01T00:00:00Z",
                            "purchase_date": "2026-06-01T00:00:00Z",
                            "period_type": "normal",
                        }
                    },
                }
            }

    class _FakeClient:
        def __init__(self, *args: Any, **kwargs: Any) -> None:
            pass

        def __enter__(self) -> "_FakeClient":
            return self

        def __exit__(self, *args: Any) -> None:
            return None

        def get(self, url: str, *, headers: dict[str, str]) -> _FakeResponse:
            captured["url"] = url
            captured["headers"] = headers
            return _FakeResponse()

    monkeypatch.setattr(revenuecat_api.httpx, "Client", _FakeClient)

    snapshot = revenuecat_api.fetch_admin_subscription_snapshot("user-123")

    assert snapshot is not None
    assert snapshot["revenuecat"]["subscription_status"] == "active"
    assert captured["url"].endswith("/subscribers/user-123")
    assert captured["headers"]["Authorization"] == "Bearer sk_test"


def test_sync_pro_from_rest_active_backfills_state(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(revenuecat_api, "is_configured", lambda: True)
    monkeypatch.setattr(
        revenuecat_api,
        "fetch_subscriber",
        lambda app_user_id: (
            {
                "subscriber": {
                    "entitlements": {
                        "pro": {
                            "expires_date": "2099-01-01T00:00:00Z",
                            "product_identifier": "fitfo_premium_annual",
                        }
                    },
                    "subscriptions": {
                        "fitfo_premium_annual": {
                            "expires_date": "2099-01-01T00:00:00Z",
                            "period_type": "normal",
                        }
                    },
                }
            },
            None,
        ),
    )

    captured: dict[str, Any] = {}

    def _fake_upsert(user_id: str, *, original_app_user_id: Any, fields: Any) -> dict:
        captured["user_id"] = user_id
        captured["fields"] = fields
        return {"id": "row-1"}

    monkeypatch.setattr(
        revenuecat_api.subscription_state,
        "upsert_subscription_state",
        _fake_upsert,
    )

    assert revenuecat_api.sync_pro_from_rest("user-a") is True
    assert captured["user_id"] == "user-a"
    assert captured["fields"]["entitlement_id"] == "pro"
    assert captured["fields"]["status"] == revenuecat_api.subscription_state.STATUS_ACTIVE
    assert captured["fields"]["is_family_share"] is False


def test_sync_pro_from_rest_expired_returns_false(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(revenuecat_api, "is_configured", lambda: True)
    monkeypatch.setattr(
        revenuecat_api,
        "fetch_subscriber",
        lambda app_user_id: (
            {
                "subscriber": {
                    "entitlements": {
                        "pro": {"expires_date": "2000-01-01T00:00:00Z"}
                    }
                }
            },
            None,
        ),
    )

    def _fail_upsert(*args: Any, **kwargs: Any) -> dict:
        raise AssertionError("expired entitlement must not backfill")

    monkeypatch.setattr(
        revenuecat_api.subscription_state,
        "upsert_subscription_state",
        _fail_upsert,
    )

    assert revenuecat_api.sync_pro_from_rest("user-a") is False


def test_sync_pro_from_rest_not_configured_returns_false(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(revenuecat_api, "is_configured", lambda: False)
    assert revenuecat_api.sync_pro_from_rest("user-a") is False


def test_enrich_subscription_from_revenuecat_api_merges_unknown_rows(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(revenuecat_api, "is_configured", lambda: True)
    monkeypatch.setattr(
        revenuecat_api,
        "fetch_admin_subscription_snapshot_result",
        lambda user_id: (
            {
                "revenuecat": {
                    "subscription_status": "active",
                    "product_id": "fitfo_premium_annual",
                    "trial_started_at": None,
                    "expires_at": "2099-01-01T00:00:00Z",
                    "last_event_type": "REST_API",
                    "last_event_at": datetime.now(tz=timezone.utc).isoformat(),
                },
                "subscription": {
                    "status": "active",
                    "period_type": "normal",
                    "product_id": "fitfo_premium_annual",
                    "trial_start_at": None,
                    "trial_end_at": None,
                    "current_period_start_at": "2026-06-01T00:00:00Z",
                    "current_period_end_at": "2099-01-01T00:00:00Z",
                    "next_charge_amount_micros": None,
                    "next_charge_currency": None,
                    "cancel_reason": None,
                    "cancelled_at": None,
                    "last_event_type": "REST_API",
                    "last_event_at": datetime.now(tz=timezone.utc).isoformat(),
                },
            },
            None,
        ),
    )

    user = {
        "revenuecat": {"subscription_status": "unknown"},
        "subscription": None,
    }

    enriched = admin_users._enrich_subscription_from_revenuecat_api(user, "user-a")

    assert enriched["revenuecat"]["subscription_status"] == "active"
    assert enriched["subscription"]["product_id"] == "fitfo_premium_annual"
