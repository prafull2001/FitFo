from __future__ import annotations

from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app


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
        "app.services.coaching_client.get_entitlement_by_session",
        side_effect=[unlinked, linked],
    ), patch(
        "app.routers.coaching_billing.stripe_billing.retrieve_checkout_session",
        return_value={"metadata": {"fitfo_profile_id": "profile-1"}},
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
