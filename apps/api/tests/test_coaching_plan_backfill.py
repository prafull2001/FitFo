from __future__ import annotations

import unittest
from unittest import mock

from app.services import coaching_client as cc


class EnsureInitialPlanTests(unittest.TestCase):
    def test_skips_when_active_program_exists(self):
        client = {
            "id": "c1",
            "profile_id": "p1",
            "status": "active",
            "baseline": {},
            "schedule": {},
        }
        with (
            mock.patch.object(cc.coaching_programs, "_active_program", return_value={"id": "prog"}),
            mock.patch.object(cc.coaching_plan_delivery, "queue_plan") as queue,
        ):
            out = cc.ensure_initial_plan_queued("p1", client)
        self.assertIsNone(out)
        queue.assert_not_called()

    def test_skips_when_2on1_partner_already_has_active_plan(self):
        client = {
            "id": "c1",
            "profile_id": "p1",
            "status": "active",
            "intake_completed_at": "2026-06-01T00:00:00Z",
            "baseline": {},
            "schedule": {},
        }
        with (
            mock.patch.object(cc.coaching_programs, "_active_program", return_value=None),
            mock.patch.object(
                cc.coaching_plan_delivery, "profile_has_active_plan", return_value=True
            ),
            mock.patch.object(cc.coaching_plan_delivery, "queue_plan") as queue,
        ):
            out = cc.ensure_initial_plan_queued("p1", client)
        self.assertIsNone(out)
        queue.assert_not_called()

    def test_queues_when_no_program_and_linked(self):
        client = {
            "id": "c1",
            "profile_id": "p1",
            "status": "active",
            "intake_completed_at": "2026-06-01T00:00:00Z",
            "goal_statement": "Get stronger",
            "baseline": {"experience_level": "beginner"},
            "schedule": {"training_days": ["monday", "wednesday", "friday"]},
        }
        with (
            mock.patch.object(cc.coaching_programs, "_active_program", return_value=None),
            mock.patch.object(
                cc.coaching_plan_delivery, "profile_has_active_plan", return_value=False
            ),
            mock.patch.object(cc.coaching_plan_delivery, "has_open_plan_job", return_value=False),
            mock.patch.object(
                cc.coaching_plan_delivery,
                "queue_plan",
                return_value={"id": "job-1"},
            ) as queue,
            mock.patch.object(cc.coaching_plan_delivery, "process_queued_jobs_for_client"),
            mock.patch.object(
                cc,
                "intake_dict_for_plan_generation",
                return_value={"id": "intake-1", "primary_goal": "strength"},
            ),
        ):
            out = cc.ensure_initial_plan_queued("p1", client, process_immediately=True)
        self.assertEqual(out, "job-1")
        queue.assert_called_once()
        self.assertEqual(queue.call_args.kwargs.get("kind"), "initial")

    def test_skips_when_intake_not_completed(self):
        client = {
            "id": "c1",
            "profile_id": "p1",
            "status": "active",
            "intake_completed_at": None,
            "baseline": {},
            "schedule": {},
        }
        with (
            mock.patch.object(cc.coaching_programs, "_active_program", return_value=None),
            mock.patch.object(cc.coaching_plan_delivery, "has_open_plan_job", return_value=False),
            mock.patch.object(cc.coaching_plan_delivery, "queue_plan") as queue,
        ):
            out = cc.ensure_initial_plan_queued("p1", client)
        self.assertIsNone(out)
        queue.assert_not_called()

    def test_queues_with_stored_intake_even_if_flag_not_set_yet(self):
        client = {
            "id": "c1",
            "profile_id": "p1",
            "status": "active",
            "intake_completed_at": None,
            "baseline": {},
            "schedule": {},
        }
        stored = {"id": "intake-1", "primary_goal": "strength"}
        with (
            mock.patch.object(cc.coaching_programs, "_active_program", return_value=None),
            mock.patch.object(
                cc.coaching_plan_delivery, "profile_has_active_plan", return_value=False
            ),
            mock.patch.object(cc.coaching_plan_delivery, "has_open_plan_job", return_value=False),
            mock.patch.object(
                cc.coaching_plan_delivery,
                "queue_plan",
                return_value={"id": "job-1"},
            ) as queue,
            mock.patch.object(
                cc,
                "intake_dict_for_plan_generation",
                return_value=stored,
            ),
        ):
            out = cc.ensure_initial_plan_queued("p1", client, stored_intake=stored)
        self.assertEqual(out, "job-1")
        queue.assert_called_once()


if __name__ == "__main__":
    unittest.main()
