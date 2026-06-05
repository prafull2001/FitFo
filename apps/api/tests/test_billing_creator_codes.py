from __future__ import annotations

from datetime import datetime, timezone

from fastapi.testclient import TestClient

from app.main import app
from app.routers.deps import require_profile_id
from app.services.creator_codes import validate_creator_code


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
