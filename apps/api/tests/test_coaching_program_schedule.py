"""Tests for coaching program calendar sync (idempotency + rest-day placement).

Regression coverage for the reported bug where rescheduling a coaching workout
surfaced a duplicate muscle group on the "rest" day: coaching calendar sync was
non-idempotent (it appended a fresh set of scheduled_workouts rows on every
re-sync, stacking duplicates on the same dates) and it packed every training
session onto consecutive Mon-Fri dates, discarding the program's intended
rest-day spacing.
"""

from __future__ import annotations

import unittest
from contextlib import contextmanager
from unittest import mock

from app.services import coaching_program_schedule as sched


def _exercise(name: str = "Back Squat") -> dict:
    return {"name": name, "sets": 3, "reps": 8, "notes": None}


def _program(*, start_date: str = "2026-07-13") -> dict:
    """Single-week program: Legs (Mon), Arms & Shoulders (Wed), Chest (Fri)."""
    return {
        "id": "prog-1",
        "name": "Test Program",
        "start_date": start_date,
        "weeks": [
            {
                "week": 1,
                "workouts": [
                    {"day": 1, "weekday": 0, "name": "Legs", "exercises": [_exercise("Back Squat")]},
                    {"day": 2, "weekday": 2, "name": "Arms & Shoulders", "exercises": [_exercise("Overhead Press")]},
                    {"day": 3, "weekday": 4, "name": "Chest", "exercises": [_exercise("Bench Press")]},
                ],
            }
        ],
    }


class _FakeCalendar:
    """In-memory stand-in for the scheduled_workouts table."""

    def __init__(self) -> None:
        self.rows: list[dict] = []
        self._next_id = 0

    def create_scheduled_workout(self, user_id, **kwargs):
        self._next_id += 1
        row = {
            "id": f"row-{self._next_id}",
            "user_id": user_id,
            "status": "scheduled",
            **kwargs,
        }
        self.rows.append(row)
        return row

    def list_scheduled_workouts(self, user_id, *, start_date=None, end_date=None):
        out = []
        for row in self.rows:
            if row["user_id"] != user_id:
                continue
            if start_date is not None and row["scheduled_for"] < start_date:
                continue
            if end_date is not None and row["scheduled_for"] > end_date:
                continue
            out.append(dict(row))
        return out

    def update_scheduled_workout(self, scheduled_workout_id, *, user_id, fields):
        for row in self.rows:
            if row["id"] == scheduled_workout_id and row["user_id"] == user_id:
                row.update(fields)
                return dict(row)
        raise RuntimeError("Scheduled workout not found")

    def scheduled_rows(self):
        return [r for r in self.rows if r["status"] == "scheduled"]

    @contextmanager
    def patch(self):
        self.persisted_weeks = None

        def _update_program(program_id, patch):
            self.persisted_weeks = patch.get("weeks")
            return {"id": program_id, **patch}

        with mock.patch.multiple(
            sched.supabase_db,
            create_scheduled_workout=self.create_scheduled_workout,
            list_scheduled_workouts=self.list_scheduled_workouts,
            update_scheduled_workout=self.update_scheduled_workout,
        ), mock.patch.object(
            sched.coaching_programs, "update_program", side_effect=_update_program
        ):
            yield


class RestDayPlacementTests(unittest.TestCase):
    def test_workouts_land_on_their_intended_weekdays(self):
        cal = _FakeCalendar()
        with cal.patch():
            sched.schedule_program_week(profile_id="p1", program=_program(), week_number=1)

        by_title = {r["title"]: r["scheduled_for"] for r in cal.scheduled_rows()}
        # start_date 2026-07-13 is a Monday; Wed = 07-15, Fri = 07-17.
        self.assertEqual(by_title.get("Legs"), "2026-07-13")
        self.assertEqual(by_title.get("Arms & Shoulders"), "2026-07-15")
        self.assertEqual(by_title.get("Chest"), "2026-07-17")

    def test_rest_days_are_gaps_not_consecutive_packing(self):
        cal = _FakeCalendar()
        with cal.patch():
            sched.schedule_program_week(profile_id="p1", program=_program(), week_number=1)

        dates = sorted(r["scheduled_for"] for r in cal.scheduled_rows())
        # Must NOT be packed onto consecutive Mon/Tue/Wed.
        self.assertNotEqual(dates, ["2026-07-13", "2026-07-14", "2026-07-15"])
        self.assertEqual(dates, ["2026-07-13", "2026-07-15", "2026-07-17"])


class IdempotencyTests(unittest.TestCase):
    def test_resync_replaces_rows_instead_of_stacking(self):
        cal = _FakeCalendar()
        with cal.patch():
            sched.schedule_program_week(profile_id="p1", program=_program(), week_number=1)
            sched.schedule_program_week(profile_id="p1", program=_program(), week_number=1)

        scheduled = cal.scheduled_rows()
        # Exactly one scheduled workout per training day, never two on the same date.
        self.assertEqual(len(scheduled), 3)
        dates = [r["scheduled_for"] for r in scheduled]
        self.assertEqual(len(dates), len(set(dates)))

    def test_resync_only_touches_its_own_week(self):
        cal = _FakeCalendar()
        # Pre-existing week 2 row that must survive a week 1 re-sync.
        cal.rows.append(
            {
                "id": "wk2",
                "user_id": "p1",
                "status": "scheduled",
                "scheduled_for": "2026-07-20",
                "title": "Week 2 Legs",
                "badge_label": "Coaching",
                "meta_right": "Week 2 · Day 1",
            }
        )
        with cal.patch():
            sched.schedule_program_week(profile_id="p1", program=_program(), week_number=1)

        titles = {r["title"] for r in cal.scheduled_rows()}
        self.assertIn("Week 2 Legs", titles)


class ExplicitAssignmentTests(unittest.TestCase):
    def test_assignments_place_on_absolute_weekdays(self):
        cal = _FakeCalendar()
        assignments = [
            {"day": 1, "weekday": 0},  # Mon
            {"day": 2, "weekday": 3},  # Thu
            {"day": 3, "weekday": 5},  # Sat
        ]
        with cal.patch():
            sched.schedule_program_week(
                profile_id="p1",
                program=_program(),
                week_number=1,
                assignments=assignments,
            )

        by_title = {r["title"]: r["scheduled_for"] for r in cal.scheduled_rows()}
        self.assertEqual(by_title.get("Legs"), "2026-07-13")
        self.assertEqual(by_title.get("Arms & Shoulders"), "2026-07-16")
        self.assertEqual(by_title.get("Chest"), "2026-07-18")
        # Athlete picks are written onto the program JSON for Hub "Do this now".
        self.assertIsNotNone(cal.persisted_weeks)
        by_name = {
            w["name"]: w["weekday"] for w in cal.persisted_weeks[0]["workouts"]
        }
        self.assertEqual(by_name["Legs"], 0)
        self.assertEqual(by_name["Arms & Shoulders"], 3)
        self.assertEqual(by_name["Chest"], 5)

    def test_single_and_six_day_assignment_counts(self):
        one = {
            "id": "p",
            "name": "One",
            "start_date": "2026-07-13",
            "weeks": [
                {
                    "week": 1,
                    "workouts": [
                        {
                            "day": 1,
                            "name": "Full Body",
                            "exercises": [_exercise()],
                        }
                    ],
                }
            ],
        }
        cal = _FakeCalendar()
        with cal.patch():
            sched.schedule_program_week(
                profile_id="p1",
                program=one,
                week_number=1,
                assignments=[{"day": 1, "weekday": 2}],
            )
        self.assertEqual(cal.scheduled_rows()[0]["scheduled_for"], "2026-07-15")

        six_workouts = [
            {
                "day": i + 1,
                "name": f"Day {i + 1}",
                "exercises": [_exercise(f"Ex {i}")],
            }
            for i in range(6)
        ]
        six = {
            "id": "p6",
            "name": "Six",
            "start_date": "2026-07-13",
            "weeks": [{"week": 1, "workouts": six_workouts}],
        }
        assignments = [{"day": i + 1, "weekday": i} for i in range(6)]
        cal2 = _FakeCalendar()
        with cal2.patch():
            sched.schedule_program_week(
                profile_id="p1",
                program=six,
                week_number=1,
                assignments=assignments,
            )
        self.assertEqual(len(cal2.scheduled_rows()), 6)

    def test_duplicate_weekday_rejected(self):
        with self.assertRaises(ValueError):
            sched.resolve_assignment_weekdays(
                [
                    {"day": 1, "exercises": [_exercise()]},
                    {"day": 2, "exercises": [_exercise()]},
                ],
                [
                    {"day": 1, "weekday": 0},
                    {"day": 2, "weekday": 0},
                ],
            )

    def test_wrong_count_rejected(self):
        with self.assertRaises(ValueError):
            sched.resolve_assignment_weekdays(
                [{"day": 1, "exercises": [_exercise()]}],
                [
                    {"day": 1, "weekday": 0},
                    {"day": 2, "weekday": 1},
                ],
            )

    def test_edit_replaces_prior_rows(self):
        cal = _FakeCalendar()
        with cal.patch():
            sched.schedule_program_week(
                profile_id="p1",
                program=_program(),
                week_number=1,
                assignments=[
                    {"day": 1, "weekday": 0},
                    {"day": 2, "weekday": 2},
                    {"day": 3, "weekday": 4},
                ],
            )
            sched.schedule_program_week(
                profile_id="p1",
                program=_program(),
                week_number=1,
                assignments=[
                    {"day": 1, "weekday": 1},
                    {"day": 2, "weekday": 3},
                    {"day": 3, "weekday": 5},
                ],
            )
        scheduled = cal.scheduled_rows()
        self.assertEqual(len(scheduled), 3)
        dates = sorted(r["scheduled_for"] for r in scheduled)
        self.assertEqual(dates, ["2026-07-14", "2026-07-16", "2026-07-18"])

    def test_omit_assignments_keeps_legacy_placement(self):
        cal = _FakeCalendar()
        with cal.patch():
            sched.schedule_program_week(profile_id="p1", program=_program(), week_number=1)
        dates = sorted(r["scheduled_for"] for r in cal.scheduled_rows())
        self.assertEqual(dates, ["2026-07-13", "2026-07-15", "2026-07-17"])


class SwimScheduleTests(unittest.TestCase):
    def test_swim_sessions_with_empty_exercises_are_scheduled(self):
        program = {
            "id": "swim-1",
            "name": "Swim block",
            "sport": "swim",
            "start_date": "2026-07-31",  # Friday
            "weeks": [
                {
                    "week": 1,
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
                        },
                        {
                            "day": 2,
                            "name": "Endurance",
                            "kind": "swim",
                            "exercises": [],
                            "swim": {
                                "version": 1,
                                "unit": "yd",
                                "total_distance": 2200,
                                "estimated_minutes": 60,
                                "blocks": [
                                    {
                                        "kind": "main",
                                        "label": "Main",
                                        "text": "10x100",
                                        "distance": 1000,
                                    }
                                ],
                            },
                        },
                    ],
                }
            ],
        }
        cal = _FakeCalendar()
        with cal.patch():
            sched.schedule_program_week(profile_id="p1", program=program, week_number=1)

        rows = cal.scheduled_rows()
        self.assertEqual(len(rows), 2)
        by_title = {r["title"]: r for r in rows}
        self.assertEqual(by_title["Technique + aerobic"]["scheduled_for"], "2026-07-31")
        self.assertEqual(by_title["Endurance"]["scheduled_for"], "2026-08-03")
        self.assertIn("1,800 yd", by_title["Technique + aerobic"]["meta_left"])
        self.assertEqual(by_title["Technique + aerobic"]["workout_plan"]["workout_type"], "swim")


if __name__ == "__main__":
    unittest.main()
