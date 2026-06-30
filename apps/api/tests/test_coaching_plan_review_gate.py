from __future__ import annotations

import os
import unittest
from datetime import datetime, timedelta, timezone
from unittest import mock

from app.services import coaching_plan_delivery as cpd


def _job(**over):
    base = {
        "id": "job-1",
        "coach_id": "coach-1",
        "client_id": "client-1",
        "profile_id": "profile-1",
        "kind": "initial",
        "status": "generating",
        "input_snapshot": {
            "intake": {
                "primary_goal": "build_muscle",
                "experience_level": "beginner",
                "training_days": [0, 2, 4],
                "time_per_session": 60,
                "equipment": ["barbell", "dumbbells", "machines", "cables"],
                "injuries": "",
                "extra": {},
            },
            "profile": {
                "age": 30,
                "height_inches": 70,
                "current_weight_lbs": 180,
                "days_per_week": 3,
            },
            "activity": {"completed_workouts_last_28_days": 8},
            "lifts": [],
        },
    }
    base.update(over)
    return base


class FlagTests(unittest.TestCase):
    def test_flag_default_on(self):
        os.environ.pop("REQUIRE_COACH_PLAN_REVIEW", None)
        self.assertTrue(cpd._require_review())

        os.environ["REQUIRE_COACH_PLAN_REVIEW"] = "0"
        self.assertFalse(cpd._require_review())

        os.environ["REQUIRE_COACH_PLAN_REVIEW"] = "true"
        self.assertTrue(cpd._require_review())
        os.environ["REQUIRE_COACH_PLAN_REVIEW"] = "TRUE"
        self.assertTrue(cpd._require_review())
        os.environ["REQUIRE_COACH_PLAN_REVIEW"] = "yes"
        self.assertTrue(cpd._require_review())
        os.environ["REQUIRE_COACH_PLAN_REVIEW"] = "on"
        self.assertTrue(cpd._require_review())
        os.environ["REQUIRE_COACH_PLAN_REVIEW"] = "off"
        self.assertFalse(cpd._require_review())

        os.environ.pop("REQUIRE_COACH_PLAN_REVIEW", None)


class ScheduledItemsFromWeeksTests(unittest.TestCase):
    def test_flattens_weeks_to_items(self):
        weeks = [
            {
                "week": 1,
                "label": "Foundation",
                "workouts": [
                    {
                        "day": 1,
                        "name": "Full Body A",
                        "exercises": [
                            {
                                "name": "Back Squat",
                                "sets": "3",
                                "reps": "5-9",
                                "notes": "drive up",
                            }
                        ],
                    }
                ],
            }
        ]
        items = cpd._scheduled_items_from_weeks(weeks)
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["week"], 1)
        self.assertEqual(items[0]["label"], "Full Body A")
        self.assertEqual(items[0]["exercises"][0]["name"], "Back Squat")


class GenerateDraftTests(unittest.TestCase):
    def test_generate_draft_sets_pending_review_and_no_calendar_or_push(self):
        now = datetime(2026, 6, 30, tzinfo=timezone.utc)
        inserted = {
            "id": "prog-1",
            "status": "draft",
            "weeks": [{"week": 1, "label": "W1", "workouts": []}],
        }

        supa = mock.MagicMock()
        # program insert returns the draft row; job update returns updated job
        supa.table.return_value.insert.return_value.execute.return_value.data = [inserted]
        supa.table.return_value.update.return_value.eq.return_value.execute.return_value.data = [
            {**_job(), "status": "pending_review", "program_id": "prog-1"}
        ]

        with (
            mock.patch.object(cpd, "get_coaching_supabase", return_value=supa),
            mock.patch.object(
                cpd,
                "build_template_first_program",
                return_value=(
                    {
                        "name": "P",
                        "description": "d",
                        "weeks": inserted["weeks"],
                        "scheduled_workouts": [],
                        "sessions_per_week": 3,
                        "time_per_session": 60,
                        "equipment": None,
                        "metadata": {},
                    },
                    {"warnings": []},
                ),
            ),
            mock.patch.object(
                cpd, "generate_nutrition_plan", return_value=({"calories": 2000}, "# Plan")
            ),
            mock.patch.object(cpd, "_create_scheduled_calendar") as calendar,
            mock.patch("app.services.coaching_notifications.notify_client_plan_ready") as client_push,
            mock.patch("app.services.coaching_notifications.notify_coach_plan_needs_review") as coach_push,
        ):
            cpd.generate_plan_draft(_job(), now=now)

        calendar.assert_not_called()
        client_push.assert_not_called()
        coach_push.assert_called_once()


class QueuePlanDeliveryTests(unittest.TestCase):
    def test_review_gate_queues_for_immediate_generation(self):
        now = datetime(2026, 6, 30, 12, tzinfo=timezone.utc)
        inserted = {"id": "job-1", "status": "queued", "deliver_at": now.isoformat()}

        with (
            mock.patch.dict(os.environ, {"REQUIRE_COACH_PLAN_REVIEW": "1"}, clear=False),
            mock.patch.object(cpd, "get_coaching_supabase") as get_supa,
            mock.patch.object(cpd, "build_context_snapshot", return_value={"intake": {}}),
        ):
            supa = mock.MagicMock()
            get_supa.return_value = supa
            supa.table.return_value.insert.return_value.execute.return_value.data = [inserted]
            cpd.queue_plan(
                profile_id="profile-1",
                client={"id": "client-1", "coach_id": "coach-1"},
                intake={"id": "intake-1"},
                now=now,
            )
            row = supa.table.return_value.insert.call_args[0][0]
            self.assertEqual(row["deliver_at"], now.isoformat())

    def test_auto_send_keeps_promised_delivery_window(self):
        now = datetime(2026, 6, 30, 12, tzinfo=timezone.utc)

        with (
            mock.patch.dict(os.environ, {"REQUIRE_COACH_PLAN_REVIEW": "0"}, clear=False),
            mock.patch.object(cpd, "get_coaching_supabase") as get_supa,
            mock.patch.object(cpd, "build_context_snapshot", return_value={"intake": {}}),
            mock.patch.object(cpd, "_delivery_at", return_value=now + timedelta(hours=30)) as delivery_at,
        ):
            supa = mock.MagicMock()
            get_supa.return_value = supa
            supa.table.return_value.insert.return_value.execute.return_value.data = [{"id": "job-1"}]
            cpd.queue_plan(
                profile_id="profile-1",
                client={"id": "client-1", "coach_id": "coach-1"},
                intake={"id": "intake-1"},
                now=now,
            )
            delivery_at.assert_called_once()
            row = supa.table.return_value.insert.call_args[0][0]
            self.assertEqual(row["deliver_at"], (now + timedelta(hours=30)).isoformat())


if __name__ == "__main__":
    unittest.main()
