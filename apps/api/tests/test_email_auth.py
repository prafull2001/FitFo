import unittest
from unittest.mock import patch

from fastapi import HTTPException

from app.routers.auth import _clean_email
from app.services import coaching_client, supabase_db


class EmailAuthTests(unittest.TestCase):
    def test_clean_email_accepts_real_inbox(self) -> None:
        self.assertEqual(_clean_email("  Member@Example.COM "), "member@example.com")

    def test_clean_email_rejects_placeholder_domain(self) -> None:
        with self.assertRaises(HTTPException) as raised:
            _clean_email("abc@app.fitfo")
        self.assertEqual(raised.exception.status_code, 400)

    def test_clean_email_rejects_invalid_shape(self) -> None:
        with self.assertRaises(HTTPException) as raised:
            _clean_email("not-an-email")
        self.assertEqual(raised.exception.status_code, 400)

    def test_is_placeholder_profile_email(self) -> None:
        self.assertTrue(supabase_db.is_placeholder_profile_email("x@app.fitfo"))
        self.assertTrue(supabase_db.is_placeholder_profile_email(None))
        self.assertFalse(supabase_db.is_placeholder_profile_email("member@example.com"))

    def test_sync_profile_email_to_coaching_resets_whop_user_id(self) -> None:
        db = {
            "coaching_clients": [
                {
                    "id": "client-1",
                    "profile_id": "prof-1",
                    "email": "old@app.fitfo",
                    "whop_user_id": "user_old",
                }
            ],
            "coaching_entitlements": [{"profile_id": "prof-1", "email": "old@app.fitfo"}],
        }

        class _Table:
            def __init__(self, name: str) -> None:
                self.name = name
                self._filters: dict[str, str] = {}

            def select(self, *_cols: str) -> "_Table":
                return self

            def eq(self, key: str, value: str) -> "_Table":
                self._filters[key] = value
                return self

            def update(self, patch: dict) -> "_Table":
                self._patch = patch
                return self

            def execute(self):
                rows = db[self.name]
                if hasattr(self, "_patch"):
                    for row in rows:
                        if all(row.get(k) == v for k, v in self._filters.items()):
                            row.update(self._patch)
                    return type("R", (), {"data": rows})()
                filtered = [
                    row
                    for row in rows
                    if all(row.get(k) == v for k, v in self._filters.items())
                ]
                return type("R", (), {"data": filtered})()

        class _Supa:
            def table(self, name: str) -> _Table:
                return _Table(name)

        with patch.object(
            coaching_client, "get_coaching_supabase", return_value=_Supa()
        ):
            coaching_client.sync_profile_email_to_coaching(
                "prof-1", "member@example.com"
            )

        self.assertEqual(db["coaching_clients"][0]["email"], "member@example.com")
        self.assertIsNone(db["coaching_clients"][0]["whop_user_id"])
        self.assertEqual(db["coaching_entitlements"][0]["email"], "member@example.com")


if __name__ == "__main__":
    unittest.main()
