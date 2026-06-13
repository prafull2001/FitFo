"""Tests for churned winback candidate selection."""

from __future__ import annotations

from datetime import datetime, timezone
from unittest.mock import MagicMock

from app.services import supabase_db


def test_list_churned_winback_user_ids_excludes_active_subscribers(monkeypatch) -> None:
    monkeypatch.setattr(
        supabase_db,
        "list_user_ids_with_push_tokens",
        lambda: ["active-user", "churned-user", "never-sub-user"],
    )

    fake = MagicMock()

    def table(name: str) -> MagicMock:
        chain = MagicMock()
        if name == "revenuecat_users":
            chain.select.return_value.in_.return_value.execute.return_value.data = [
                {
                    "supabase_user_id": "active-user",
                    "subscription_status": "active",
                    "expires_at": "2999-01-01T00:00:00Z",
                    "trial_started_at": "2026-01-01T00:00:00Z",
                },
                {
                    "supabase_user_id": "churned-user",
                    "subscription_status": "expired",
                    "expires_at": "2026-01-01T00:00:00Z",
                    "trial_started_at": "2025-12-01T00:00:00Z",
                },
            ]
        elif name == "profiles":
            chain.select.return_value.in_.return_value.execute.return_value.data = [
                {"id": "active-user"},
                {"id": "churned-user"},
                {"id": "never-sub-user"},
            ]
        return chain

    fake.table.side_effect = table
    monkeypatch.setattr(supabase_db, "get_supabase", lambda: fake)

    result = supabase_db.list_churned_winback_user_ids()

    assert result == ["churned-user", "never-sub-user"]


def test_revenuecat_row_is_active_subscriber_for_cancelled_but_not_expired() -> None:
    now = datetime(2026, 6, 13, tzinfo=timezone.utc)
    row = {
        "subscription_status": "cancelled",
        "expires_at": "2026-07-01T00:00:00Z",
    }
    assert supabase_db._revenuecat_row_is_active_subscriber(row, now=now) is True
    assert supabase_db._revenuecat_row_is_churned_subscriber(row, now=now) is False
