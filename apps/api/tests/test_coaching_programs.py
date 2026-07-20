from __future__ import annotations

import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app
from app.services.coaching_auth import require_coach
from app.services.coaching_programs import _active_program, _client_display_name


class _Result:
    def __init__(self, data):
        self.data = data


class _Query:
    def __init__(self, table, store):
        self.table = table
        self.store = store
        self._op = None
        self._payload = None

    def select(self, *_a, **_k):
        self._op = "select"
        return self

    def insert(self, payload):
        self._op = "insert"
        self._payload = payload
        self.store["last_insert"] = payload
        return self

    def update(self, patch):
        self._op = "update"
        self._payload = patch
        self.store.setdefault("updates", []).append(patch)
        return self

    def eq(self, *_a, **_k):
        return self

    def or_(self, *_a, **_k):
        return self

    def order(self, *_a, **_k):
        return self

    def limit(self, *_a, **_k):
        return self

    def execute(self):
        if self._op == "insert":
            return _Result([{**self._payload, "id": "prog-new"}])
        if self._op == "update":
            return _Result([{**self.store.get("existing", {"id": "p1"}), **self._payload}])
        rows = self.store.get(f"rows:{self.table}")
        if rows is None:
            rows = self.store.get("rows", [])
        return _Result(rows)


class _Supabase:
    def __init__(self, store):
        self.store = store

    def table(self, name):
        return _Query(name, self.store)


class CoachingProgramsTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)
        app.dependency_overrides[require_coach] = lambda: {"id": "coach-1", "handle": "jacob"}
        self.store: dict = {}
        self._patch = patch(
            "app.services.coaching_programs.get_coaching_supabase",
            return_value=_Supabase(self.store),
        )
        self._patch.start()

    def tearDown(self):
        self._patch.stop()
        app.dependency_overrides.pop(require_coach, None)

    def test_create_client_program_archives_then_inserts(self):
        resp = self.client.post(
            "/coaching/programs",
            json={
                "client_id": "c1",
                "name": "Summer Cut",
                "weeks": [{"week": 1, "workouts": []}],
            },
        )
        self.assertEqual(resp.status_code, 201)
        body = resp.json()
        self.assertEqual(body["client_id"], "c1")
        self.assertEqual(body["status"], "active")
        self.assertFalse(body["is_template"])
        # archived the prior active before inserting
        self.assertIn({"status": "archived"}, self.store.get("updates", []))
        self.assertEqual(self.store["last_insert"]["client_id"], "c1")

    def test_create_template(self):
        resp = self.client.post(
            "/coaching/programs",
            json={"is_template": True, "name": "PPL base", "weeks": []},
        )
        self.assertEqual(resp.status_code, 201)
        body = resp.json()
        self.assertTrue(body["is_template"])
        self.assertEqual(body["status"], "draft")
        self.assertNotIn("client_id", self.store["last_insert"])

    def test_update_program_weeks(self):
        resp = self.client.patch(
            "/coaching/programs/p1",
            json={"weeks": [{"week": 1, "workouts": [{"day": 1, "name": "Lower"}]}]},
        )
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(self.store["updates"][-1]["weeks"][0]["workouts"][0]["name"], "Lower")

    def test_list_requires_client_id(self):
        resp = self.client.get("/coaching/programs")
        self.assertEqual(resp.status_code, 400)

    def test_list_templates(self):
        self.store["rows"] = [{"id": "t1", "name": "PPL", "is_template": True}]
        resp = self.client.get("/coaching/programs?templates=1")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(len(resp.json()["templates"]), 1)

    def test_bulk_assign_inline_broadcasts_to_active_roster(self):
        # No client_ids -> goes to every active roster client; archived excluded.
        self.store["rows:coaching_clients"] = [
            {"id": "c1", "status": "active"},
            {"id": "c2", "status": "active"},
            {"id": "c3", "status": "archived"},
        ]
        resp = self.client.post(
            "/coaching/programs/assign-bulk",
            json={"name": "Mass Block", "weeks": [{"week": 1, "workouts": []}]},
        )
        self.assertEqual(resp.status_code, 201)
        body = resp.json()
        self.assertEqual(body["assigned_count"], 2)
        self.assertEqual(body["failed_count"], 0)

    def test_bulk_assign_from_template(self):
        self.store["rows:coaching_clients"] = [
            {"id": "c1", "status": "active"},
            {"id": "c2", "status": "active"},
        ]
        self.store["rows:coaching_programs"] = [
            {
                "id": "t1",
                "name": "PPL",
                "is_template": True,
                "coach_id": "coach-1",
                "weeks": [{"week": 1, "workouts": []}],
            }
        ]
        resp = self.client.post(
            "/coaching/programs/assign-bulk",
            json={"template_id": "t1"},
        )
        self.assertEqual(resp.status_code, 201)
        self.assertEqual(resp.json()["assigned_count"], 2)

    def test_bulk_assign_rejects_foreign_template(self):
        self.store["rows:coaching_clients"] = [{"id": "c1", "status": "active"}]
        self.store["rows:coaching_programs"] = [
            {"id": "t1", "name": "PPL", "is_template": True, "coach_id": "other-coach"}
        ]
        resp = self.client.post(
            "/coaching/programs/assign-bulk",
            json={"template_id": "t1"},
        )
        self.assertEqual(resp.status_code, 403)

    def test_bulk_assign_no_clients_is_400(self):
        self.store["rows:coaching_clients"] = []
        resp = self.client.post(
            "/coaching/programs/assign-bulk",
            json={"name": "Mass Block", "weeks": []},
        )
        self.assertEqual(resp.status_code, 400)

    def test_list_templates_surfaces_global_starters_first(self):
        # Global starters (coach_id None) should sort ahead of the coach's own.
        self.store["rows"] = [
            {"id": "own", "name": "My PPL", "is_template": True, "coach_id": "coach-1"},
            {"id": "global", "name": "Mass 4-Day", "is_template": True, "coach_id": None},
        ]
        resp = self.client.get("/coaching/programs?templates=1")
        self.assertEqual(resp.status_code, 200)
        templates = resp.json()["templates"]
        self.assertEqual(templates[0]["id"], "global")

    def test_active_program_ignores_draft_status(self):
        with patch("app.services.coaching_programs.list_client_programs") as mock_programs:
            # Only active programs count — drafts awaiting review and archived
            # plans are never surfaced to the client.
            mock_programs.return_value = [
                {"id": "draft-newest", "status": "draft"},
                {"id": "archived-older", "status": "archived"},
            ]
            selected = _active_program("client-1")
            self.assertIsNone(selected)

            mock_programs.return_value = [
                {"id": "active-current", "status": "active"},
                {"id": "draft-other", "status": "draft"},
            ]
            selected = _active_program("client-1")
            self.assertIsNotNone(selected)
            self.assertEqual(selected["id"], "active-current")

            mock_programs.return_value = [{"id": "draft-only", "status": "draft"}]
            selected = _active_program("client-1")
            self.assertIsNone(selected)

    def test_client_label_uses_name_then_linked_username(self):
        self.assertEqual(
            _client_display_name(
                {"name": "Huddie Faust"}, {"full_name": "Other Name", "username": "huddie"}
            ),
            "Huddie Faust",
        )
        self.assertEqual(
            _client_display_name(
                {"name": "Fitfo User"}, {"full_name": "Fitfo User", "username": "huddie"}
            ),
            "huddie",
        )


if __name__ == "__main__":
    unittest.main()
