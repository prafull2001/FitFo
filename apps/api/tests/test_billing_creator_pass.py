from __future__ import annotations

from datetime import datetime, timezone
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app
from app.routers.deps import require_profile_id
from app.services import creator_pass, fitfo_pro_access
from app.services.creator_pass import validate_creator_pass_redeem


def test_valid_creator_pass_code(monkeypatch) -> None:
    monkeypatch.setenv("CREATOR_PASS_CODES", "FREEFORYOU,TEAM")

    ok, code, reason = validate_creator_pass_redeem(" freeforyou ")

    assert ok is True
    assert code == "FREEFORYOU"
    assert reason is None


def test_unknown_creator_pass_code(monkeypatch) -> None:
    monkeypatch.setenv("CREATOR_PASS_CODES", "FREEFORYOU")

    ok, code, reason = validate_creator_pass_redeem("nope")

    assert ok is False
    assert code == "NOPE"
    assert reason == "unknown"


def test_creator_pass_grants_fitfo_pro_bypass() -> None:
    profile = {
        "id": "user-1",
        "creator_pass_redeemed_at": "2026-06-08T12:00:00+00:00",
    }

    assert fitfo_pro_access.profile_has_fitfo_pro_bypass(profile) is True


def test_redeem_endpoint_requires_auth(monkeypatch) -> None:
    monkeypatch.setenv("CREATOR_PASS_CODES", "FREEFORYOU")
    app.dependency_overrides.pop(require_profile_id, None)
    client = TestClient(app)

    response = client.post("/billing/creator-pass/redeem", json={"code": "FREEFORYOU"})

    assert response.status_code == 401


def test_redeem_endpoint_persists_pass(monkeypatch) -> None:
    monkeypatch.setenv("CREATOR_PASS_CODES", "FREEFORYOU")
    app.dependency_overrides[require_profile_id] = lambda: "user-123"
    client = TestClient(app)

    with patch("app.routers.billing.supabase_db.redeem_creator_pass") as redeem:
        redeem.return_value = {
            "id": "user-123",
            "creator_pass_code": "FREEFORYOU",
            "creator_pass_redeemed_at": datetime.now(timezone.utc).isoformat(),
        }
        try:
            response = client.post(
                "/billing/creator-pass/redeem",
                json={"code": "freeforyou"},
            )
        finally:
            app.dependency_overrides.pop(require_profile_id, None)

    assert response.status_code == 200
    assert response.json() == {"ok": True, "code": "FREEFORYOU", "reason": None}
    redeem.assert_called_once_with("user-123", code="FREEFORYOU")


def test_is_creator_pass_code_default(monkeypatch) -> None:
    monkeypatch.delenv("CREATOR_PASS_CODES", raising=False)

    assert creator_pass.is_creator_pass_code("FREEFORYOU") is True
    assert creator_pass.is_creator_pass_code("NOPE") is False
