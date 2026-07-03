from __future__ import annotations

import unittest
from unittest import mock

from app.services import coaching_plan_delivery as cpd


class DismissPlanReviewTests(unittest.TestCase):
    def test_dismiss_archives_program_and_marks_job_failed(self):
        supa = mock.MagicMock()
        job_table = mock.MagicMock()
        program_table = mock.MagicMock()
        supa.table.side_effect = lambda name: {
            "coaching_plan_jobs": job_table,
            "coaching_programs": program_table,
        }[name]

        (
            job_table.select.return_value.eq.return_value.limit.return_value.execute.return_value.data
        ) = [
            {
                "id": "job-1",
                "coach_id": "coach-1",
                "program_id": "prog-1",
                "status": "pending_review",
            }
        ]

        with mock.patch.object(cpd, "get_coaching_supabase", return_value=supa):
            cpd.dismiss_plan_review("coach-1", "job-1")

        program_table.update.assert_called_once()
        job_table.update.assert_called_once()

    def test_dismiss_rejects_other_coach(self):
        supa = mock.MagicMock()
        job_table = mock.MagicMock()
        supa.table.return_value = job_table
        (
            job_table.select.return_value.eq.return_value.limit.return_value.execute.return_value.data
        ) = [
            {
                "id": "job-1",
                "coach_id": "coach-2",
                "program_id": "prog-1",
                "status": "pending_review",
            }
        ]

        with mock.patch.object(cpd, "get_coaching_supabase", return_value=supa):
            with self.assertRaises(PermissionError):
                cpd.dismiss_plan_review("coach-1", "job-1")


if __name__ == "__main__":
    unittest.main()
