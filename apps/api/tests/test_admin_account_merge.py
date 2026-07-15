"""Tests for admin account merge recovery endpoints."""

from __future__ import annotations

from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.routers import admin_user_recovery
from app.routers.admin_auth import require_admin_users_access
from app.services import account_merge


def _app() -> TestClient:
    app = FastAPI()
    app.dependency_overrides[require_admin_users_access] = lambda: None
    app.include_router(admin_user_recovery.router)
    return TestClient(app)


def test_merge_requires_confirm() -> None:
    client = _app()
    res = client.post(
        "/admin/users/recovery/merge",
        json={
            "target_user_id": "target-1",
            "source_user_id": "source-2",
            "confirm": False,
        },
    )
    assert res.status_code == 422
    assert res.json()["detail"] == "confirm_required"


def test_merge_success() -> None:
    client = _app()
    merged = {
        "id": "target-1",
        "username": "nwest_01",
        "apple_user_id": "apple-sub",
        "password_hash": None,
        "email": "a@b.com",
        "phone": None,
        "google_user_id": None,
        "password_set_at": None,
        "password_reset_at": None,
    }
    with (
        patch.object(
            account_merge,
            "merge_profiles",
            return_value={
                "profile": merged,
                "summary": {"completed_workouts": 1},
                "auth_transferred": ["apple_user_id"],
                "auth_discarded": [],
            },
        ) as merge,
        patch(
            "app.routers.admin_user_recovery._admin_profile_view",
            side_effect=lambda p: {k: v for k, v in p.items() if k != "password_hash"},
        ),
        patch(
            "app.routers.admin_user_recovery._admin_auth_summary",
            return_value={"has_apple": True, "login_methods": ["apple"]},
        ),
    ):
        res = client.post(
            "/admin/users/recovery/merge",
            json={
                "target_user_id": "target-1",
                "source_user_id": "source-2",
                "confirm": True,
            },
        )

    assert res.status_code == 200
    body = res.json()
    assert body["ok"] is True
    assert body["auth_transferred"] == ["apple_user_id"]
    merge.assert_called_once_with("target-1", "source-2")


def test_merge_preview_adds_subscription_hints() -> None:
    client = _app()
    with (
        patch.object(
            account_merge,
            "preview_merge",
            return_value={
                "target": {"id": "target-1", "username": "nwest_01"},
                "source": {"id": "source-2", "username": None},
                "auth_transferred": ["apple_user_id"],
                "auth_discarded": [],
                "warnings": [],
            },
        ),
        patch.object(
            admin_user_recovery,
            "_subscription_hint",
            side_effect=[
                {"status": "active", "product_id": "pro", "has_subscription_state": True, "has_revenuecat_user": True},
                {"status": None, "product_id": None, "has_subscription_state": False, "has_revenuecat_user": False},
            ],
        ),
    ):
        res = client.post(
            "/admin/users/recovery/merge-preview",
            json={
                "target_user_id": "target-1",
                "source_user_id": "source-2",
            },
        )

    assert res.status_code == 200
    body = res.json()
    assert body["target"]["subscription"]["status"] == "active"
    assert body["auth_transferred"] == ["apple_user_id"]
