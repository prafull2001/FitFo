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

    def range(self, start, end):
        self._range = (start, end)
        return self

    def execute(self):
        rows = list(self.store.get(self.table, []))
        for col, val in self._eq:
            rows = [r for r in rows if r.get(col) == val]
        for col, val in self._neq:
            rows = [r for r in rows if r.get(col) != val]
        if getattr(self, "_range", None) is not None:
            start, end = self._range
            rows = rows[start : end + 1]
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
        patch("app.services.coaching_db.get_coaching_supabase", return_value=fake)
    )
    stack.enter_context(
        patch("app.services.coaching_auth.get_coaching_supabase", return_value=fake)
    )
    stack.enter_context(
        patch("app.services.coaching_cohort.get_coaching_supabase", return_value=fake)
    )
    stack.enter_context(
        patch("app.services.coaching_analytics.get_coaching_supabase", return_value=fake)
    )
    stack.enter_context(
        patch("app.services.coaching_programs.get_coaching_supabase", return_value=fake)
    )
    return stack


class CoachingCohortTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)
        self._prev = os.environ.get("COACH_PASSCODE")
        os.environ["COACH_PASSCODE"] = "secret"
        import app.services.coaching_cohort as cohort

        cohort._jacob_nuno_coach_ids_cache = None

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

    def test_saves_growth_lead_texted_checkbox(self):
        saved = {
            "id": "lead-1",
            "kind": "live_rsvp",
            "notified_at": "2026-07-24T12:00:00+00:00",
        }
        with _patch({"coaching_coaches": [COACH]}), patch(
            "app.services.coaching_public.set_growth_lead_texted",
            return_value=saved,
        ) as save:
            resp = self.client.patch(
                "/coaching/me/growth/leads/lead-1/texted",
                headers={"X-Coach-Passcode": "secret"},
                json={"kind": "live_rsvp", "texted": True},
            )

        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json(), {"ok": True, **saved})
        save.assert_called_once_with(
            "coach-1",
            "lead-1",
            kind="live_rsvp",
            texted=True,
        )

    def test_growth_lead_texted_checkbox_returns_not_found_for_unowned_lead(self):
        with _patch({"coaching_coaches": [COACH]}), patch(
            "app.services.coaching_public.set_growth_lead_texted",
            return_value=None,
        ):
            resp = self.client.patch(
                "/coaching/me/growth/leads/other-lead/texted",
                headers={"X-Coach-Passcode": "secret"},
                json={"kind": "presale", "texted": True},
            )

        self.assertEqual(resp.status_code, 404)
        self.assertEqual(resp.json()["detail"], "Lead not found.")

    def test_overview_returns_coach_and_enriched_clients(self):
        store = {
            "coaching_coaches": [COACH],
            "coaching_clients": [
                {"id": "c1", "coach_id": "coach-1", "name": "Alex", "status": "active"},
                {"id": "c2", "coach_id": "coach-1", "name": "Sam", "status": "cancelled"},
            ],
        }
        with _patch(store):
            resp = self.client.get(
                "/coaching/me-cohort", headers={"X-Coach-Passcode": "secret"}
            )
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["coach"]["id"], "coach-1")
        # Cancelled clients are excluded from the roster view.
        self.assertEqual(len(body["clients"]), 1)
        self.assertEqual(body["clients"][0]["name"], "Alex")
        # enrichment fields are present with safe defaults
        self.assertEqual(body["clients"][0]["workouts_this_week"], 0)
        self.assertIn("weekly_check_ins", body["clients"][0])
        self.assertEqual(body["stats"]["active_clients"], 1)
        # stable empty defaults for not-yet-ported sections
        self.assertEqual(body["community_queue"], [])

    def test_deep_dive_found(self):
        store = {
            "coaching_coaches": [COACH],
            "coaching_clients": [
                {"id": "c1", "coach_id": "coach-1", "name": "Alex", "status": "active"}
            ],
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

    def test_deep_dive_includes_hub_weekly_checkins(self):
        store = {
            "coaching_coaches": [COACH],
            "coaching_clients": [
                {"id": "c1", "coach_id": "coach-1", "name": "Rohan", "status": "active"}
            ],
            "coaching_checkins": [
                {
                    "id": "chk-1",
                    "client_id": "c1",
                    "coach_id": "coach-1",
                    "weight": 182,
                    "notes": "Kk",
                    "photo_urls": ["https://example.com/progress.jpg"],
                    "week_start_date": "2026-06-23",
                    "submitted_at": "2026-06-28T22:57:00+00:00",
                }
            ],
        }
        with _patch(store):
            resp = self.client.get(
                "/coaching/me-cohort?client_id=c1",
                headers={"X-Coach-Passcode": "secret"},
            )
        self.assertEqual(resp.status_code, 200)
        weekly = resp.json()["weekly_check_ins"]
        self.assertEqual(len(weekly), 1)
        self.assertEqual(weekly[0]["weight_lbs"], 182.0)
        self.assertEqual(weekly[0]["notes"], "Kk")
        self.assertEqual(weekly[0]["week_start"], "2026-06-23")

    def test_deep_dive_merges_sibling_client_checkins(self):
        store = {
            "coaching_coaches": [
                COACH,
                {"id": "coach-2", "handle": "nunoliftz", "name": "Nuno", "active": True},
            ],
            "coaching_clients": [
                {
                    "id": "c1",
                    "coach_id": "coach-1",
                    "name": "Rohan",
                    "email": "rohan@example.com",
                    "status": "active",
                },
                {
                    "id": "c2",
                    "coach_id": "coach-2",
                    "name": "Rohan",
                    "email": "rohan@example.com",
                    "status": "active",
                },
            ],
            "coaching_checkins": [
                {
                    "id": "chk-1",
                    "client_id": "c2",
                    "coach_id": "coach-2",
                    "weight": 182,
                    "notes": "Week 1",
                    "photo_urls": [],
                    "week_start_date": "2026-06-23",
                    "submitted_at": "2026-06-28T22:57:00+00:00",
                }
            ],
        }
        with _patch(store):
            resp = self.client.get(
                "/coaching/me-cohort?client_id=c1",
                headers={"X-Coach-Passcode": "secret"},
            )
        self.assertEqual(resp.status_code, 200)
        weekly = resp.json()["weekly_check_ins"]
        self.assertEqual(len(weekly), 1)
        self.assertEqual(weekly[0]["weight_lbs"], 182.0)

    def test_deep_dive_includes_account_and_coaching_onboarding(self):
        store = {
            "coaching_coaches": [COACH],
            "coaching_clients": [
                {
                    "id": "c1",
                    "coach_id": "coach-1",
                    "profile_id": "profile-1",
                    "name": "Alex",
                    "status": "active",
                }
            ],
            "coaching_intake_responses": [
                {
                    "id": "intake-1",
                    "client_id": "c1",
                    "primary_goal": "muscle",
                    "equipment": ["full_gym"],
                    "time_per_session": 45,
                    "experience_level": "intermediate",
                    "injuries": "Avoid deep knee flexion.",
                    "food_restrictions": ["vegetarian"],
                    "motivation": "Feel strong and confident.",
                    "extra": {
                        "goal_timeframe": "3_6_months",
                        "training_days": ["mon", "wed", "fri"],
                        "nutrition_support": "nutrition_plan",
                        "extra_notes": "Prefers morning workouts.",
                    },
                    "completed_at": "2026-06-24T12:00:00+00:00",
                }
            ],
        }
        profile = {"id": "profile-1", "full_name": "Alex Athlete"}
        onboarding = {
            "user_id": "profile-1",
            "age": 29,
            "birth_date": "1997-01-10",
            "goals": ["build_muscle"],
            "available_equipment": ["barbell", "dumbbell"],
            "height_inches": 70,
            "weight_lbs": 180,
        }
        with _patch(store), patch(
            "app.services.coaching_cohort.supabase_db.get_profile_by_id",
            return_value=profile,
        ), patch(
            "app.services.coaching_cohort.supabase_db.get_profile_onboarding",
            return_value=onboarding,
        ), patch(
            "app.services.coaching_cohort.supabase_db.list_body_weight_entries",
            return_value=[],
        ), patch(
            "app.services.coaching_cohort.supabase_db.list_completed_workouts",
            return_value=[],
        ), patch(
            "app.services.coaching_cohort.supabase_db.fetch_lift_set_logs_latest_snapshot",
            return_value=[],
        ):
            resp = self.client.get(
                "/coaching/me-cohort?client_id=c1",
                headers={"X-Coach-Passcode": "secret"},
            )

        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["mobile"]["onboarding"]["age"], 29)
        self.assertEqual(body["mobile"]["onboarding"]["birth_date"], "1997-01-10")
        self.assertEqual(
            body["mobile"]["onboarding"]["available_equipment"], ["barbell", "dumbbell"]
        )
        self.assertEqual(body["intake"]["extra"]["training_days"], ["mon", "wed", "fri"])
        self.assertEqual(body["intake"]["injuries"], "Avoid deep knee flexion.")


if __name__ == "__main__":
    unittest.main()
