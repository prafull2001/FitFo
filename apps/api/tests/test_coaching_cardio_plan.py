"""Tests for program-prescribed cardio schedule + logging."""

from __future__ import annotations

import unittest
from unittest import mock

from app.services import coaching_cardio_plan as plan


class NormalizeCardioTests(unittest.TestCase):
    def test_normalize_keeps_valid_sessions(self):
        rows = plan.normalize_cardio_sessions(
            [
                {
                    "id": "c1",
                    "weekday": 1,
                    "modality": "Zone 2 bike",
                    "duration_min": 20,
                    "notes": "Easy",
                },
                {"weekday": 1, "modality": "Dup day", "duration_min": 30},
                {"weekday": 3, "modality": "", "duration_min": 20},
            ]
        )
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["id"], "c1")
        self.assertEqual(rows[0]["weekday"], 1)
        self.assertEqual(rows[0]["notes"], "Easy")


class ScheduleCardioWeekTests(unittest.TestCase):
    def test_remaps_weekdays(self):
        program = {
            "id": "prog-1",
            "weeks": [
                {
                    "week": 1,
                    "workouts": [],
                    "cardio": [
                        {
                            "id": "c1",
                            "weekday": 0,
                            "modality": "Bike",
                            "duration_min": 20,
                        },
                        {
                            "id": "c2",
                            "weekday": 2,
                            "modality": "Walk",
                            "duration_min": 30,
                        },
                    ],
                }
            ],
        }
        with mock.patch.object(
            plan,
            "_active_program_for_profile",
            return_value=({"id": "client-1"}, program),
        ), mock.patch.object(
            plan.coaching_programs,
            "update_program",
            side_effect=lambda _id, patch: {**program, **patch},
        ) as update:
            result = plan.schedule_cardio_week(
                profile_id="prof-1",
                week_number=1,
                assignments=[
                    {"id": "c1", "weekday": 4},
                    {"id": "c2", "weekday": 5},
                ],
            )
        self.assertEqual(result["cardio"][0]["weekday"], 4)
        self.assertEqual(result["cardio"][1]["weekday"], 5)
        update.assert_called_once()
        weeks = update.call_args[0][1]["weeks"]
        self.assertEqual(weeks[0]["cardio"][0]["weekday"], 4)

    def test_rejects_duplicate_weekday(self):
        program = {
            "id": "prog-1",
            "weeks": [
                {
                    "cardio": [
                        {"id": "c1", "weekday": 0, "modality": "Bike", "duration_min": 20},
                        {"id": "c2", "weekday": 2, "modality": "Walk", "duration_min": 30},
                    ]
                }
            ],
        }
        with mock.patch.object(
            plan,
            "_active_program_for_profile",
            return_value=({"id": "client-1"}, program),
        ):
            with self.assertRaises(ValueError) as ctx:
                plan.schedule_cardio_week(
                    profile_id="prof-1",
                    week_number=1,
                    assignments=[
                        {"id": "c1", "weekday": 3},
                        {"id": "c2", "weekday": 3},
                    ],
                )
        self.assertEqual(str(ctx.exception), "duplicate_weekday")


class LogPrescribedCardioTests(unittest.TestCase):
    def test_inserts_log_row(self):
        program = {"id": "prog-1", "weeks": [{"cardio": []}]}
        fake_supa = mock.MagicMock()
        fake_supa.table.return_value.insert.return_value.execute.return_value.data = [
            {
                "id": "log-1",
                "modality": "Bike",
                "duration_min": 22,
                "source_cardio_id": "c1",
            }
        ]
        with mock.patch.object(
            plan,
            "_active_program_for_profile",
            return_value=({"id": "client-1"}, program),
        ), mock.patch.object(plan, "get_coaching_supabase", return_value=fake_supa):
            row = plan.log_prescribed_cardio(
                profile_id="prof-1",
                modality="Bike",
                duration_min=22,
                notes="Easy",
                source_cardio_id="c1",
                program_week=1,
                log_date="2026-07-22",
            )
        self.assertEqual(row["id"], "log-1")
        payload = fake_supa.table.return_value.insert.call_args[0][0]
        self.assertEqual(payload["client_id"], "client-1")
        self.assertEqual(payload["duration_min"], 22)
        self.assertEqual(payload["source_cardio_id"], "c1")


if __name__ == "__main__":
    unittest.main()
