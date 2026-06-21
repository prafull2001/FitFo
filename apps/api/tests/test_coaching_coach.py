from __future__ import annotations

import os
import unittest
from contextlib import ExitStack
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app


class _Result:
    def __init__(self, data):
        self.data = data


class _Query:
    """Fluent fake; ignores filters, returns the configured rows for the table."""

    def __init__(self, table, store):
        self.table = table
        self.store = store
        self._limit = None
        self._eq = []
        self._neq = []

    def select(self, *_a, **_k):
        return self

    # eq/neq are honored so passcode_hash lookups behave realistically;
    # other filters are no-ops (the backing tables are empty in tests).
    def eq(self, col, val):
        self._eq.append((col, val))
        return self

    def neq(self, col, val):
        self._neq.append((col, val))
        return self

    def gte(self, *_a, **_k):
        return self

    def lte(self, *_a, **_k):
        return self

    def in_(self, *_a, **_k):
        return self

    def or_(self, *_a, **_k):
        return self

    def is_(self, *_a, **_k):
        return self

    @property
    def not_(self):
        return self

    def order(self, *_a, **_k):
        return self

    def limit(self, n):
        self._limit = n
        return self

    def execute(self):
        rows = list(self.store.get(self.table, []))
        for col, val in self._eq:
            rows = [r for r in rows if r.get(col) == val]
        for col, val in self._neq:
            rows = [r for r in rows if r.get(col) != val]
        if self._limit is not None:
            rows = rows[: self._limit]
        return _Result(rows)


class _Supabase:
    def __init__(self, store):
        self.store = store

    def table(self, name):
        return _Query(name, self.store)


COACH = {"id": "coach-1", "handle": "jacob", "active": True}


def _patch(store):
    fake = _Supabase(store)
    stack = ExitStack()
    stack.enter_context(
        patch("app.services.coaching_auth.get_coaching_supabase", return_value=fake)
    )
    stack.enter_context(
        patch("app.services.coaching_cohort.get_coaching_supabase", return_value=fake)
    )
    stack.enter_context(
        patch("app.services.coaching_analytics.get_coaching_supabase", return_value=fake)
    )
    return stack


class CoachingCohortTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)
        self._prev = os.environ.get("COACH_PASSCODE")
        os.environ["COACH_PASSCODE"] = "secret"

    def tearDown(self):
        if self._prev is None:
            os.environ.pop("COACH_PASSCODE", None)
        else:
            os.environ["COACH_PASSCODE"] = self._prev

    def test_requires_passcode(self):
        with _patch({"coaching_coaches": [COACH]}):
            resp = self.client.get("/coaching/me-cohort")  # no header
        self.assertEqual(resp.status_code, 401)
        self.assertEqual(resp.json()["detail"], "unauthorized_coach")

    def test_wrong_passcode_rejected(self):
        with _patch({"coaching_coaches": [COACH]}):
            resp = self.client.get(
                "/coaching/me-cohort", headers={"X-Coach-Passcode": "nope"}
            )
        self.assertEqual(resp.status_code, 401)

    def test_overview_returns_coach_and_enriched_clients(self):
        store = {
            "coaching_coaches": [COACH],
            "coaching_clients": [
                {"id": "c1", "name": "Alex", "status": "active"},
                {"id": "c2", "name": "Sam", "status": "cancelled"},
            ],
        }
        with _patch(store):
            resp = self.client.get(
                "/coaching/me-cohort", headers={"X-Coach-Passcode": "secret"}
            )
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["coach"]["id"], "coach-1")
        self.assertEqual(len(body["clients"]), 2)
        # enrichment fields are present with safe defaults
        self.assertEqual(body["clients"][0]["workouts_this_week"], 0)
        self.assertIn("weekly_check_ins", body["clients"][0])
        self.assertEqual(body["stats"]["active_clients"], 1)
        # stable empty defaults for not-yet-ported sections
        self.assertEqual(body["community_queue"], [])

    def test_deep_dive_found(self):
        store = {
            "coaching_coaches": [COACH],
            "coaching_clients": [{"id": "c1", "name": "Alex", "status": "active"}],
        }
        with _patch(store):
            resp = self.client.get(
                "/coaching/me-cohort?client_id=c1",
                headers={"X-Coach-Passcode": "secret"},
            )
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["client"]["id"], "c1")
        self.assertIn("weight", body)
        self.assertIn("weekly_check_ins", body)

    def test_deep_dive_not_found(self):
        store = {"coaching_coaches": [COACH], "coaching_clients": []}
        with _patch(store):
            resp = self.client.get(
                "/coaching/me-cohort?client_id=missing",
                headers={"X-Coach-Passcode": "secret"},
            )
        self.assertEqual(resp.status_code, 404)


if __name__ == "__main__":
    unittest.main()
