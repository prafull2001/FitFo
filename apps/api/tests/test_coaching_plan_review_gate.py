from __future__ import annotations

import os
import unittest
from datetime import datetime, timezone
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
                cpd, "generate_nutrition_plan", return_value=({"calories": 2000}, "# Plan", {})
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
    def test_queues_for_immediate_generation(self):
        now = datetime(2026, 6, 30, 12, tzinfo=timezone.utc)
        inserted = {"id": "job-1", "status": "queued", "deliver_at": now.isoformat()}

        with (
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


class SupersedePlanJobsTests(unittest.TestCase):
    def test_request_plan_change_supersedes_pending_review(self):
        from tests.coaching_fakes import FakeSupabase

        db = FakeSupabase(
            {
                "coaching_clients": [
                    {"id": "client-1", "coach_id": "coach-1", "profile_id": "profile-1"}
                ],
                "coaching_intake_responses": [{"id": "intake-1", "client_id": "client-1"}],
                "coaching_plan_jobs": [
                    {
                        "id": "job-old",
                        "client_id": "client-1",
                        "coach_id": "coach-1",
                        "status": "pending_review",
                        "program_id": "prog-old",
                    }
                ],
                "coaching_programs": [{"id": "prog-old", "status": "draft"}],
            }
        )
        with mock.patch("app.services.coaching_plan_delivery.get_coaching_supabase", return_value=db), mock.patch(
            "app.services.coaching_plan_delivery.build_context_snapshot",
            return_value={"intake": {"id": "intake-1"}},
        ):
            cpd.request_plan_change("profile-1", request="More leg work")

        old_job = next(row for row in db.tables["coaching_plan_jobs"] if row["id"] == "job-old")
        self.assertEqual(old_job["status"], "failed")
        self.assertEqual(old_job["error_message"], "superseded")
        new_jobs = [row for row in db.tables["coaching_plan_jobs"] if row["id"] != "job-old"]
        self.assertEqual(len(new_jobs), 1)
        self.assertEqual(new_jobs[0]["kind"], "revision")

    def test_list_plan_reviews_dedupes_by_client(self):
        from tests.coaching_fakes import FakeSupabase

        db = FakeSupabase(
            {
                "coaching_plan_jobs": [
                    {
                        "id": "job-new",
                        "client_id": "client-1",
                        "coach_id": "coach-1",
                        "status": "pending_review",
                        "program_id": "prog-1",
                        "created_at": "2026-07-02T00:00:00+00:00",
                        "input_snapshot": {},
                    },
                    {
                        "id": "job-old",
                        "client_id": "client-1",
                        "coach_id": "coach-1",
                        "status": "pending_review",
                        "program_id": "prog-2",
                        "created_at": "2026-07-01T00:00:00+00:00",
                        "input_snapshot": {},
                    },
                ],
                "coaching_clients": [
                    {"id": "client-1", "coach_id": "coach-1", "status": "active",
                     "name": "John", "preferred_name": None, "email": "j@x.com",
                     "intake_completed_at": "2026-06-01T00:00:00+00:00"}
                ],
            }
        )

        def get_program(program_id):
            return {
                "id": program_id,
                "name": "Test Program",
                "weeks": [{"workouts": [{"exercises": [{"name": "Squat"}]}]}],
            }

        with mock.patch("app.services.coaching_plan_delivery.get_coaching_supabase", return_value=db), mock.patch(
            "app.services.coaching_programs.get_program", side_effect=get_program
        ), mock.patch(
            "app.services.coaching_cohort._jacob_nuno_coach_ids",
            return_value=frozenset(),
        ):
            reviews = cpd.list_plan_reviews("coach-1")

        self.assertEqual(len(reviews), 1)
        self.assertEqual(reviews[0]["job_id"], "job-new")

    def test_list_plan_reviews_drops_stale_active_program_jobs(self):
        """Program already active but job stuck on pending_review (Save changes bug)."""
        from tests.coaching_fakes import FakeSupabase

        db = FakeSupabase(
            {
                "coaching_plan_jobs": [
                    {
                        "id": "job-stuck",
                        "client_id": "client-1",
                        "coach_id": "coach-1",
                        "status": "pending_review",
                        "program_id": "prog-1",
                        "created_at": "2026-07-05T00:00:00+00:00",
                        "input_snapshot": {},
                    },
                    {
                        "id": "job-real",
                        "client_id": "client-2",
                        "coach_id": "coach-1",
                        "status": "pending_review",
                        "program_id": "prog-2",
                        "created_at": "2026-07-05T00:00:00+00:00",
                        "input_snapshot": {},
                    },
                ],
                "coaching_programs": [
                    {
                        "id": "prog-1",
                        "coach_id": "coach-1",
                        "client_id": "client-1",
                        "status": "active",
                        "is_template": False,
                        "name": "Already Live",
                        "weeks": [{"workouts": [{"exercises": [{"name": "Squat"}]}]}],
                    },
                    {
                        "id": "prog-2",
                        "coach_id": "coach-1",
                        "client_id": "client-2",
                        "status": "draft",
                        "is_template": False,
                        "name": "Needs Review",
                        "weeks": [{"workouts": [{"exercises": [{"name": "Bench"}]}]}],
                    },
                ],
                "coaching_clients": [
                    {"id": "client-1", "coach_id": "coach-1", "status": "active",
                     "name": "Lucas", "preferred_name": None, "email": "l@x.com",
                     "intake_completed_at": "2026-06-01T00:00:00+00:00"},
                    {"id": "client-2", "coach_id": "coach-1", "status": "active",
                     "name": "Alex", "preferred_name": None, "email": "a@x.com",
                     "intake_completed_at": "2026-06-01T00:00:00+00:00"},
                ],
            }
        )

        with (
            mock.patch.object(cpd, "get_coaching_supabase", return_value=db),
            mock.patch(
                "app.services.coaching_programs.get_program",
                side_effect=lambda pid: next(
                    (p for p in db.tables["coaching_programs"] if p["id"] == pid), None
                ),
            ),
            mock.patch(
                "app.services.coaching_cohort._jacob_nuno_coach_ids",
                return_value=frozenset(),
            ),
        ):
            reviews = cpd.list_plan_reviews("coach-1")

        self.assertEqual(len(reviews), 1)
        self.assertEqual(reviews[0]["job_id"], "job-real")
        stuck = next(r for r in db.tables["coaching_plan_jobs"] if r["id"] == "job-stuck")
        self.assertEqual(stuck["status"], "ready")

    def test_list_plan_reviews_clears_when_2on1_partner_already_sent(self):
        """Jacob already activated — Nuno's pending draft must leave Needs review."""
        from tests.coaching_fakes import FakeSupabase

        db = FakeSupabase(
            {
                "coaching_plan_jobs": [
                    {
                        "id": "job-nuno",
                        "client_id": "client-nuno",
                        "profile_id": "profile-1",
                        "coach_id": "coach-nuno",
                        "status": "pending_review",
                        "program_id": "prog-nuno-draft",
                        "created_at": "2026-07-05T00:00:00+00:00",
                        "input_snapshot": {},
                    },
                    {
                        "id": "job-fresh",
                        "client_id": "client-other",
                        "profile_id": "profile-2",
                        "coach_id": "coach-nuno",
                        "status": "pending_review",
                        "program_id": "prog-other",
                        "created_at": "2026-07-05T00:00:00+00:00",
                        "input_snapshot": {},
                    },
                ],
                "coaching_programs": [
                    {
                        "id": "prog-jacob-live",
                        "coach_id": "coach-jacob",
                        "client_id": "client-jacob",
                        "status": "active",
                        "is_template": False,
                        "name": "Strength & Size",
                        "weeks": [{"workouts": [{"exercises": [{"name": "Squat"}]}]}],
                    },
                    {
                        "id": "prog-nuno-draft",
                        "coach_id": "coach-nuno",
                        "client_id": "client-nuno",
                        "status": "draft",
                        "is_template": False,
                        "name": "Duplicate Draft",
                        "weeks": [{"workouts": [{"exercises": [{"name": "Bench"}]}]}],
                    },
                    {
                        "id": "prog-other",
                        "coach_id": "coach-nuno",
                        "client_id": "client-other",
                        "status": "draft",
                        "is_template": False,
                        "name": "Needs Review",
                        "weeks": [{"workouts": [{"exercises": [{"name": "Row"}]}]}],
                    },
                ],
                "coaching_clients": [
                    {
                        "id": "client-nuno",
                        "coach_id": "coach-nuno",
                        "profile_id": "profile-1",
                        "status": "active",
                        "name": "Tav",
                        "preferred_name": None,
                        "email": "tav@x.com",
                        "intake_completed_at": "2026-06-01T00:00:00+00:00",
                    },
                    {
                        "id": "client-jacob",
                        "coach_id": "coach-jacob",
                        "profile_id": "profile-1",
                        "status": "active",
                        "name": "Tav",
                        "preferred_name": None,
                        "email": "tav@x.com",
                        "intake_completed_at": "2026-06-01T00:00:00+00:00",
                    },
                    {
                        "id": "client-other",
                        "coach_id": "coach-nuno",
                        "profile_id": "profile-2",
                        "status": "active",
                        "name": "Alex",
                        "preferred_name": None,
                        "email": "a@x.com",
                        "intake_completed_at": "2026-06-01T00:00:00+00:00",
                    },
                ],
            }
        )

        with (
            mock.patch.object(cpd, "get_coaching_supabase", return_value=db),
            mock.patch(
                "app.services.coaching_programs.get_program",
                side_effect=lambda pid: next(
                    (p for p in db.tables["coaching_programs"] if p["id"] == pid), None
                ),
            ),
            mock.patch(
                "app.services.coaching_programs.get_coaching_supabase",
                return_value=db,
            ),
            mock.patch(
                "app.services.coaching_cohort._jacob_nuno_coach_ids",
                return_value=frozenset({"coach-jacob", "coach-nuno"}),
            ),
        ):
            reviews = cpd.list_plan_reviews("coach-nuno")

        self.assertEqual(len(reviews), 1)
        self.assertEqual(reviews[0]["job_id"], "job-fresh")
        cleared = next(r for r in db.tables["coaching_plan_jobs"] if r["id"] == "job-nuno")
        self.assertEqual(cleared["status"], "failed")
        self.assertEqual(cleared["error_message"], "already_sent_by_partner")
        draft = next(p for p in db.tables["coaching_programs"] if p["id"] == "prog-nuno-draft")
        self.assertEqual(draft["status"], "archived")


class TwoOnOneApprovalMirrorTests(unittest.TestCase):
    """2:1 coaching (Jacob & Nuno): one coach's approval releases the plan for both."""

    def _db(self):
        from tests.coaching_fakes import FakeSupabase

        edited_weeks = [
            {
                "week": 1,
                "label": "Foundation",
                "workouts": [
                    {
                        "day": 1,
                        "name": "Full Body A",
                        "exercises": [{"name": "Back Squat", "sets": "3", "reps": "5"}],
                    }
                ],
            }
        ]
        return FakeSupabase(
            {
                "coaching_plan_jobs": [
                    {
                        "id": "job-jacob",
                        "coach_id": "coach-jacob",
                        "client_id": "client-jacob",
                        "profile_id": "profile-1",
                        "status": "pending_review",
                        "program_id": "prog-jacob",
                        "input_snapshot": {"intake": {}},
                    },
                    {
                        "id": "job-nuno",
                        "coach_id": "coach-nuno",
                        "client_id": "client-nuno",
                        "profile_id": "profile-1",
                        "status": "pending_review",
                        "program_id": "prog-nuno",
                        "input_snapshot": {"intake": {}},
                    },
                ],
                "coaching_programs": [
                    {
                        "id": "prog-jacob",
                        "client_id": "client-jacob",
                        "is_template": False,
                        "status": "draft",
                        "name": "Edited by Jacob",
                        "description": "d",
                        "weeks": edited_weeks,
                        "metadata": {},
                    },
                    {
                        "id": "prog-nuno",
                        "client_id": "client-nuno",
                        "is_template": False,
                        "status": "draft",
                        "name": "Unedited draft",
                        "description": "d",
                        "weeks": edited_weeks,
                        "metadata": {},
                    },
                ],
            }
        )

    def _approve(self, db, jn_ids):
        now = datetime(2026, 7, 3, tzinfo=timezone.utc)
        with (
            mock.patch.object(cpd, "get_coaching_supabase", return_value=db),
            mock.patch(
                "app.services.coaching_programs.get_coaching_supabase", return_value=db
            ),
            mock.patch(
                "app.services.coaching_cohort._jacob_nuno_coach_ids",
                return_value=frozenset(jn_ids),
            ),
            mock.patch.object(cpd, "_create_scheduled_calendar"),
            mock.patch.object(
                cpd,
                "ensure_job_meal_plan_for_approve",
                side_effect=lambda job: {
                    **job,
                    "meal_plan": {"days": [{"day": "mon", "meals": []}]},
                    "meal_plan_fingerprint": "test-fp",
                },
            ),
            mock.patch.object(cpd, "_persist_plan_nutrition"),
            mock.patch(
                "app.services.coaching_notifications.notify_client_plan_ready"
            ) as push,
        ):
            cpd.approve_plan_job("job-jacob", coach_id="coach-jacob", now=now)
        return push

    def test_approval_by_one_jn_coach_releases_sibling_job(self):
        db = self._db()
        push = self._approve(db, {"coach-jacob", "coach-nuno"})

        sibling = next(r for r in db.tables["coaching_plan_jobs"] if r["id"] == "job-nuno")
        self.assertEqual(sibling["status"], "ready")
        self.assertEqual(sibling["approved_by"], "coach-jacob")

        sibling_prog = next(
            r for r in db.tables["coaching_programs"] if r["id"] == "prog-nuno"
        )
        self.assertEqual(sibling_prog["status"], "active")
        self.assertEqual(sibling_prog["name"], "Edited by Jacob")

        # The client gets exactly one "plan ready" push.
        self.assertEqual(push.call_count, 1)

    def test_no_mirroring_for_independent_coaches(self):
        db = self._db()
        self._approve(db, set())  # neither coach is in the 2:1 pair

        sibling = next(r for r in db.tables["coaching_plan_jobs"] if r["id"] == "job-nuno")
        self.assertEqual(sibling["status"], "pending_review")
        sibling_prog = next(
            r for r in db.tables["coaching_programs"] if r["id"] == "prog-nuno"
        )
        self.assertEqual(sibling_prog["status"], "draft")


class OpenPlanJobTests(unittest.TestCase):
    def test_has_open_plan_job_true_for_pending_review(self):
        supa = mock.MagicMock()
        supa.table.return_value.select.return_value.eq.return_value.in_.return_value.limit.return_value.execute.return_value.data = [
            {"id": "job-1"}
        ]
        with mock.patch.object(cpd, "get_coaching_supabase", return_value=supa):
            self.assertTrue(cpd.has_open_plan_job("client-1"))


if __name__ == "__main__":
    unittest.main()
