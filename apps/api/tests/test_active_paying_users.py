"""Tests for list_active_paying_user_ids candidate selection."""

from __future__ import annotations

from unittest.mock import MagicMock

from app.services import supabase_db


def _make_fake_supa(
    *,
    rc_rows=None,
    profile_rows=None,
    completed_rows=None,
    saved_rows=None,
):
    """Return a MagicMock Supabase client for the four tables queried."""
    rc_rows = rc_rows or []
    profile_rows = profile_rows or []
    completed_rows = completed_rows or []
    saved_rows = saved_rows or []

    fake = MagicMock()

    def table(name: str) -> MagicMock:
        chain = MagicMock()
        if name == "revenuecat_users":
            chain.select.return_value.in_.return_value.execute.return_value.data = rc_rows
        elif name == "profiles":
            chain.select.return_value.in_.return_value.execute.return_value.data = profile_rows
        elif name == "completed_workouts":
            chain.select.return_value.in_.return_value.gte.return_value.execute.return_value.data = completed_rows
        elif name == "saved_workouts":
            chain.select.return_value.in_.return_value.gte.return_value.execute.return_value.data = saved_rows
        return chain

    fake.table.side_effect = table
    return fake


def test_includes_active_subscriber(monkeypatch) -> None:
    monkeypatch.setattr(
        supabase_db,
        "list_user_ids_with_push_tokens",
        lambda: ["active-sub", "no-sub"],
    )
    monkeypatch.setattr(supabase_db, "get_supabase", lambda: _make_fake_supa(
        rc_rows=[
            {
                "supabase_user_id": "active-sub",
                "subscription_status": "active",
                "expires_at": "2999-01-01T00:00:00Z",
                "trial_started_at": None,
            },
        ],
        profile_rows=[
            {"id": "active-sub"},
            {"id": "no-sub"},
        ],
    ))

    result = supabase_db.list_active_paying_user_ids()

    assert "active-sub" in result
    assert "no-sub" not in result


def test_includes_trialing_subscriber(monkeypatch) -> None:
    monkeypatch.setattr(
        supabase_db,
        "list_user_ids_with_push_tokens",
        lambda: ["trialing-user"],
    )
    monkeypatch.setattr(supabase_db, "get_supabase", lambda: _make_fake_supa(
        rc_rows=[
            {
                "supabase_user_id": "trialing-user",
                "subscription_status": "trialing",
                "expires_at": "2999-01-01T00:00:00Z",
                "trial_started_at": "2026-06-01T00:00:00Z",
            },
        ],
        profile_rows=[{"id": "trialing-user"}],
    ))

    result = supabase_db.list_active_paying_user_ids()
    assert "trialing-user" in result


def test_includes_recently_active_non_subscriber(monkeypatch) -> None:
    monkeypatch.setattr(
        supabase_db,
        "list_user_ids_with_push_tokens",
        lambda: ["active-user", "inactive-user"],
    )
    monkeypatch.setattr(supabase_db, "get_supabase", lambda: _make_fake_supa(
        profile_rows=[
            {"id": "active-user"},
            {"id": "inactive-user"},
        ],
        completed_rows=[{"user_id": "active-user"}],
    ))

    result = supabase_db.list_active_paying_user_ids()
    assert "active-user" in result
    assert "inactive-user" not in result


def test_includes_user_with_recent_saved_workout(monkeypatch) -> None:
    monkeypatch.setattr(
        supabase_db,
        "list_user_ids_with_push_tokens",
        lambda: ["saver"],
    )
    monkeypatch.setattr(supabase_db, "get_supabase", lambda: _make_fake_supa(
        profile_rows=[{"id": "saver"}],
        saved_rows=[{"user_id": "saver"}],
    ))

    result = supabase_db.list_active_paying_user_ids()
    assert "saver" in result


def test_excludes_inactive_non_subscriber(monkeypatch) -> None:
    monkeypatch.setattr(
        supabase_db,
        "list_user_ids_with_push_tokens",
        lambda: ["ghost"],
    )
    monkeypatch.setattr(supabase_db, "get_supabase", lambda: _make_fake_supa(
        rc_rows=[
            {
                "supabase_user_id": "ghost",
                "subscription_status": "expired",
                "expires_at": "2020-01-01T00:00:00Z",
                "trial_started_at": "2019-01-01T00:00:00Z",
            },
        ],
        profile_rows=[{"id": "ghost"}],
    ))

    result = supabase_db.list_active_paying_user_ids()
    assert "ghost" not in result


def test_limit_caps_results(monkeypatch) -> None:
    monkeypatch.setattr(
        supabase_db,
        "list_user_ids_with_push_tokens",
        lambda: ["u1", "u2", "u3"],
    )
    monkeypatch.setattr(supabase_db, "get_supabase", lambda: _make_fake_supa(
        profile_rows=[{"id": "u1"}, {"id": "u2"}, {"id": "u3"}],
        completed_rows=[{"user_id": "u1"}, {"user_id": "u2"}, {"user_id": "u3"}],
    ))

    result = supabase_db.list_active_paying_user_ids(limit=2)
    assert len(result) == 2


def test_empty_push_tokens_returns_empty(monkeypatch) -> None:
    monkeypatch.setattr(
        supabase_db,
        "list_user_ids_with_push_tokens",
        lambda: [],
    )
    result = supabase_db.list_active_paying_user_ids()
    assert result == []
