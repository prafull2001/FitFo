from unittest import TestCase
from unittest.mock import Mock, patch

from app.services import posthog_server


class PostHogServerCaptureTests(TestCase):
    def test_noops_when_public_project_config_is_missing(self) -> None:
        with patch.dict("os.environ", {}, clear=True), patch(
            "app.services.posthog_server.httpx.post"
        ) as post:
            captured = posthog_server.capture(
                "account_created_server",
                distinct_id="user-1",
            )

        self.assertFalse(captured)
        post.assert_not_called()

    def test_sends_idempotent_server_event(self) -> None:
        response = Mock()
        response.raise_for_status.return_value = None
        with patch.dict(
            "os.environ",
            {
                "POSTHOG_PROJECT_TOKEN": "phc_test",
                "POSTHOG_HOST": "https://us.i.posthog.com/",
            },
            clear=True,
        ), patch(
            "app.services.posthog_server.httpx.post",
            return_value=response,
        ) as post:
            captured = posthog_server.capture(
                "workout_saved_server",
                distinct_id="user-1",
                properties={"exercise_count": 4},
                insert_id="workout_saved:workout-1",
            )

        self.assertTrue(captured)
        post.assert_called_once_with(
            "https://us.i.posthog.com/i/v0/e/",
            json={
                "api_key": "phc_test",
                "event": "workout_saved_server",
                "properties": {
                    "distinct_id": "user-1",
                    "$lib": "fitfo-api",
                    "exercise_count": 4,
                    "$insert_id": "workout_saved:workout-1",
                },
            },
            timeout=5.0,
        )
