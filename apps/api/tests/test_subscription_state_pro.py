"""Tests for subscription_state.user_has_active_pro (incl. RC mapping fallback)."""

from __future__ import annotations

import unittest
from typing import Any, Dict, List, Optional, Tuple
from unittest.mock import patch

from app.services import subscription_state


class _FakeResult:
    def __init__(self, data: List[Dict[str, Any]]) -> None:
        self.data = data


class _FakeQuery:
    def __init__(self, table: str, rows_by_table: Dict[str, List[Dict[str, Any]]]) -> None:
        self._table = table
        self._rows_by_table = rows_by_table
        self._filters: List[Tuple[str, Any]] = []
        self._in_filters: List[Tuple[str, List[Any]]] = []

    def select(self, _cols: str = "*") -> "_FakeQuery":
        return self

    def eq(self, column: str, value: Any) -> "_FakeQuery":
        self._filters.append((column, value))
        return self

    def in_(self, column: str, values: List[Any]) -> "_FakeQuery":
        self._in_filters.append((column, list(values)))
        return self

    def limit(self, _n: int) -> "_FakeQuery":
        return self

    def execute(self) -> _FakeResult:
        rows = self._rows_by_table.get(self._table, [])
        matches: List[Dict[str, Any]] = []
        for row in rows:
            if any(row.get(col) != val for col, val in self._filters):
                continue
            if any(row.get(col) not in vals for col, vals in self._in_filters):
                continue
            matches.append(dict(row))
        return _FakeResult(matches)


class _FakeSupabase:
    def __init__(self, rows_by_table: Dict[str, List[Dict[str, Any]]]) -> None:
        self.rows_by_table = rows_by_table

    def table(self, name: str) -> _FakeQuery:
        return _FakeQuery(name, self.rows_by_table)


class UserHasActiveProTests(unittest.TestCase):
    def test_subscription_state_hit(self) -> None:
        fake = _FakeSupabase(
            {
                "subscription_state": [
                    {
                        "id": "1",
                        "user_id": "u1",
                        "entitlement_id": "pro",
                        "is_family_share": False,
                        "status": "active",
                    }
                ],
                "revenuecat_users": [],
            }
        )
        with patch.object(subscription_state, "get_supabase", lambda: fake):
            self.assertTrue(subscription_state.user_has_active_pro("u1"))

    def test_falls_back_to_revenuecat_users_mapping(self) -> None:
        fake = _FakeSupabase(
            {
                "subscription_state": [],
                "revenuecat_users": [
                    {
                        "id": "rc1",
                        "supabase_user_id": "u1",
                        "subscription_status": "active",
                    }
                ],
            }
        )
        with patch.object(subscription_state, "get_supabase", lambda: fake):
            self.assertTrue(subscription_state.user_has_active_pro("u1"))

    def test_expired_mapping_does_not_grant(self) -> None:
        fake = _FakeSupabase(
            {
                "subscription_state": [],
                "revenuecat_users": [
                    {
                        "id": "rc1",
                        "supabase_user_id": "u1",
                        "subscription_status": "expired",
                    }
                ],
            }
        )
        with patch.object(subscription_state, "get_supabase", lambda: fake):
            self.assertFalse(subscription_state.user_has_active_pro("u1"))


if __name__ == "__main__":
    unittest.main()
