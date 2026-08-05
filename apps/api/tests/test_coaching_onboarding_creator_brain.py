"""Coach onboarding starts initial Creator Brain training without blocking publish."""

from __future__ import annotations

import unittest
from unittest import mock

from app.routers import coaching_coach


class OnboardingCreatorBrainTests(unittest.TestCase):
    @staticmethod
    def _body(*, complete: bool = True, tiktok_url: str = ""):
        return coaching_coach.CoachOnboardingRequest(
            complete=complete,
            coach_public_profile={
                "social_links": {"tiktok_url": tiktok_url},
            },
        )

    def test_completed_onboarding_starts_training_from_submitted_tiktok(self):
        url = "https://www.tiktok.com/@Coach.Name?lang=en"
        background_tasks = mock.MagicMock()
        run_build = mock.AsyncMock()
        with (
            mock.patch.object(
                coaching_coach.coaching_creator_brain,
                "get_brain",
                return_value={"status": "idle"},
            ),
            mock.patch.object(
                coaching_coach.coaching_creator_brain,
                "start_build",
                return_value={
                    "status": "running",
                    "source_handle": "Coach.Name",
                    "build_started": True,
                },
            ) as start_build,
            mock.patch.object(
                coaching_coach.coaching_creator_brain,
                "run_build",
                run_build,
            ),
        ):
            started = coaching_coach._maybe_start_creator_brain_training(
                self._body(tiktok_url=url),
                {"id": "coach-1", "handle": "profile-handle"},
                background_tasks,
            )

        self.assertTrue(started)
        start_build.assert_called_once_with(
            {
                "id": "coach-1",
                "handle": "profile-handle",
                "tiktok_url": url,
            },
            "Coach.Name",
        )
        background_tasks.add_task.assert_called_once_with(
            run_build, "coach-1", "Coach.Name"
        )

    def test_incomplete_or_missing_tiktok_does_not_start_training(self):
        background_tasks = mock.MagicMock()
        with mock.patch.object(
            coaching_coach.coaching_creator_brain, "get_brain"
        ) as get_brain:
            incomplete = coaching_coach._maybe_start_creator_brain_training(
                self._body(
                    complete=False,
                    tiktok_url="https://tiktok.com/@coach",
                ),
                {"id": "coach-1"},
                background_tasks,
            )
            missing = coaching_coach._maybe_start_creator_brain_training(
                self._body(), {"id": "coach-1"}, background_tasks
            )

        self.assertFalse(incomplete)
        self.assertFalse(missing)
        get_brain.assert_not_called()
        background_tasks.add_task.assert_not_called()

    def test_running_or_active_brain_is_not_retrained(self):
        for status in ("running", "active", "completed"):
            with self.subTest(status=status):
                background_tasks = mock.MagicMock()
                with (
                    mock.patch.object(
                        coaching_coach.coaching_creator_brain,
                        "get_brain",
                        return_value={"status": status},
                    ),
                    mock.patch.object(
                        coaching_coach.coaching_creator_brain, "start_build"
                    ) as start_build,
                ):
                    started = coaching_coach._maybe_start_creator_brain_training(
                        self._body(tiktok_url="https://tiktok.com/@coach"),
                        {"id": "coach-1"},
                        background_tasks,
                    )

                self.assertFalse(started)
                start_build.assert_not_called()
                background_tasks.add_task.assert_not_called()

    def test_idempotent_start_does_not_schedule_duplicate_work(self):
        background_tasks = mock.MagicMock()
        with (
            mock.patch.object(
                coaching_coach.coaching_creator_brain,
                "get_brain",
                return_value={"status": "idle"},
            ),
            mock.patch.object(
                coaching_coach.coaching_creator_brain,
                "start_build",
                return_value={
                    "status": "running",
                    "source_handle": "coach",
                    "build_started": False,
                },
            ),
        ):
            started = coaching_coach._maybe_start_creator_brain_training(
                self._body(tiktok_url="https://tiktok.com/@coach"),
                {"id": "coach-1"},
                background_tasks,
            )

        self.assertFalse(started)
        background_tasks.add_task.assert_not_called()

    def test_brain_failure_is_swallowed(self):
        background_tasks = mock.MagicMock()
        with (
            mock.patch.object(
                coaching_coach.coaching_creator_brain,
                "get_brain",
                side_effect=RuntimeError("brain storage unavailable"),
            ),
            self.assertLogs(coaching_coach._LOG, level="ERROR"),
        ):
            started = coaching_coach._maybe_start_creator_brain_training(
                self._body(tiktok_url="https://tiktok.com/@coach"),
                {"id": "coach-1"},
                background_tasks,
            )

        self.assertFalse(started)
        background_tasks.add_task.assert_not_called()


if __name__ == "__main__":
    unittest.main()
