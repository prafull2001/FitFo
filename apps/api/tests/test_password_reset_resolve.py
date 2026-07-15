"""Unit tests for password-reset profile resolution helpers."""

from __future__ import annotations

from unittest.mock import patch

from app.services import profile_login_credentials as creds


def test_resolve_profile_id_prefers_primary_email() -> None:
    with patch(
        "app.services.supabase_db.get_profile_by_email",
        return_value={"id": "p1", "email": "a@x.com"},
    ):
        assert creds.resolve_profile_id_for_password_reset("a@x.com") == "p1"


def test_resolve_profile_id_falls_back_to_login_credential() -> None:
    with (
        patch("app.services.supabase_db.get_profile_by_email", return_value=None),
        patch("app.services.profile_login_credentials.get_supabase") as get_supa,
    ):
        table = get_supa.return_value.table.return_value
        table.select.return_value.eq.return_value.is_.return_value.order.return_value.limit.return_value.execute.return_value.data = [
            {"profile_id": "p2"}
        ]
        assert creds.resolve_profile_id_for_password_reset("cred@x.com") == "p2"


def test_resolve_target_by_username_uses_profile_email() -> None:
    with (
        patch(
            "app.services.supabase_db.resolve_profile_id_by_username_or_alias",
            return_value="p3",
        ),
        patch(
            "app.services.profile_login_credentials.get_profile_by_id",
            return_value={"id": "p3", "email": "user@fitfo.app"},
        ),
    ):
        target = creds.resolve_password_reset_target(username="nwest01")
    assert target == {"profile_id": "p3", "email": "user@fitfo.app"}


def test_profile_owns_reset_email_matches_primary() -> None:
    with patch(
        "app.services.profile_login_credentials.get_profile_by_id",
        return_value={"id": "p1", "email": "a@x.com"},
    ), patch(
        "app.services.profile_login_credentials.list_login_credentials",
        return_value=[],
    ):
        assert creds.profile_owns_reset_email("p1", "a@x.com") is True
        assert creds.profile_owns_reset_email("p1", "other@x.com") is False
