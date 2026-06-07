import unittest
from unittest.mock import patch

from app.routers import saved_workouts, scheduled_workouts
from app.schemas.scheduled_workouts import (
    ScheduledWorkoutCreateRequest,
    ScheduledWorkoutUpdateRequest,
)
from app.schemas.workout_persistence import SavedWorkoutUpsertRequest
from app.services import fitfo_pro_access


def _scheduled_request(**overrides):
    payload = {
        "scheduled_for": "2026-06-01",
        "title": "Imported Push",
    }
    payload.update(overrides)
    return ScheduledWorkoutCreateRequest(**payload)


def _scheduled_row(**overrides):
    row = {
        "id": "scheduled-1",
        "user_id": "user-1",
        "source_workout_id": None,
        "workout_id": None,
        "job_id": None,
        "source_url": None,
        "thumbnail_url": None,
        "scheduled_for": "2026-09-01",
        "scheduled_time_minutes": None,
        "status": "scheduled",
        "title": "Imported Push",
        "description": None,
        "meta_left": None,
        "meta_right": None,
        "badge_label": None,
        "workout_plan": None,
        "created_at": None,
        "updated_at": None,
    }
    row.update(overrides)
    return row


def _saved_workout_row(**overrides):
    row = {
        "id": "saved-1",
        "user_id": "user-1",
        "workout_id": None,
        "job_id": "job-1",
        "source_url": None,
        "thumbnail_url": None,
        "title": "Imported Push",
        "description": None,
        "meta_left": None,
        "meta_right": None,
        "badge_label": None,
        "workout_plan": None,
        "saved_at": None,
        "created_at": None,
        "updated_at": None,
    }
    row.update(overrides)
    return row


class PaidAccessScheduleTests(unittest.TestCase):
    @patch("app.routers.scheduled_workouts.supabase_db.create_scheduled_workout")
    def test_create_scheduled_workout_allows_future_dates(self, create_scheduled) -> None:
        create_scheduled.return_value = _scheduled_row(scheduled_for="2026-09-01")

        response = scheduled_workouts.create_scheduled_workout(
            _scheduled_request(scheduled_for="2026-09-01", job_id="job-1"),
            profile_id="user-1",
        )

        self.assertEqual(response.scheduled_for, "2026-09-01")
        create_scheduled.assert_called_once()
        self.assertEqual(create_scheduled.call_args.kwargs["job_id"], "job-1")

    @patch("app.routers.scheduled_workouts.supabase_db.update_scheduled_workout")
    def test_update_scheduled_workout_allows_future_dates(self, update_scheduled) -> None:
        update_scheduled.return_value = _scheduled_row(scheduled_for="2026-10-15")

        response = scheduled_workouts.update_scheduled_workout(
            "scheduled-1",
            ScheduledWorkoutUpdateRequest(scheduled_for="2026-10-15"),
            profile_id="user-1",
        )

        self.assertEqual(response.scheduled_for, "2026-10-15")
        update_scheduled.assert_called_once()
        self.assertEqual(
            update_scheduled.call_args.kwargs["fields"]["scheduled_for"],
            "2026-10-15",
        )

    @patch("app.routers.saved_workouts.supabase_db.create_or_update_saved_workout")
    def test_save_imported_workout_has_no_freemium_cap(self, save_workout) -> None:
        save_workout.return_value = _saved_workout_row(job_id="job-1")

        response = saved_workouts.save_workout_for_later(
            SavedWorkoutUpsertRequest(title="Imported Push", job_id="job-1"),
            profile_id="user-1",
        )

        self.assertEqual(response.job_id, "job-1")
        save_workout.assert_called_once()


class FitfoProAccessTests(unittest.TestCase):
    @patch("app.services.fitfo_pro_access.subscription_state.user_has_active_pro", return_value=True)
    def test_subscription_state_grants_pro_access(self, user_has_active_pro) -> None:
        self.assertTrue(fitfo_pro_access.profile_has_fitfo_pro_access({"id": "user-1"}))
        user_has_active_pro.assert_called_once_with("user-1")

    @patch(
        "app.services.fitfo_pro_access.subscription_state.user_has_active_pro",
        side_effect=RuntimeError("db unavailable"),
    )
    def test_subscription_state_failure_falls_back_to_free(self, _user_has_active_pro) -> None:
        self.assertFalse(fitfo_pro_access.profile_has_fitfo_pro_access({"id": "user-1"}))


if __name__ == "__main__":
    unittest.main()
