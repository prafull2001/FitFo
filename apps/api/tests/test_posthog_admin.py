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

    def test_2on1_funnel_orders_core_steps_and_exposes_signup(self) -> None:
        # Query order inside get_2on1_funnel_summary:
        # 1) ordered sourced people (view, contact, application, checkout, trial) → s0..s4
        # 2) raw event/people by name
        # 3) signup people join
        # 4) signup events
        # 5) recent trials list
        # 6) intent uniq (join clicks, multiple aliases) — during step assembly
        people_row = [100, 40, 35, 30, 12]  # view → contact → app → checkout → trial
        raw_rows = [
            ["landing_page_opened", 130, 100],
            ["join_now_clicked", 55, 18],
            ["checkout_cta_clicked", 3, 3],
            ["contact_captured", 14, 12],
            ["email_phone_captured", 42, 40],
            ["apply_application_completed", 38, 35],
            ["checkout_started", 33, 30],
            ["purchase_completed", 14, 12],
            ["free_trial_started", 0, 0],
        ]
        signup_people = [[5]]
        signup_events = [[7]]
        recent = [
            ["2026-07-28T10:00:00Z", "a@example.com", "A", "id-a"],
            ["2026-07-27T10:00:00Z", None, None, "019faa93-anon"],
            ["2026-07-26T10:00:00Z", "b@example.com", None, "id-b"],
        ]
        intent_uniq = [[20]]  # uniq across join aliases

        with patch.object(
            posthog_admin,
            "_run_hogql",
            side_effect=[
                [people_row],
                raw_rows,
                signup_people,
                signup_events,
                recent,
                intent_uniq,
            ],
        ):
            result = posthog_admin.get_2on1_funnel_summary(days=30)

        steps = {s["event"]: s for s in result["steps"]}
        # Join is intent (not a gate) — raw uniq, can sit beside the ordered chain.
        self.assertEqual(steps["join_now_clicked"]["kind"], "intent")
        self.assertEqual(steps["join_now_clicked"]["people"], 20)
        # Ordered chain never grows step to step.
        ordered = [s for s in result["steps"] if s["kind"] == "ordered"]
        people = [s["people"] for s in ordered]
        self.assertEqual(people, sorted(people, reverse=True))
        self.assertEqual(
            [s["event"] for s in ordered],
            [
                "landing_page_opened",
                "contact_captured",
                "apply_application_completed",
                "checkout_started",
                "free_trial_started",
                "signed_up",
            ],
        )
        self.assertEqual(steps["free_trial_started"]["people"], 12)
        self.assertEqual(steps["signed_up"]["people"], 5)
        self.assertEqual(result["totals"]["views"], 100)
        self.assertEqual(result["totals"]["trials_started"], 12)
        self.assertEqual(result["totals"]["signed_up"], 5)
        self.assertEqual(result["totals"]["view_to_trial_pct"], 12.0)
        # Anonymous / email-only rows are dropped — name + email required.
        self.assertEqual(len(result["recent_trials"]), 1)
        self.assertEqual(result["recent_trials"][0]["email"], "a@example.com")
        self.assertEqual(result["recent_trials"][0]["name"], "A")
        for step in result["steps"]:
            self.assertLessEqual(step["conversion_from_prev"], 100.0)
            self.assertLessEqual(step["conversion_from_top"], 100.0)

    def test_creator_funnel_matches_handle_when_source_missing(self) -> None:
        """Creator landings historically set handle but left source null."""
        queries: list[str] = []

        def _capture(query: str):
            queries.append(query)
            # Minimal stubs for each call site in get_2on1_funnel_summary.
            if "AS s0" in query:
                return [[10, 4, 3, 2, 1]]
            if "GROUP BY event" in query:
                return [
                    ["landing_page_opened", 12, 10],
                    ["checkout_started", 4, 3],
                    ["purchase_completed", 1, 1],
                ]
            if "INNER JOIN signups" in query:
                return [[0]]
            if "ORDER BY last_at DESC" in query:
                return []
            if "uniq(person_id)" in query:
                return [[2]]
            return [[0]]

        with patch.object(posthog_admin, "_run_hogql", side_effect=_capture):
            result = posthog_admin.get_2on1_funnel_summary(days=30, source="jesse")

        self.assertTrue(queries)
        self.assertTrue(
            any(
                "properties.handle = 'jesse'" in q and "properties.source = 'jesse'" in q
                for q in queries
            ),
            msg="expected HogQL to attribute via source OR handle",
        )
        self.assertEqual(result["source"], "jesse")
        self.assertEqual(result["totals"]["views"], 10)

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


class IdentifiedTrialRowTests(TestCase):
    def test_requires_name_and_email(self) -> None:
        self.assertIsNone(
            posthog_admin._identified_trial_row(
                ["2026-07-28T10:00:00Z", None, None, "019faa93-anon"]
            )
        )
        self.assertIsNone(
            posthog_admin._identified_trial_row(
                ["2026-07-28T10:00:00Z", "a@example.com", None, "a@example.com"]
            )
        )
        row = posthog_admin._identified_trial_row(
            ["2026-07-28T10:00:00Z", "A@Example.com", "Jake", "anon-id"]
        )
        assert row is not None
        self.assertEqual(row["email"], "a@example.com")
        self.assertEqual(row["name"], "Jake")

    def test_uses_email_distinct_id_when_person_email_missing(self) -> None:
        row = posthog_admin._identified_trial_row(
            ["2026-07-28T10:00:00Z", None, "Mario", "mario@example.com"]
        )
        assert row is not None
        self.assertEqual(row["email"], "mario@example.com")
