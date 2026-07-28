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

    def test_2on1_funnel_is_strictly_ordered_and_maps_legacy_names(self) -> None:
        # First _run_hogql call = ordered per-person step counts (s0..s4);
        # second = raw event totals used only for the "N events" readout.
        people_row = [100, 40, 12, 12, 5]
        events_rows = [
            ["landing_page_opened", 130],
            ["join_now_clicked", 55],
            ["checkout_cta_clicked", 3],  # legacy alias folds into the click step
            ["contact_captured", 14],
            ["email_phone_captured", 2],  # legacy alias folds into the contact step
            ["checkout_started", 13],
            ["purchase_completed", 6],
        ]
        with patch.object(
            posthog_admin,
            "_run_hogql",
            side_effect=[[people_row], events_rows],
        ):
            result = posthog_admin.get_2on1_funnel_summary(days=30)

        steps = result["steps"]
        people = [s["people"] for s in steps]
        # Ordered funnel: never grows step to step (the bug being fixed).
        self.assertEqual(people, sorted(people, reverse=True))
        self.assertEqual(people, [100, 40, 12, 12, 5])
        # Legacy + canonical event names are summed into one step's event count.
        self.assertEqual(steps[1]["events"], 58)  # 55 + 3
        self.assertEqual(steps[2]["events"], 16)  # 14 + 2
        # No conversion can exceed 100%.
        for step in steps:
            self.assertLessEqual(step["conversion_from_prev"], 100.0)
            self.assertLessEqual(step["conversion_from_top"], 100.0)
        self.assertEqual(result["totals"]["views"], 100)
        self.assertEqual(result["totals"]["trials_started"], 5)
        self.assertEqual(result["totals"]["view_to_trial_pct"], 5.0)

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
