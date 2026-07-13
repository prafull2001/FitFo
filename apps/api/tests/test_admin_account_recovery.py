"""Tests for admin account recovery helpers."""

from __future__ import annotations

from unittest.mock import MagicMock, patch

from app.services import supabase_db


def test_resolve_profile_id_checks_primary_username_first() -> None:
    supa = MagicMock()
    supa.table.return_value.select.return_value.eq.return_value.limit.return_value.execute.return_value.data = [
        {"id": "user-1"}
    ]

    with patch.object(supabase_db, "get_supabase", return_value=supa):
        assert supabase_db.resolve_profile_id_by_username_or_alias("naenae_nate") == "user-1"


def test_username_handle_is_taken_checks_aliases() -> None:
    supa = MagicMock()

    def table(name):
        t = MagicMock()
        if name == "profiles":
            t.select.return_value.eq.return_value.limit.return_value.execute.return_value.data = []
        elif name == "profile_username_aliases":
            t.select.return_value.eq.return_value.limit.return_value.execute.return_value.data = [
                {"profile_id": "user-2"}
            ]
        return t

    supa.table.side_effect = table

    with patch.object(supabase_db, "get_supabase", return_value=supa):
        assert supabase_db.username_handle_is_taken("backup_nate") is True
