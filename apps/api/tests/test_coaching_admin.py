from __future__ import annotations

import hashlib
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app
from app.routers.admin_auth import require_admin_users_access


class _Result:
    def __init__(self, data, count=None):
        self.data = data
        self.count = count


class _Query:
    def __init__(self, table, store):
        self.table = table
        self.store = store

    def select(self, *_a, **_k):
        return self

    def order(self, *_a, **_k):
        return self

    def limit(self, *_a, **_k):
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
        if self.table == "coaching_coaches":
            eq = self.store.get("last_eq")
            if eq and eq[0] == "id":
                coach_id = eq[1]
                for row in self.store.get("rows", []):
                    if row.get("id") == coach_id:
                        return _Result([row])
                if coach_id == "missing":
                    return _Result([])
                return _Result([{"id": coach_id, "name": "Jacob", "email": "j@x.com"}])
        if self.table == "coaching_coach_onboarding":
            eq = self.store.get("last_eq")
            if eq and eq[0] == "coach_id":
                onboarding = self.store.get("onboarding")
                if onboarding and onboarding.get("coach_id") == eq[1]:
                    return _Result([onboarding])
                return _Result([])
        if self.table == "coaching_clients":
            return _Result(self.store.get("clients", []))
        if self.table == "coaching_programs":
            programs = self.store.get("programs", [])
            return _Result(programs, count=len(programs))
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
        self.assertTrue(body.get("listed_in_discover", True))
        # stored hash is a PBKDF2 string, not the raw password
        stored = self.store["last_insert"]["password_hash"]
        self.assertTrue(stored.startswith("pbkdf2:"))
        self.assertNotIn("secret123", stored)

    def test_create_hidden_test_coach(self):
        resp = self.client.post(
            "/admin/coaching/coaches",
            json={
                "name": "FitFo Test",
                "email": "test-coach@fitfo.app",
                "handle": "fitfotest",
                "password": "secret123",
                "listed_in_discover": False,
            },
        )
        self.assertEqual(resp.status_code, 201)
        self.assertFalse(resp.json()["listed_in_discover"])
        self.assertFalse(self.store["last_insert"]["listed_in_discover"])

    def test_mark_existing_coach_as_test(self):
        self.store["rows"] = [
            {
                "id": "c1",
                "name": "Jacob",
                "email": "j@x.com",
                "handle": "jacob",
                "active": True,
                "listed_in_discover": True,
                "created_at": "2026-01-01T00:00:00Z",
                "password_hash": "pbkdf2:x",
                "passcode_hash": None,
            }
        ]
        resp = self.client.patch(
            "/admin/coaching/coaches/c1",
            json={"listed_in_discover": False},
        )
        self.assertEqual(resp.status_code, 200)
        self.assertFalse(self.store["last_update"]["listed_in_discover"])
        self.assertFalse(resp.json()["listed_in_discover"])

    def test_set_password(self):
        resp = self.client.post(
            "/admin/coaching/coaches/c1/password", json={"password": "newpass99"}
        )
        self.assertEqual(resp.status_code, 200)
        self.assertTrue(resp.json()["has_password"])
        self.assertTrue(self.store["last_update"]["password_hash"].startswith("pbkdf2:"))

    @patch("app.routers.coaching_admin.supabase_db.upload_coach_avatar_bytes", return_value="https://cdn/avatar.jpg")
    def test_upload_coach_avatar(self, _upload):
        self.store["rows"] = [
            {
                "id": "c1",
                "name": "Jacob",
                "email": "j@x.com",
                "handle": "jacob",
                "active": True,
                "created_at": "2026-01-01T00:00:00Z",
                "password_hash": None,
                "passcode_hash": None,
            }
        ]
        resp = self.client.post(
            "/admin/coaching/coaches/c1/avatar",
            files={"file": ("photo.jpg", b"\xff\xd8\xfffakejpeg", "image/jpeg")},
        )
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["photo_url"], "https://cdn/avatar.jpg")
        self.assertEqual(self.store["last_update"]["photo_url"], "https://cdn/avatar.jpg")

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

    def test_get_coach_detail(self):
        self.store["rows"] = [
            {
                "id": "c1",
                "name": "Jacob",
                "email": "j@x.com",
                "handle": "jacob",
                "brand_name": "JO Coaching",
                "active": True,
                "created_at": "2026-01-01T00:00:00Z",
                "password_hash": "pbkdf2:1:a:b",
                "passcode_hash": "abc123",
                "bio": "Coach bio",
                "timezone": "America/Los_Angeles",
            }
        ]
        self.store["onboarding"] = {
            "coach_id": "c1",
            "primary_platform": "instagram",
            "other_platforms": ["tiktok"],
            "specialties": ["strength"],
        }
        self.store["clients"] = [
            {"status": "active"},
            {"status": "waitlist"},
        ]
        self.store["programs"] = [{"id": "p1"}]

        resp = self.client.get("/admin/coaching/coaches/c1")
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["coach"]["email"], "j@x.com")
        self.assertTrue(body["coach"]["has_password"])
        self.assertTrue(body["coach"]["has_passcode"])
        self.assertNotIn("password_hash", body["coach"])
        self.assertEqual(body["onboarding"]["primary_platform"], "instagram")
        self.assertEqual(body["stats"]["clients_total"], 2)
        self.assertEqual(body["stats"]["clients_active"], 1)
        self.assertEqual(body["stats"]["programs_count"], 1)

    def test_get_coach_not_found(self):
        resp = self.client.get("/admin/coaching/coaches/missing")
        self.assertEqual(resp.status_code, 404)


class CoachingAdminAuthTests(unittest.TestCase):
    def test_requires_admin_token(self):
        # No dependency override + admin disabled by default -> guarded.
        client = TestClient(app)
        resp = client.get("/admin/coaching/coaches")
        self.assertIn(resp.status_code, (401, 503))


if __name__ == "__main__":
    unittest.main()


class SubscriberCapabilitiesTests(unittest.TestCase):
    """Feature-detection endpoint the web panel probes before rendering."""

    def setUp(self):
        self.client = TestClient(app)
        app.dependency_overrides[require_admin_users_access] = lambda: None

    def tearDown(self):
        app.dependency_overrides.pop(require_admin_users_access, None)

    def test_capabilities_reports_messaging_config(self):
        with (
            patch("app.routers.coaching_admin.twilio_sms.sms_configured", return_value=True),
            patch("app.routers.coaching_admin.email_send.email_configured", return_value=False),
        ):
            resp = self.client.get("/admin/coaching/subscribers/capabilities")
        self.assertEqual(resp.status_code, 200)
        feats = resp.json()["features"]
        self.assertTrue(feats["list"])
        self.assertTrue(feats["grant"])
        self.assertTrue(feats["message_sms"])
        self.assertFalse(feats["message_email"])


class SubscriberActionTests(unittest.TestCase):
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

    def test_deactivate_sets_access_false(self):
        # update() populates _result echoing the patch, so the row "exists".
        resp = self.client.post(
            "/admin/coaching/subscribers/ent-1/access", json={"active": False}
        )
        self.assertEqual(resp.status_code, 200)
        self.assertFalse(resp.json()["access_active"])
        self.assertEqual(self.store["last_update"]["access_active"], False)
        self.assertEqual(self.store["last_update"]["status"], "canceled")

    def test_message_sms_requires_configuration(self):
        with patch(
            "app.routers.coaching_admin.twilio_sms.sms_configured", return_value=False
        ):
            resp = self.client.post(
                "/admin/coaching/subscribers/message",
                json={"entitlement_ids": ["e1"], "channel": "sms", "body": "hi"},
            )
        self.assertEqual(resp.status_code, 503)

    def test_message_rejects_bad_channel(self):
        resp = self.client.post(
            "/admin/coaching/subscribers/message",
            json={"entitlement_ids": ["e1"], "channel": "carrier-pigeon", "body": "hi"},
        )
        self.assertEqual(resp.status_code, 422)
