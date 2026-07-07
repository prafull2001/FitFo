from __future__ import annotations

import unittest
from unittest.mock import MagicMock, patch

from app.services import supabase_db


class ScheduledWorkoutsCalendarColumnTests(unittest.TestCase):
    def test_list_falls_back_when_calendar_event_id_column_missing(self):
        row = {
            "id": "sched-1",
            "user_id": "user-1",
            "scheduled_for": "2026-07-07",
            "status": "scheduled",
            "title": "Pull",
        }
        table = MagicMock()
        table.select.return_value = table
        table.eq.return_value = table
        table.order.return_value = table
        table.execute.side_effect = [
            Exception("column scheduled_workouts.calendar_event_id does not exist"),
            MagicMock(data=[row]),
        ]
        supa = MagicMock()
        supa.table.return_value = table

        with patch(
            "app.services.supabase_db.get_supabase",
            return_value=supa,
        ):
            rows = supabase_db.list_scheduled_workouts("user-1")

        self.assertEqual(len(rows), 1)
        self.assertIsNone(rows[0]["calendar_event_id"])
        self.assertEqual(table.select.call_count, 2)
        self.assertIn("calendar_event_id", table.select.call_args_list[0].args[0])
        self.assertNotIn("calendar_event_id", table.select.call_args_list[1].args[0])

    def test_update_calendar_event_id_only_succeeds_when_column_missing(self):
        existing = {
            "id": "sched-1",
            "user_id": "user-1",
            "scheduled_for": "2026-07-07",
            "status": "scheduled",
            "title": "Pull",
        }
        table = MagicMock()
        table.update.return_value = table
        table.select.return_value = table
        table.eq.return_value = table
        table.limit.return_value = table
        table.execute.side_effect = [
            Exception("column scheduled_workouts.calendar_event_id does not exist"),
            MagicMock(data=[existing]),
        ]
        supa = MagicMock()
        supa.table.return_value = table

        with patch(
            "app.services.supabase_db.get_supabase",
            return_value=supa,
        ):
            row = supabase_db.update_scheduled_workout(
                "sched-1",
                user_id="user-1",
                fields={"calendar_event_id": "cal-123"},
            )

        self.assertEqual(row["id"], "sched-1")
        self.assertIsNone(row["calendar_event_id"])


if __name__ == "__main__":
    unittest.main()
