"""Tests for Jacob & Nuno shared presale lead merge on the coach cohort."""

from __future__ import annotations

import unittest
from unittest.mock import patch

from app.services.coaching_cohort import (
    _is_jacob_nuno_coach,
    _launch_stats_for_leads,
    _merge_jacob_nuno_2on1_leads,
    coach_can_access_client,
)


class TestJacobNunoCoachDetection(unittest.TestCase):
    def test_handle_match(self) -> None:
        self.assertTrue(_is_jacob_nuno_coach({"id": "x", "handle": "nuno"}))

    def test_email_match(self) -> None:
        self.assertTrue(
            _is_jacob_nuno_coach(
                {"id": "x", "handle": "coach", "email": "nuno@fitfo.app"}
            )
        )

    def test_email_local_part_match(self) -> None:
        self.assertTrue(
            _is_jacob_nuno_coach(
                {"id": "x", "handle": "nuno_coaching", "email": "nuno@gmail.com"}
            )
        )

    def test_unrelated_coach(self) -> None:
        with patch(
            "app.services.coaching_cohort._jacob_nuno_coach_ids",
            return_value=frozenset(),
        ):
            self.assertFalse(
                _is_jacob_nuno_coach(
                    {"id": "other", "handle": "demo", "email": "demo@example.com"}
                )
            )

    def test_coach_id_match(self) -> None:
        with patch(
            "app.services.coaching_cohort._jacob_nuno_coach_ids",
            return_value=frozenset({"nuno-uuid"}),
        ):
            self.assertTrue(
                _is_jacob_nuno_coach(
                    {"id": "nuno-uuid", "handle": "legacy", "email": "x@y.com"}
                )
            )


class TestMergeJacobNunoLeads(unittest.TestCase):
    def test_merges_card_down_presale_rows_for_nuno_email(self) -> None:
        presale = [
            {
                "id": "lead-1",
                "name": "Rohan",
                "phone": "+15555550100",
                "card_saved_at": "2026-06-23T00:00:00Z",
                "created_at": "2026-06-23T00:00:00Z",
            }
        ]
        with patch(
            "app.services.coaching_2on1_blast.list_leads",
            return_value=presale,
        ):
            merged = _merge_jacob_nuno_2on1_leads(
                {"id": "coach-nuno", "handle": "coach", "email": "nuno@fitfo.app"},
                [],
            )
        self.assertEqual(len(merged), 1)
        self.assertEqual(merged[0]["kind"], "2on1_presale")
        self.assertEqual(merged[0]["name"], "Rohan")

    def test_skips_abandoned_checkouts_without_card(self) -> None:
        presale = [
            {
                "id": "lead-abandoned",
                "name": "Salim",
                "phone": "+15555550999",
                "created_at": "2026-07-18T00:00:00Z",
            }
        ]
        with patch(
            "app.services.coaching_2on1_blast.list_leads",
            return_value=presale,
        ):
            merged = _merge_jacob_nuno_2on1_leads(
                {"id": "coach-nuno", "handle": "nuno", "email": "nuno@fitfo.app"},
                [],
            )
        self.assertEqual(merged, [])

    def test_drops_community_waitlist_without_card(self) -> None:
        existing = [
            {
                "id": "community-1",
                "name": "Salim",
                "phone": "+15555550999",
                "kind": "presale",
                "created_at": "2026-07-18T00:00:00Z",
            }
        ]
        with patch(
            "app.services.coaching_2on1_blast.list_leads",
            return_value=[],
        ):
            merged = _merge_jacob_nuno_2on1_leads(
                {"id": "coach-jacob", "handle": "jacob", "email": "jacob@fitfo.app"},
                existing,
            )
        self.assertEqual(merged, [])

    def test_skips_for_unrelated_coach(self) -> None:
        with patch(
            "app.services.coaching_cohort._jacob_nuno_coach_ids",
            return_value=frozenset(),
        ):
            with patch("app.services.coaching_2on1_blast.list_leads") as mock_list:
                merged = _merge_jacob_nuno_2on1_leads(
                    {"id": "other", "handle": "solo", "email": "solo@example.com"},
                    [],
                )
        mock_list.assert_not_called()
        self.assertEqual(merged, [])

    def test_phone_collision_folds_in_2on1_card_stamps(self) -> None:
        existing = [
            {
                "id": "community-1",
                "name": "Aamir",
                "phone": "+16073213337",
                "kind": "presale",
                "created_at": "2026-07-01T00:00:00Z",
            }
        ]
        presale = [
            {
                "id": "2on1-1",
                "name": "Aamir Abdallah",
                "phone": "+16073213337",
                "card_saved_at": "2026-07-10T12:00:00Z",
                "launch_paid_at": "2026-07-10T12:00:00Z",
                "stripe_customer_id": "cus_abc",
                "created_at": "2026-07-10T12:00:00Z",
            }
        ]
        with patch(
            "app.services.coaching_2on1_blast.list_leads",
            return_value=presale,
        ):
            merged = _merge_jacob_nuno_2on1_leads(
                {"id": "coach-jacob", "handle": "jacob", "email": "jacob@fitfo.app"},
                existing,
            )
        self.assertEqual(len(merged), 1)
        self.assertEqual(merged[0]["kind"], "2on1_presale")
        self.assertEqual(merged[0]["card_saved_at"], "2026-07-10T12:00:00Z")
        self.assertEqual(merged[0]["launch_paid_at"], "2026-07-10T12:00:00Z")
        self.assertEqual(merged[0]["status"], "paid")


class TestLaunchStats(unittest.TestCase):
    def test_counts_joined_separately_from_signups(self) -> None:
        stats = _launch_stats_for_leads(
            [
                {"kind": "2on1_presale", "code_redeemed_at": "2026-01-01"},
                {"kind": "2on1_presale", "texted_in_at": "2026-01-02"},
                {"kind": "presale"},
            ]
        )
        self.assertEqual(stats["total"], 2)
        self.assertEqual(stats["joined"], 1)
        self.assertEqual(stats["in_conversation"], 1)


class TestLeadsOnlyOverview(unittest.TestCase):
    def test_skips_roster_and_returns_leads(self) -> None:
        from app.services import coaching_cohort

        coach = {"id": "coach-jacob", "handle": "jacob", "email": "jacob@fitfo.app"}
        presale = [
            {
                "id": "lead-1",
                "name": "Rohan",
                "phone": "+15555550100",
                "created_at": "2026-06-23T00:00:00Z",
            }
        ]
        with patch.object(
            coaching_cohort, "get_coaching_supabase", return_value=object()
        ), patch.object(
            coaching_cohort, "_full_coach", return_value=coach
        ), patch.object(
            coaching_cohort, "_collect_overview_leads", return_value=(presale, 1)
        ), patch.object(
            coaching_cohort, "_safe_rows", return_value=[]
        ), patch.object(
            coaching_cohort.coaching_public,
            "_load_offers",
            return_value=[],
        ), patch.object(
            coaching_cohort.coaching_public,
            "_resolve_coaching_price",
            return_value=(10_000, None),
        ):
            overview = coaching_cohort.get_cohort_overview(coach, leads_only=True)

        self.assertEqual(overview["leads"], presale)
        self.assertEqual(overview["clients"], [])
        self.assertEqual(overview["stats"]["leads"]["total"], 1)
        self.assertIn("launch", overview["stats"])


class TestCoachCanAccessClient(unittest.TestCase):
    def test_jacob_can_access_nuno_client(self) -> None:
        coach = {"id": "jacob-id", "handle": "jacob", "email": "jacob@fitfo.app"}
        with patch(
            "app.services.coaching_cohort.get_coaching_supabase",
            return_value=object(),
        ), patch(
            "app.services.coaching_cohort._jacob_nuno_coach_ids",
            return_value=frozenset({"jacob-id", "nuno-id"}),
        ), patch(
            "app.services.coaching_cohort._safe_rows",
            return_value=[{"id": "client-on-nuno"}],
        ):
            self.assertTrue(coach_can_access_client(coach, "client-on-nuno"))

    def test_unrelated_coach_denied(self) -> None:
        coach = {"id": "other-id", "handle": "solo", "email": "solo@example.com"}
        with patch(
            "app.services.coaching_cohort.get_coaching_supabase",
            return_value=object(),
        ), patch(
            "app.services.coaching_cohort._jacob_nuno_coach_ids",
            return_value=frozenset({"jacob-id", "nuno-id"}),
        ), patch(
            "app.services.coaching_cohort._safe_rows",
            return_value=[],
        ):
            self.assertFalse(coach_can_access_client(coach, "client-on-nuno"))


if __name__ == "__main__":
    unittest.main()
