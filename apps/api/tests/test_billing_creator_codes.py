from __future__ import annotations

from datetime import datetime, timezone
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app
from app.routers.deps import require_profile_id
from app.services.creator_codes import redeem_creator_code_trial, validate_creator_code


def _set_campaign_env(monkeypatch, *, expires_at: str = "2999-01-01T00:00:00Z") -> None:
    monkeypatch.setenv("CREATOR_CODE_CODES", "STRIKER,NUNO,NIRV")
    monkeypatch.setenv("CREATOR_CODE_OFFERING_ID", "creator_code")
    monkeypatch.setenv("CREATOR_CODE_EXPIRES_AT", expires_at)


def test_valid_code_before_expiry(monkeypatch) -> None:
    _set_campaign_env(monkeypatch, expires_at="2026-06-12T00:00:00Z")

    result = validate_creator_code(
        " nuno ",
        now=datetime(2026, 6, 5, 12, 0, tzinfo=timezone.utc),
    )

    assert result.valid is True
    assert result.code == "NUNO"
    assert result.offering_id == "creator_code"
    assert result.expires_at == "2026-06-12T00:00:00Z"
    assert result.reason is None


def test_valid_code_after_expiry(monkeypatch) -> None:
    _set_campaign_env(monkeypatch, expires_at="2026-06-12T00:00:00Z")

    result = validate_creator_code(
        "striker",
        now=datetime(2026, 6, 12, 0, 0, tzinfo=timezone.utc),
    )

    assert result.valid is False
    assert result.code == "STRIKER"
    assert result.reason == "expired"
    assert result.expires_at == "2026-06-12T00:00:00Z"


def test_unknown_code_returns_unknown(monkeypatch) -> None:
    _set_campaign_env(monkeypatch)

    result = validate_creator_code(
        "jacob",
        now=datetime(2026, 6, 5, 12, 0, tzinfo=timezone.utc),
    )

    assert result.valid is False
    assert result.code == "JACOB"
    assert result.reason == "unknown"


def test_missing_expiry_returns_not_configured(monkeypatch) -> None:
    _set_campaign_env(monkeypatch, expires_at="")

    result = validate_creator_code(
        "nirv",
        now=datetime(2026, 6, 5, 12, 0, tzinfo=timezone.utc),
    )

    assert result.valid is False
    assert result.code == "NIRV"
    assert result.reason == "not_configured"


def test_validate_endpoint_requires_auth(monkeypatch) -> None:
    _set_campaign_env(monkeypatch)
    app.dependency_overrides.pop(require_profile_id, None)
    client = TestClient(app)

    response = client.post("/billing/creator-code/validate", json={"code": "nuno"})

    assert response.status_code == 401


def test_redeem_grants_seven_day_trial(monkeypatch) -> None:
    _set_campaign_env(monkeypatch, expires_at="2999-01-01T00:00:00Z")
    monkeypatch.setenv("CREATOR_CODE_TRIAL_DAYS", "7")

    result = redeem_creator_code_trial(
        "striker",
        now=datetime(2026, 6, 13, 12, 0, tzinfo=timezone.utc),
    )

    assert result.ok is True
    assert result.code == "STRIKER"
    assert result.trial_expires_at == "2026-06-20T12:00:00Z"


def test_redeem_endpoint_persists_trial(monkeypatch) -> None:
    _set_campaign_env(monkeypatch)
    monkeypatch.setenv("CREATOR_CODE_TRIAL_DAYS", "7")
    app.dependency_overrides[require_profile_id] = lambda: "user-123"
    client = TestClient(app)

    with patch("app.routers.billing.supabase_db.redeem_creator_code_trial") as redeem:
        redeem.return_value = {
            "id": "user-123",
            "creator_code_trial_code": "STRIKER",
            "creator_code_trial_expires_at": "2026-06-20T12:00:00Z",
        }
        try:
            response = client.post("/billing/creator-code/redeem", json={"code": "striker"})
        finally:
            app.dependency_overrides.pop(require_profile_id, None)

    assert response.status_code == 200
    body = response.json()
    assert body["ok"] is True
    assert body["code"] == "STRIKER"
    assert body["trial_expires_at"] is not None
    assert body["trial_expires_at"].startswith("2026-06-20T")
    redeem.assert_called_once()


def test_validate_endpoint_uses_authenticated_profile(monkeypatch) -> None:
    _set_campaign_env(monkeypatch)
    app.dependency_overrides[require_profile_id] = lambda: "user-123"
    client = TestClient(app)

    try:
        response = client.post("/billing/creator-code/validate", json={"code": "nuno"})
    finally:
        app.dependency_overrides.pop(require_profile_id, None)

    assert response.status_code == 200
    assert response.json() == {
        "valid": True,
        "code": "NUNO",
        "offering_id": "creator_code",
        "expires_at": "2999-01-01T00:00:00Z",
        "reason": None,
    }
