"""Tests for the client daily coaching dashboard aggregator (P0 Slice 1)."""

from __future__ import annotations

import unittest
from datetime import date
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app
from app.routers.deps import require_profile_id
from app.services import coaching_daily_dashboard as dash
from tests.coaching_fakes import FakeSupabase

# Wednesday — ISO weekday 3 (Mon=0 → our helper uses Mon=1)
TODAY = date(2026, 7, 15)


PROGRAM = {
    "id": "prog-1",
    "name": "Strength Block",
    "weeks": [
        {
            "theme": "Accumulate",
            "workouts": [
                {
                    "day": 1,
                    "name": "Upper A",
                    "exercises": [{"name": "Bench"}],
                },
                {
                    "day": 3,
                    "name": "Lower A",
                    "exercises": [{"name": "Squat"}],
                },
                {"day": 4, "name": "Rest", "exercises": []},
                {
                    "day": 5,
                    "name": "Upper B",
                    "exercises": [{"name": "Row"}],
                },
            ],
        }
    ],
}


class ResolveTodayWorkoutTests(unittest.TestCase):
    def test_matches_calendar_weekday(self):
        out = dash.resolve_today_workout(PROGRAM, 1, [], today=TODAY)
        self.assertEqual(out["state"], "ready")
        self.assertEqual(out["workout"]["name"], "Lower A")
        self.assertEqual(out["day"], 3)
        self.assertEqual(out["phase"], "Accumulate")

    def test_completed_when_session_logged(self):
        sessions = [
            {
                "id": "s1",
                "day": 3,
                "completed_at": "2026-07-15T12:00:00Z",
                "notes": '{"week": 1, "day": 3, "name": "Lower A"}',
            }
        ]
        out = dash.resolve_today_workout(PROGRAM, 1, sessions, today=TODAY)
        self.assertEqual(out["state"], "completed")
        self.assertEqual(out["session_id"], "s1")

    def test_completed_via_brand_prefixed_session_name(self):
        """FitFo library titles like 'Fitfo Lower A' still mark the plan day done."""
        sessions = [
            {
                "id": "s-lib",
                "day": None,
                "completed_at": "2026-07-15T12:00:00Z",
                "notes": '{"week": 1, "name": "Fitfo Lower A"}',
            }
        ]
        out = dash.resolve_today_workout(PROGRAM, 1, sessions, today=TODAY)
        self.assertEqual(out["state"], "completed")
        self.assertEqual(out["session_id"], "s-lib")

    def test_rest_day(self):
        thursday = date(2026, 7, 16)  # day 4 in program
        out = dash.resolve_today_workout(PROGRAM, 1, [], today=thursday)
        self.assertEqual(out["state"], "rest")
        self.assertEqual(out["reason"], "rest_day")

    def test_unavailable_without_program(self):
        out = dash.resolve_today_workout(None, None, [], today=TODAY)
        self.assertEqual(out["state"], "unavailable")

    def test_uses_assigned_weekday_not_day_index(self):
        """Day 1/2 labels are training order; weekday picks drive 'Do this now'."""
        monday = date(2026, 7, 20)  # Mon
        program = {
            "id": "prog-ppl",
            "weeks": [
                {
                    "theme": "Week 1",
                    "workouts": [
                        {
                            "day": 1,
                            "weekday": 1,  # Tue
                            "name": "Push A",
                            "exercises": [{"name": "Bench"}],
                        },
                        {
                            "day": 2,
                            "weekday": 0,  # Mon
                            "name": "Pull A",
                            "exercises": [{"name": "Row"}],
                        },
                        {
                            "day": 3,
                            "weekday": 2,  # Wed
                            "name": "Legs A",
                            "exercises": [{"name": "Squat"}],
                        },
                    ],
                }
            ],
        }
        out = dash.resolve_today_workout(program, 1, [], today=monday)
        self.assertEqual(out["state"], "ready")
        self.assertEqual(out["workout"]["name"], "Pull A")
        self.assertEqual(out["day"], 2)

    def test_scheduled_day_overrides_stale_weekday_meta(self):
        monday = date(2026, 7, 20)
        program = {
            "id": "prog-ppl",
            "weeks": [
                {
                    "workouts": [
                        {
                            "day": 1,
                            "weekday": 0,
                            "name": "Push A",
                            "exercises": [{"name": "Bench"}],
                        },
                        {
                            "day": 2,
                            "weekday": 1,
                            "name": "Pull A",
                            "exercises": [{"name": "Row"}],
                        },
                    ],
                }
            ],
        }
        # Calendar says Pull (Day 2) is today even if program weekday still says Push.
        out = dash.resolve_today_workout(
            program, 1, [], today=monday, scheduled_day=2
        )
        self.assertEqual(out["workout"]["name"], "Pull A")
        self.assertEqual(out["day"], 2)

    def test_off_day_is_rest_not_next_incomplete_lift(self):
        monday = date(2026, 7, 20)
        program = {
            "id": "prog-ppl",
            "weeks": [
                {
                    "workouts": [
                        {
                            "day": 1,
                            "weekday": 6,  # Sun
                            "name": "Push A",
                            "exercises": [{"name": "Bench"}],
                        },
                        {
                            "day": 2,
                            "weekday": 1,  # Tue
                            "name": "Pull A",
                            "exercises": [{"name": "Row"}],
                        },
                    ],
                }
            ],
        }
        out = dash.resolve_today_workout(program, 1, [], today=monday)
        self.assertEqual(out["state"], "rest")
        self.assertEqual(out["kind"], "recovery")
        self.assertIsNone(out["workout"])

    def test_swim_session_ready_via_mon_fri_packing(self):
        friday = date(2026, 7, 31)
        program = {
            "id": "swim-1",
            "name": "Swim block",
            "sport": "swim",
            "start_date": "2026-07-31",
            "weeks": [
                {
                    "label": "Build 1",
                    "workouts": [
                        {
                            "day": 1,
                            "name": "Technique + aerobic",
                            "kind": "swim",
                            "exercises": [],
                            "swim": {
                                "version": 1,
                                "unit": "yd",
                                "total_distance": 1800,
                                "estimated_minutes": 50,
                                "blocks": [
                                    {
                                        "kind": "main",
                                        "label": "Main",
                                        "text": "8x50",
                                        "distance": 400,
                                    }
                                ],
                            },
                        }
                    ],
                }
            ],
        }
        out = dash.resolve_today_workout(program, 1, [], today=friday)
        self.assertEqual(out["state"], "ready")
        self.assertEqual(out["kind"], "swim")
        self.assertEqual(out["workout"]["name"], "Technique + aerobic")
        self.assertEqual(out["workout"]["swim"]["total_distance"], 1800)


class EnrichTodayFocusTests(unittest.TestCase):
    def test_cardio_ready_on_lift_off_day(self):
        monday = date(2026, 7, 20)
        program = {
            "weeks": [
                {
                    "workouts": [
                        {
                            "day": 1,
                            "weekday": 1,
                            "name": "Pull A",
                            "exercises": [{"name": "Row"}],
                        }
                    ],
                    "cardio": [
                        {
                            "id": "c1",
                            "weekday": 0,
                            "modality": "Treadmil",
                            "duration_min": 20,
                        }
                    ],
                }
            ],
        }
        base = dash.resolve_today_workout(program, 1, [], today=monday)
        with patch.object(dash, "_cardio_logged_today", return_value=False):
            out = dash.enrich_today_focus(
                base,
                program=program,
                current_week=1,
                client_id="client-1",
                today=monday,
            )
        self.assertEqual(out["state"], "ready")
        self.assertEqual(out["kind"], "cardio")
        self.assertEqual(out["workout"]["name"], "Treadmil")
        self.assertEqual(out["cardio"]["id"], "c1")

    def test_recovery_after_cardio_done(self):
        monday = date(2026, 7, 20)
        program = {
            "weeks": [
                {
                    "workouts": [
                        {
                            "day": 1,
                            "weekday": 1,
                            "name": "Pull A",
                            "exercises": [{"name": "Row"}],
                        }
                    ],
                    "cardio": [
                        {
                            "id": "c1",
                            "weekday": 0,
                            "modality": "Treadmil",
                            "duration_min": 20,
                        }
                    ],
                }
            ],
        }
        base = dash.resolve_today_workout(program, 1, [], today=monday)
        with patch.object(dash, "_cardio_logged_today", return_value=True):
            out = dash.enrich_today_focus(
                base,
                program=program,
                current_week=1,
                client_id="client-1",
                today=monday,
            )
        self.assertEqual(out["state"], "rest")
        self.assertEqual(out["kind"], "recovery")
        self.assertEqual(out["reason"], "cardio_done")


class DailyTargetsTests(unittest.TestCase):
    def test_builds_progress_and_on_track(self):
        nutrition = {
            "targets": {
                "calories": 2000,
                "protein_g": 160,
                "steps": 10000,
                "water_oz": 128,
            },
            "today": {
                "totals": {"calories": 1800, "protein_g": 150},
                "steps": 5000,
                "water_oz": 64,
                "logs": [{"id": "1"}],
            },
        }
        out = dash.build_daily_targets(nutrition)
        self.assertTrue(out["available"])
        by_key = {row["key"]: row for row in out["items"]}
        self.assertTrue(by_key["calories"]["on_track"])
        self.assertTrue(by_key["protein"]["on_track"])
        self.assertFalse(by_key["steps"]["on_track"])
        self.assertNotIn("cardio", by_key)

    def test_omits_cardio_without_target(self):
        out = dash.build_daily_targets(
            {
                "targets": {"calories": 2000},
                "today": {"totals": {"calories": 0}, "logs": []},
            }
        )
        self.assertEqual([i["key"] for i in out["items"]], ["calories"])


class NextActionTests(unittest.TestCase):
    def test_start_workout_wins(self):
        action = dash.resolve_next_action(
            today_workout={"state": "ready", "workout": {"name": "Lower A"}},
            daily_targets={"available": True, "items": []},
            checkin_status={"submitted_this_week": False, "can_submit_new": True},
            plan_building=False,
            has_food_logs=False,
        )
        self.assertEqual(action["key"], "start_workout")

    def test_start_cardio_wins(self):
        action = dash.resolve_next_action(
            today_workout={
                "state": "ready",
                "kind": "cardio",
                "workout": {"name": "Treadmil"},
                "cardio": {"modality": "Treadmil", "duration_min": 20},
            },
            daily_targets={"available": True, "items": []},
            checkin_status=None,
            plan_building=False,
            has_food_logs=False,
        )
        self.assertEqual(action["key"], "start_cardio")
        self.assertEqual(action["label"], "Start cardio")

    def test_protein_then_meal_then_checkin(self):
        action = dash.resolve_next_action(
            today_workout={"state": "completed", "workout": {"name": "Lower A"}},
            daily_targets={
                "available": True,
                "items": [
                    {
                        "key": "protein",
                        "current": 40,
                        "target": 160,
                        "unit": "g",
                        "progress": 0.25,
                        "on_track": False,
                    }
                ],
            },
            checkin_status=None,
            plan_building=False,
            has_food_logs=True,
        )
        self.assertEqual(action["key"], "finish_protein")

        action = dash.resolve_next_action(
            today_workout={"state": "rest"},
            daily_targets={"available": True, "items": []},
            checkin_status={"submitted_this_week": False, "can_submit_new": True},
            plan_building=False,
            has_food_logs=False,
        )
        self.assertEqual(action["key"], "log_meal")

        action = dash.resolve_next_action(
            today_workout={"state": "completed"},
            daily_targets={"available": True, "items": []},
            checkin_status={
                "submitted_this_week": False,
                "can_submit_new": True,
                "frequency_label": "Weekly",
            },
            plan_building=False,
            has_food_logs=True,
        )
        self.assertEqual(action["key"], "complete_checkin")


class WeeklyProgressTests(unittest.TestCase):
    def test_workout_counts_and_weight_trend(self):
        sessions = [
            {
                "id": "s1",
                "day": 1,
                "completed_at": "2026-07-13T12:00:00Z",
                "notes": '{"week": 1, "day": 1}',
            }
        ]
        out = dash.build_weekly_progress(
            program=PROGRAM,
            current_week=1,
            sessions=sessions,
            nutrition_days=[
                {
                    "targets": {"calories": 2000, "protein_g": 160},
                    "totals": {"calories": 1900, "protein_g": 150},
                    "steps": 8000,
                }
            ],
            weight_logs=[
                {"date": "2026-07-15", "weight_lbs": 180},
                {"date": "2026-07-08", "weight_lbs": 182},
            ],
            checkin_status={"submitted_this_week": False, "can_submit_new": True, "days_left": 3},
        )
        self.assertEqual(out["workouts"]["planned"], 3)
        self.assertEqual(out["workouts"]["completed"], 1)
        self.assertEqual(out["latest_weight_lbs"], 180)
        self.assertEqual(out["weight_trend"]["direction"], "down")
        self.assertTrue(out["checkin"]["due"])


class DailyDashboardRouteTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)
        app.dependency_overrides[require_profile_id] = lambda: "prof-1"

    def tearDown(self):
        app.dependency_overrides.pop(require_profile_id, None)

    def test_not_linked(self):
        with patch(
            "app.services.coaching_daily_dashboard.coaching_client.ensure_client_for_profile",
            return_value=None,
        ):
            res = self.client.get("/coaching/client/daily-dashboard")
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertFalse(body["linked"])
        self.assertEqual(body["reason"], "not_linked")

    def test_happy_path_composes_sections(self):
        db = FakeSupabase(
            {
                "coaching_workout_sessions": [],
                "coaching_nutrition_targets": [
                    {
                        "client_id": "client-1",
                        "calories": 2000,
                        "protein_g": 160,
                        "steps": 10000,
                        "water_oz": 128,
                    }
                ],
                "coaching_nutrition_logs": [],
                "coaching_steps_logs": [],
                "coaching_weight_logs": [{"date": "2026-07-14", "weight_lbs": 181, "client_id": "client-1"}],
                "coaching_intake_responses": [
                    {
                        "client_id": "client-1",
                        "primary_goal": "Build muscle",
                        "completed_at": "2026-06-01T00:00:00Z",
                    }
                ],
                "coaching_chat_messages": [],
                "coaching_clients": [{"id": "client-1", "check_in_interval_days": 7}],
                "coaching_entitlements": [
                    {
                        "id": "ent-1",
                        "profile_id": "prof-1",
                        "coach_id": "coach-1",
                        "client_id": "client-1",
                        "access_active": True,
                    }
                ],
                "coaching_checkins": [],
            }
        )

        nutrition = {
            "targets": {
                "calories": 2000,
                "protein_g": 160,
                "steps": 10000,
                "water_oz": 128,
            },
            "today": {
                "date": TODAY.isoformat(),
                "totals": {"calories": 400, "protein_g": 30},
                "logs": [],
                "water_oz": 16,
                "steps": 2000,
            },
        }

        patches = [
            patch(
                "app.services.coaching_daily_dashboard.coaching_client.ensure_client_for_profile",
                return_value={"id": "client-1", "coach_id": "coach-1"},
            ),
            patch(
                "app.services.coaching_daily_dashboard.coaching_client._client_visible_program",
                return_value=PROGRAM,
            ),
            patch(
                "app.services.coaching_daily_dashboard.coaching_client._current_week",
                return_value=1,
            ),
            patch(
                "app.services.coaching_daily_dashboard.coaching_client._coach_public",
                return_value={"id": "coach-1", "name": "Coach A"},
            ),
            patch(
                "app.services.coaching_daily_dashboard.get_coaching_supabase",
                return_value=db,
            ),
            patch(
                "app.services.coaching_checkins.get_coaching_supabase",
                return_value=db,
            ),
            patch(
                "app.services.coaching_entitlements.get_coaching_supabase",
                return_value=db,
            ),
            patch(
                "app.services.coaching_nutrition_service.get_client_nutrition",
                return_value=nutrition,
            ),
            patch(
                "app.services.coaching_plan_delivery.get_plan_delivery",
                return_value={"status": "ready"},
            ),
            patch(
                "app.services.coaching_daily_dashboard.supabase_db.list_scheduled_workouts",
                return_value=[],
            ),
            patch(
                "app.services.coaching_daily_dashboard._today",
                return_value=TODAY,
            ),
        ]
        for p in patches:
            p.start()
        try:
            res = self.client.get("/coaching/client/daily-dashboard")
        finally:
            for p in patches:
                p.stop()

        self.assertEqual(res.status_code, 200, res.text)
        body = res.json()
        self.assertTrue(body["available"])
        self.assertEqual(body["header"]["primary_goal"], "Build muscle")
        self.assertEqual(body["header"]["program_name"], "Strength Block")
        self.assertEqual(body["today_workout"]["state"], "ready")
        self.assertEqual(body["next_action"]["key"], "start_workout")
        self.assertTrue(body["daily_targets"]["available"])
        self.assertEqual(body["weekly_progress"]["workouts"]["planned"], 3)


class GateTodayWorkoutToScheduleTests(unittest.TestCase):
    def test_calendar_locks_false_ready_until_booked_day(self):
        monday = date(2026, 7, 20)
        program = {
            "id": "prog-1",
            "weeks": [
                {
                    "theme": "Week 1",
                    "workouts": [
                        {
                            "day": 1,
                            "name": "Upper A",
                            "exercises": [{"name": "Bench"}],
                        },
                        {
                            "day": 2,
                            "name": "Lower A",
                            "exercises": [{"name": "Squat"}],
                        },
                    ],
                }
            ],
        }
        # Legacy day→weekday would mark Lower A ready on Tuesday (day 2).
        tuesday = date(2026, 7, 21)
        ready = dash.resolve_today_workout(program, 1, [], today=tuesday)
        self.assertEqual(ready["state"], "ready")
        self.assertEqual(ready["workout"]["name"], "Lower A")

        with patch.object(
            dash.supabase_db,
            "list_scheduled_workouts",
            return_value=[
                {
                    "badge_label": "Coaching",
                    "status": "scheduled",
                    "scheduled_for": "2026-07-20",
                    "meta_right": "Week 1 · Day 1",
                },
                {
                    "badge_label": "Coaching",
                    "status": "scheduled",
                    "scheduled_for": "2026-07-23",
                    "meta_right": "Week 1 · Day 2",
                },
            ],
        ):
            gated = dash.gate_today_workout_to_schedule(
                ready,
                profile_id="prof-1",
                program=program,
                current_week=1,
                sessions=[],
                today=tuesday,
            )
        self.assertEqual(gated["state"], "locked")
        self.assertEqual(gated["available_on"], "2026-07-23")
        self.assertEqual(gated["workout"]["name"], "Lower A")

    def test_locked_next_action_opens_plan(self):
        action = dash.resolve_next_action(
            today_workout={
                "state": "locked",
                "available_on": "2026-07-23",
                "workout": {"name": "Lower A"},
            },
            daily_targets={"available": True, "items": []},
            checkin_status={"submitted_this_week": True},
            plan_building=False,
            has_food_logs=True,
        )
        self.assertEqual(action["key"], "open_plan")


if __name__ == "__main__":
    unittest.main()
