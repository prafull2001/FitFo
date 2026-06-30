from __future__ import annotations

import unittest
from unittest import mock

from app.services import coaching_plan_delivery as cpd


class ListPlanReviewsTests(unittest.TestCase):
    def test_list_maps_jobs_to_review_cards(self):
        supa = mock.MagicMock()
        jobs = [{
            "id": "job-1", "client_id": "client-1", "program_id": "prog-1",
            "created_at": "2026-06-30T00:00:00Z",
            "input_snapshot": {"template_match": {
                "match_reasons": ["Goal matches"], "adaptation_summary": ["Swapped X"],
                "warnings": [], "needs_human_review": False}},
        }]
        # plan_jobs select
        (supa.table.return_value.select.return_value.eq.return_value
         .eq.return_value.order.return_value.execute.return_value.data) = jobs
        with mock.patch.object(cpd, "get_coaching_supabase", return_value=supa), \
             mock.patch("app.services.coaching_programs.get_program",
                        return_value={"id": "prog-1", "name": "Foundation Hypertrophy",
                                      "weeks": [{"week": 1, "workouts": [
                                          {"day": 1, "name": "A", "exercises": [{"name": "Squat"}]}]}]}), \
             mock.patch.object(cpd, "_client_name_for", return_value="Alex"):
            out = cpd.list_plan_reviews("coach-1")
        self.assertEqual(len(out), 1)
        self.assertEqual(out[0]["program_name"], "Foundation Hypertrophy")
        self.assertEqual(out[0]["client_name"], "Alex")
        self.assertEqual(out[0]["weeks"], 1)
        self.assertEqual(out[0]["workouts"], 1)
        self.assertEqual(out[0]["exercises"], 1)


if __name__ == "__main__":
    unittest.main()
