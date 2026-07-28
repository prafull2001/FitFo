from __future__ import annotations

import unittest
from unittest import mock

from app.services import coaching_plan_delivery as cpd


def _make_supa(jobs, clients):
    """Fake Supabase client routing plan-job and roster reads separately."""
    supa = mock.MagicMock()

    jobs_tbl = mock.MagicMock()
    (
        jobs_tbl.select.return_value.eq.return_value.eq.return_value.order.return_value.execute.return_value.data
    ) = jobs

    clients_tbl = mock.MagicMock()
    (
        clients_tbl.select.return_value.in_.return_value.in_.return_value.in_.return_value.execute.return_value.data
    ) = clients

    def table(name):
        if name == "coaching_plan_jobs":
            return jobs_tbl
        return clients_tbl

    supa.table.side_effect = table
    return supa


class ListPlanReviewsTests(unittest.TestCase):
    def test_list_maps_jobs_to_review_cards(self):
        jobs = [{
            "id": "job-1", "client_id": "client-1", "program_id": "prog-1",
            "created_at": "2026-06-30T00:00:00Z",
            "input_snapshot": {"template_match": {
                "match_reasons": ["Goal matches"], "adaptation_summary": ["Swapped X"],
                "warnings": [], "needs_human_review": False}},
        }]
        clients = [{
            "id": "client-1", "coach_id": "coach-1", "status": "active",
            "intake_completed_at": "2026-06-01T00:00:00Z",
        }]
        supa = _make_supa(jobs, clients)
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

    def test_list_excludes_plans_for_clients_outside_community(self):
        jobs = [
            {
                "id": "job-1", "client_id": "client-1", "program_id": "prog-1",
                "created_at": "2026-06-30T00:00:00Z",
                "input_snapshot": {"template_match": {}},
            },
            {
                # Client removed / cancelled / reassigned — no longer in roster.
                "id": "job-2", "client_id": "client-gone", "program_id": "prog-2",
                "created_at": "2026-06-29T00:00:00Z",
                "input_snapshot": {"template_match": {}},
            },
        ]
        # Only client-1 comes back from the roster query.
        clients = [{
            "id": "client-1", "coach_id": "coach-1", "status": "active",
            "intake_completed_at": "2026-06-01T00:00:00Z",
        }]
        supa = _make_supa(jobs, clients)
        with mock.patch.object(cpd, "get_coaching_supabase", return_value=supa), \
             mock.patch("app.services.coaching_programs.get_program",
                        return_value={"id": "prog-1", "name": "Plan",
                                      "weeks": [{"week": 1, "workouts": [
                                          {"day": 1, "name": "A", "exercises": [{"name": "Squat"}]}]}]}), \
             mock.patch.object(cpd, "_client_name_for", return_value="Alex"):
            out = cpd.list_plan_reviews("coach-1")
        self.assertEqual([row["client_id"] for row in out], ["client-1"])

    def test_list_empty_when_no_community_clients(self):
        jobs = [{
            "id": "job-1", "client_id": "client-gone", "program_id": "prog-1",
            "created_at": "2026-06-30T00:00:00Z",
            "input_snapshot": {"template_match": {}},
        }]
        supa = _make_supa(jobs, [])
        with mock.patch.object(cpd, "get_coaching_supabase", return_value=supa), \
             mock.patch("app.services.coaching_programs.get_program",
                        return_value={"id": "prog-1", "name": "Plan", "weeks": []}), \
             mock.patch.object(cpd, "_client_name_for", return_value="Alex"):
            out = cpd.list_plan_reviews("coach-1")
        self.assertEqual(out, [])

    def test_list_excludes_clients_without_intake(self):
        jobs = [
            {
                "id": "job-1", "client_id": "client-1", "program_id": "prog-1",
                "created_at": "2026-06-30T00:00:00Z",
                "input_snapshot": {"template_match": {}},
            },
            {
                "id": "job-2", "client_id": "client-no-intake", "program_id": "prog-2",
                "created_at": "2026-06-29T00:00:00Z",
                "input_snapshot": {"template_match": {}},
            },
        ]
        clients = [
            {
                "id": "client-1",
                "coach_id": "coach-1",
                "status": "active",
                "intake_completed_at": "2026-06-01T00:00:00Z",
            },
            {
                "id": "client-no-intake",
                "coach_id": "coach-1",
                "status": "active",
                "intake_completed_at": None,
            },
        ]
        supa = _make_supa(jobs, clients)
        with mock.patch.object(cpd, "get_coaching_supabase", return_value=supa), \
             mock.patch("app.services.coaching_programs.get_program",
                        return_value={"id": "prog-1", "name": "Plan",
                                      "weeks": [{"week": 1, "workouts": [
                                          {"day": 1, "name": "A", "exercises": [{"name": "Squat"}]}]}]}), \
             mock.patch.object(cpd, "_client_name_for", return_value="Alex"):
            out = cpd.list_plan_reviews("coach-1")
        self.assertEqual([row["client_id"] for row in out], ["client-1"])


if __name__ == "__main__":
    unittest.main()
