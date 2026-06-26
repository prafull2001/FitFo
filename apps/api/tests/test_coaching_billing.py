from __future__ import annotations

from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app


def test_fulfill_checkout_session_grants_when_status_complete() -> None:
    with patch(
        "app.services.coaching_webhook_handlers._grant_from_session"
    ) as grant:
        from app.services.coaching_webhook_handlers import fulfill_checkout_session

        fulfill_checkout_session(
            {"status": "complete", "payment_status": "unpaid", "metadata": {}}
        )
        grant.assert_called_once()


def test_checkout_status_retries_an_unlinked_account_purchase() -> None:
    """A paid session with profile metadata repairs a transient roster-link failure."""
    unlinked = {
        "id": "ent-1",
        "claim_code": "ABCDEFGH",
        "claimed_at": None,
        "status": "active",
        "profile_id": None,
    }
    linked = {**unlinked, "profile_id": "profile-1", "claimed_at": "now"}

    with patch(
        "app.routers.coaching_billing._lookup_entitlement_by_session",
        side_effect=[unlinked, linked],
    ), patch(
        "app.routers.coaching_billing.stripe_billing.retrieve_checkout_session",
        return_value={
            "metadata": {"fitfo_profile_id": "profile-1"},
            "status": "complete",
            "payment_status": "paid",
        },
    ), patch(
        "app.services.coaching_webhook_handlers.fulfill_checkout_session"
    ) as fulfill:
        response = TestClient(app).get("/coaching/checkout/status?session_id=cs_test_123")

    assert response.status_code == 200
    assert response.json() == {
        "ready": True,
        "claim_code": "ABCDEFGH",
        "claimed": True,
        "linked": True,
    }
    fulfill.assert_called_once()


def test_checkout_status_returns_paid_when_stripe_settled_without_entitlement() -> None:
    with patch(
        "app.routers.coaching_billing._lookup_entitlement_by_session",
        return_value=None,
    ), patch(
        "app.routers.coaching_billing.stripe_billing.retrieve_checkout_session",
        return_value={
            "metadata": {"coach_id": "coach-1"},
            "status": "complete",
            "payment_status": "paid",
        },
    ), patch(
        "app.services.coaching_webhook_handlers.fulfill_checkout_session",
        side_effect=RuntimeError("db unavailable"),
    ):
        response = TestClient(app).get("/coaching/checkout/status?session_id=cs_test_456")

    assert response.status_code == 200
    assert response.json() == {"ready": True, "paid": True}


def test_checkout_status_never_500_on_unexpected_error() -> None:
    with patch(
        "app.routers.coaching_billing._checkout_status_payload",
        side_effect=RuntimeError("boom"),
    ):
        response = TestClient(app).get("/coaching/checkout/status?session_id=cs_test_789")

    assert response.status_code == 200
    assert response.json() == {"ready": False}
