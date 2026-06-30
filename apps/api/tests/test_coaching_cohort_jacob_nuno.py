"""Tests for Jacob & Nuno shared presale lead merge on the coach cohort."""

from __future__ import annotations

import unittest
from unittest.mock import patch

from app.services.coaching_cohort import (
    _is_jacob_nuno_coach,
    _launch_stats_for_leads,
    _merge_jacob_nuno_2on1_leads,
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
    def test_merges_presale_rows_for_nuno_email(self) -> None:
        presale = [
            {
                "id": "lead-1",
                "name": "Rohan",
                "phone": "+15555550100",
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


if __name__ == "__main__":
    unittest.main()
