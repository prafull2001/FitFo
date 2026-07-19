"""Tests for admin user data dump flattening."""

from __future__ import annotations

import unittest
from unittest import mock

from app.services.admin_user_data_dump import dump_to_csv, fetch_user_data_dump


class AdminUserDataDumpTests(unittest.TestCase):
    def test_dump_to_csv_flattens_nested_sections(self) -> None:
        payload = {
            "user_id": "user-1",
            "generated_at": "2026-07-18T00:00:00+00:00",
            "sections": {
                "profile": {"id": "user-1", "username": "fitfo"},
                "app_quick_quiz": {
                    "primary_goal": "build_muscle",
                    "all_goals": ["build_muscle", "lose_fat"],
                },
                "completed_workouts": [
                    {"id": "w1", "title": "Push"},
                ],
            },
        }
        csv_text = dump_to_csv(payload)
        self.assertIn("path,value", csv_text.splitlines()[0])
        self.assertIn("sections.profile.username,fitfo", csv_text)
        self.assertIn("sections.app_quick_quiz.primary_goal,build_muscle", csv_text)
        self.assertIn('sections.app_quick_quiz.all_goals[0],build_muscle', csv_text)
        self.assertIn("sections.completed_workouts[0].title,Push", csv_text)

    def test_fetch_missing_user(self) -> None:
        with mock.patch(
            "app.services.admin_user_data_dump.get_supabase",
        ) as get_supa:
            table = unittest.mock.MagicMock()
            table.select.return_value.eq.return_value.limit.return_value.execute.return_value.data = (
                []
            )
            get_supa.return_value.table.return_value = table
            payload = fetch_user_data_dump("missing-user")
        self.assertEqual(payload.get("_error"), "user not found")


if __name__ == "__main__":
    unittest.main()
