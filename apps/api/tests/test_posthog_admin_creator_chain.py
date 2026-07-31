"""Creator funnels skip mid-step gates that static landings never fired."""

from __future__ import annotations

import unittest
from unittest.mock import patch

from app.services import posthog_admin


class CreatorFunnelChainTests(unittest.TestCase):
    def test_creator_funnel_orders_landing_checkout_trial_without_contact_gate(
        self,
    ) -> None:
        # Chain for creators: landing → checkout → trial (contact/application optional).
        people_row = [100, 30, 12]  # view → checkout → trial
        raw_rows = [
            ["landing_page_opened", 130, 100],
            ["checkout_started", 385, 278],
            ["purchase_completed", 14, 12],
            ["free_trial_started", 0, 0],
        ]
        signup_people = [[2]]
        signup_events = [[2]]
        recent = [
            ["2026-07-28T10:00:00Z", "a@example.com", "A", "id-a"],
        ]
        intent_uniq = [[0]]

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
                # optional raw uniq for contact + application (empty)
                [[0]],
                [[0]],
            ],
        ):
            result = posthog_admin.get_2on1_funnel_summary(days=30, source="jesse")

        steps = {s["event"]: s for s in result["steps"]}
        # Checkout and trial must show ordered people (not zeroed by missing contact).
        self.assertEqual(steps["landing_page_opened"]["people"], 100)
        self.assertEqual(steps["checkout_started"]["people"], 30)
        self.assertEqual(steps["free_trial_started"]["people"], 12)
        self.assertEqual(result["totals"]["trials_started"], 12)
        hard = [
            s["people"]
            for s in result["steps"]
            if s["kind"] == "ordered"
            and s["event"]
            in {
                "landing_page_opened",
                "checkout_started",
                "free_trial_started",
                "signed_up",
            }
        ]
        self.assertEqual(hard, sorted(hard, reverse=True))
