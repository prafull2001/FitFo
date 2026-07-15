from __future__ import annotations

import os
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app
from app.services import coaching_auth


class CoachPasswordHashTests(unittest.TestCase):
    def test_hash_then_verify_roundtrip(self):
        stored = coaching_auth.hash_password("hunter2pass")
        self.assertTrue(stored.startswith("pbkdf2:"))
        self.assertTrue(coaching_auth.verify_password("hunter2pass", stored))
        self.assertFalse(coaching_auth.verify_password("wrong", stored))
        self.assertFalse(coaching_auth.verify_password("hunter2pass", None))


class CoachTokenTests(unittest.TestCase):
    def setUp(self):
        self._prev = os.environ.get("COACHING_TOKEN_SECRET")
        os.environ["COACHING_TOKEN_SECRET"] = "test-secret"

    def tearDown(self):
        if self._prev is None:
            os.environ.pop("COACHING_TOKEN_SECRET", None)
        else:
            os.environ["COACHING_TOKEN_SECRET"] = self._prev

    def test_mint_then_verify(self):
        token = coaching_auth.mint_coach_token("11111111-1111-1111-1111-111111111111")
        self.assertEqual(
            coaching_auth.verify_coach_token(token),
            "11111111-1111-1111-1111-111111111111",
        )

    def test_tampered_token_rejected(self):
        token = coaching_auth.mint_coach_token("11111111-1111-1111-1111-111111111111")
        bad = token[:-1] + ("0" if token[-1] != "0" else "1")
        self.assertIsNone(coaching_auth.verify_coach_token(bad))
        self.assertIsNone(coaching_auth.verify_coach_token("garbage"))


class CoachLoginRouteTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)
        self._prev = os.environ.get("COACHING_TOKEN_SECRET")
        os.environ["COACHING_TOKEN_SECRET"] = "test-secret"

    def tearDown(self):
        if self._prev is None:
            os.environ.pop("COACHING_TOKEN_SECRET", None)
        else:
            os.environ["COACHING_TOKEN_SECRET"] = self._prev

    def test_login_success_returns_token(self):
        coach = {
            "id": "22222222-2222-2222-2222-222222222222",
            "name": "Jacob",
            "handle": "jacob",
            "brand_name": "JO",
            "email": "jacob@x.com",
        }
        with patch(
            "app.routers.coaching_public.coaching_auth.authenticate_coach",
            return_value=coach,
        ) as auth:
            resp = self.client.post(
                "/coaching/coach-login",
                json={"email": "jacob@x.com", "password": "secret123"},
            )
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["coach"]["id"], coach["id"])
        self.assertEqual(coaching_auth.verify_coach_token(body["token"]), coach["id"])
        auth.assert_called_once_with("jacob@x.com", "secret123")

    def test_login_by_username_field(self):
        coach = {
            "id": "22222222-2222-2222-2222-222222222222",
            "name": "Jesse",
            "handle": "jesse",
            "brand_name": "Jesse",
            "email": "jesse@x.com",
        }
        with patch(
            "app.routers.coaching_public.coaching_auth.authenticate_coach",
            return_value=coach,
        ) as auth:
            resp = self.client.post(
                "/coaching/coach-login",
                json={"username": "jesse", "password": "secret123"},
            )
        self.assertEqual(resp.status_code, 200)
        auth.assert_called_once_with("jesse", "secret123")

    def test_login_handle_in_email_field(self):
        coach = {
            "id": "22222222-2222-2222-2222-222222222222",
            "name": "Jesse",
            "handle": "jesse",
            "brand_name": "Jesse",
            "email": "jesse@x.com",
        }
        with patch(
            "app.routers.coaching_public.coaching_auth.authenticate_coach",
            return_value=coach,
        ) as auth:
            resp = self.client.post(
                "/coaching/coach-login",
                json={"email": "@jesse", "password": "secret123"},
            )
        self.assertEqual(resp.status_code, 200)
        auth.assert_called_once_with("@jesse", "secret123")

    def test_login_bad_credentials(self):
        with patch(
            "app.routers.coaching_public.coaching_auth.authenticate_coach",
            return_value=None,
        ):
            resp = self.client.post(
                "/coaching/coach-login",
                json={"email": "jacob@x.com", "password": "nope"},
            )
        self.assertEqual(resp.status_code, 401)
        self.assertEqual(resp.json()["detail"], "invalid_credentials")

    def test_me_cohort_accepts_coach_token(self):
        coach = {"id": "22222222-2222-2222-2222-222222222222", "handle": "jacob"}
        token = coaching_auth.mint_coach_token(coach["id"])
        with patch(
            "app.services.coaching_auth.coach_by_id", return_value=coach
        ), patch(
            "app.routers.coaching_coach.coaching_cohort.get_cohort_overview",
            return_value={"coach": coach, "clients": [], "stats": {}},
        ):
            resp = self.client.get(
                "/coaching/me-cohort", headers={"X-Coach-Token": token}
            )
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["coach"]["id"], coach["id"])


if __name__ == "__main__":
    unittest.main()
