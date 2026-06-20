from __future__ import annotations

import hashlib
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app
from app.routers.admin_auth import require_admin_users_access


class _Result:
    def __init__(self, data):
        self.data = data


class _Query:
    def __init__(self, table, store):
        self.table = table
        self.store = store

    def select(self, *_a, **_k):
        return self

    def order(self, *_a, **_k):
        return self

    def eq(self, col, val):
        self.store["last_eq"] = (col, val)
        return self

    def insert(self, payload):
        self.store["last_insert"] = payload
        self.store["_result"] = [{**payload, "id": "coach-new"}]
        return self

    def update(self, patch):
        self.store["last_update"] = patch
        self.store["_result"] = [{**patch, "id": self.store.get("last_eq", (None, "c1"))[1]}]
        return self

    def delete(self):
        self.store["last_delete"] = True
        return self

    def execute(self):
        if self.store.pop("last_delete", False):
            eq = self.store.get("last_eq")
            coach_id = eq[1] if eq else None
            if coach_id == "missing":
                return _Result([])
            return _Result([{"id": coach_id or "c1"}])
        if "_result" in self.store:
            return _Result(self.store.pop("_result"))
        return _Result(self.store.get("rows", []))


class _Supabase:
    def __init__(self, store):
        self.store = store

    def table(self, name):
        return _Query(name, self.store)


class CoachingAdminTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)
        app.dependency_overrides[require_admin_users_access] = lambda: None
        self.store: dict = {}
        self._patch = patch(
            "app.routers.coaching_admin.get_coaching_supabase",
            return_value=_Supabase(self.store),
        )
        self._patch.start()

    def tearDown(self):
        self._patch.stop()
        app.dependency_overrides.pop(require_admin_users_access, None)

    def test_create_coach_hashes_password_and_hides_it(self):
        resp = self.client.post(
            "/admin/coaching/coaches",
            json={"name": "Jacob", "email": "JACOB@x.com", "password": "secret123"},
        )
        self.assertEqual(resp.status_code, 201)
        body = resp.json()
        self.assertTrue(body["has_password"])
        self.assertNotIn("password_hash", body)  # never leaked
        self.assertEqual(body["email"], "jacob@x.com")  # normalized
        # stored hash is a PBKDF2 string, not the raw password
        stored = self.store["last_insert"]["password_hash"]
        self.assertTrue(stored.startswith("pbkdf2:"))
        self.assertNotIn("secret123", stored)

    def test_set_password(self):
        resp = self.client.post(
            "/admin/coaching/coaches/c1/password", json={"password": "newpass99"}
        )
        self.assertEqual(resp.status_code, 200)
        self.assertTrue(resp.json()["has_password"])
        self.assertTrue(self.store["last_update"]["password_hash"].startswith("pbkdf2:"))

    def test_password_min_length_enforced(self):
        resp = self.client.post(
            "/admin/coaching/coaches/c1/password", json={"password": "abc"}
        )
        self.assertEqual(resp.status_code, 422)

    def test_list_coaches_reports_has_password(self):
        self.store["rows"] = [
            {"id": "c1", "name": "Jacob", "email": "j@x.com", "password_hash": "pbkdf2:1:a:b"},
            {"id": "c2", "name": "Nuno", "email": "n@x.com", "password_hash": None},
        ]
        resp = self.client.get("/admin/coaching/coaches")
        self.assertEqual(resp.status_code, 200)
        rows = resp.json()
        self.assertEqual(rows[0]["has_password"], True)
        self.assertEqual(rows[1]["has_password"], False)
        self.assertNotIn("password_hash", rows[0])

    def test_delete_coach(self):
        resp = self.client.delete("/admin/coaching/coaches/c1")
        self.assertEqual(resp.status_code, 204)

    def test_delete_coach_not_found(self):
        self.store["last_eq"] = ("id", "missing")
        resp = self.client.delete("/admin/coaching/coaches/missing")
        self.assertEqual(resp.status_code, 404)


class CoachingAdminAuthTests(unittest.TestCase):
    def test_requires_admin_token(self):
        # No dependency override + admin disabled by default -> guarded.
        client = TestClient(app)
        resp = client.get("/admin/coaching/coaches")
        self.assertIn(resp.status_code, (401, 503))


if __name__ == "__main__":
    unittest.main()
