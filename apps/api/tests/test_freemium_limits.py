import unittest
from unittest.mock import patch

from fastapi import HTTPException

from app.routers import saved_workouts, scheduled_workouts, user_custom_exercises
from app.schemas.scheduled_workouts import (
    ScheduledWorkoutCreateRequest,
    ScheduledWorkoutUpdateRequest,
)
from app.schemas.workout_persistence import (
    SavedWorkoutUpsertRequest,
    UserCustomExerciseCreateRequest,
)
from app.services import fitfo_pro_access, freemium_limits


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


def _free_profile():
    return {"id": "user-1"}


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


class SavedWorkoutFreemiumLimitTests(unittest.TestCase):
    @patch("app.routers.saved_workouts.supabase_db.create_or_update_saved_workout")
    @patch("app.services.freemium_limits.supabase_db.count_saved_workouts", return_value=5)
    @patch(
        "app.services.freemium_limits.fitfo_pro_access.profile_has_fitfo_pro_access",
        return_value=False,
    )
    @patch(
        "app.services.freemium_limits.supabase_db.get_profile_by_id",
        return_value=_free_profile(),
    )
    @patch(
        "app.services.freemium_limits.supabase_db.saved_import_exists_for_workout",
        return_value=False,
    )
    def test_free_user_hits_save_limit_on_sixth_new_workout(
        self,
        _exists,
        _profile,
        _pro,
        _count,
        save_workout,
    ) -> None:
        with self.assertRaises(HTTPException) as ctx:
            saved_workouts.save_workout_for_later(
                SavedWorkoutUpsertRequest(title="Imported Push", job_id="job-6"),
                profile_id="user-1",
            )

        self.assertEqual(ctx.exception.status_code, 402)
        save_workout.assert_not_called()

    @patch("app.routers.saved_workouts.supabase_db.create_or_update_saved_workout")
    @patch("app.services.freemium_limits.supabase_db.count_saved_workouts", return_value=5)
    @patch(
        "app.services.freemium_limits.fitfo_pro_access.profile_has_fitfo_pro_access",
        return_value=True,
    )
    @patch(
        "app.services.freemium_limits.supabase_db.get_profile_by_id",
        return_value=_free_profile(),
    )
    def test_pro_user_bypasses_save_limit(
        self,
        _profile,
        _pro,
        _count,
        save_workout,
    ) -> None:
        save_workout.return_value = _saved_workout_row(job_id="job-5")

        response = saved_workouts.save_workout_for_later(
            SavedWorkoutUpsertRequest(title="Imported Push", job_id="job-5"),
            profile_id="user-1",
        )

        self.assertEqual(response.job_id, "job-5")
        save_workout.assert_called_once()

    @patch("app.routers.saved_workouts.supabase_db.create_or_update_saved_workout")
    @patch("app.services.freemium_limits.supabase_db.count_saved_workouts", return_value=5)
    @patch(
        "app.services.freemium_limits.fitfo_pro_access.profile_has_fitfo_pro_access",
        return_value=False,
    )
    @patch(
        "app.services.freemium_limits.supabase_db.get_profile_by_id",
        return_value=_free_profile(),
    )
    @patch(
        "app.services.freemium_limits.supabase_db.saved_import_exists_for_workout",
        return_value=True,
    )
    def test_updating_existing_workout_id_allowed_at_cap(
        self,
        _exists,
        _profile,
        _pro,
        _count,
        save_workout,
    ) -> None:
        save_workout.return_value = _saved_workout_row(
            workout_id="workout-1",
            job_id="job-1",
        )

        response = saved_workouts.save_workout_for_later(
            SavedWorkoutUpsertRequest(
                title="Updated Push",
                workout_id="workout-1",
                job_id="job-1",
            ),
            profile_id="user-1",
        )

        self.assertEqual(response.workout_id, "workout-1")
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


class CustomExerciseLimitTests(unittest.TestCase):
    @patch(
        "app.services.freemium_limits.fitfo_pro_access.profile_has_fitfo_pro_access",
        return_value=False,
    )
    @patch(
        "app.services.freemium_limits.supabase_db.get_profile_by_id",
        return_value=_free_profile(),
    )
    @patch(
        "app.services.freemium_limits.supabase_db.count_user_custom_exercises",
        return_value=4,
    )
    def test_assert_blocks_fifth_custom_exercise(self, _count, _profile, _pro) -> None:
        with self.assertRaises(HTTPException) as ctx:
            freemium_limits.assert_can_create_custom_exercise("user-1")
        self.assertEqual(ctx.exception.status_code, 402)

    @patch("app.routers.user_custom_exercises.supabase_db.create_user_custom_exercise")
    @patch("app.routers.user_custom_exercises.supabase_db.list_user_custom_exercises")
    @patch(
        "app.routers.user_custom_exercises.freemium_limits.assert_can_create_custom_exercise",
    )
    def test_create_skips_limit_for_existing_name(
        self,
        assert_limit,
        list_custom,
        create_custom,
    ) -> None:
        list_custom.return_value = [
            {
                "id": "custom-1",
                "user_id": "user-1",
                "name": "Landmine Twist",
                "muscle_group": "core",
                "created_at": None,
                "updated_at": None,
            }
        ]
        create_custom.return_value = list_custom.return_value[0]

        response = user_custom_exercises.create_user_custom_exercise(
            UserCustomExerciseCreateRequest(name="Landmine Twist", muscle_group="core"),
            profile_id="user-1",
        )

        self.assertEqual(response.name, "Landmine Twist")
        assert_limit.assert_not_called()
        create_custom.assert_called_once()


if __name__ == "__main__":
    unittest.main()
