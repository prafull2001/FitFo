from unittest import TestCase
from unittest.mock import patch

from app.services import posthog_admin


class PostHogAdminSummaryTests(TestCase):
    def test_groups_taps_by_stable_button_label_and_screen(self) -> None:
        events = [
            {
                "distinct_id": "user-1",
                "timestamp": "2026-07-24T10:00:00Z",
                "properties": {
                    "screen_name": "saved",
                    "$elements": [
                        {"tag_name": "Text", "$el_text": "Save"},
                        {"tag_name": "View", "attr__testID": "save-workout"},
                    ],
                },
            },
            {
                "distinct_id": "user-2",
                "timestamp": "2026-07-24T11:00:00Z",
                "properties": {
                    "screen_name": "saved",
                    "$elements": [
                        {"tag_name": "View", "attr__testID": "save-workout"}
                    ],
                },
            },
            {
                "distinct_id": "user-1",
                "timestamp": "2026-07-24T09:00:00Z",
                "properties": {
                    "active_tab": "coaching",
                    "$elements": [
                        {
                            "tag_name": "View",
                            "attr__accessibilityLabel": "Open coaching",
                        }
                    ],
                },
            },
        ]

        with patch.object(
            posthog_admin,
            "_fetch_autocapture_events",
            return_value=(events, False),
        ):
            result = posthog_admin.get_button_tap_summary(days=30, limit=10)

        self.assertTrue(result["configured"])
        self.assertEqual(result["totals"], {
            "taps": 3,
            "unique_users": 2,
            "buttons": 2,
        })
        self.assertEqual(
            result["rows"][0],
            {
                "button": "save-workout",
                "screen": "saved",
                "taps": 2,
                "unique_users": 2,
                "last_tapped_at": "2026-07-24T11:00:00Z",
            },
        )

    def test_reports_exact_missing_admin_configuration(self) -> None:
        with patch.dict("os.environ", {}, clear=True):
            with self.assertRaises(
                posthog_admin.PostHogAdminNotConfiguredError
            ) as context:
                posthog_admin._config()

        self.assertEqual(
            context.exception.missing,
            [
                "POSTHOG_PERSONAL_API_KEY",
                "POSTHOG_PROJECT_ID",
                "POSTHOG_API_HOST",
            ],
        )
