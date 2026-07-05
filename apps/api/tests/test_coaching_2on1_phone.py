"""Tests for 2:1 presale phone matching (10-digit vs +1 E.164)."""

from __future__ import annotations

import unittest
from unittest.mock import MagicMock, patch

from app.services.coaching_2on1_inbound import (
    find_leads_by_phone,
    phone_candidates,
    phones_equivalent,
    query_presale_leads_by_phone,
)


class TestPhoneCandidates(unittest.TestCase):
    def test_ten_digit_includes_e164(self) -> None:
        c = phone_candidates("9145225446")
        self.assertIn("9145225446", c)
        self.assertIn("+19145225446", c)

    def test_e164_includes_ten_digit(self) -> None:
        c = phone_candidates("+19145225446")
        self.assertIn("9145225446", c)
        self.assertIn("+19145225446", c)

    def test_formatted_inbound(self) -> None:
        c = phone_candidates("+1 (914) 522-5446")
        self.assertIn("9145225446", c)
        self.assertIn("+19145225446", c)

    def test_australian_mobile_candidates(self) -> None:
        c = phone_candidates("0412345678")
        self.assertIn("+61412345678", c)
        self.assertIn("0412345678", c)


class TestPhonesEquivalent(unittest.TestCase):
    def test_ten_vs_e164(self) -> None:
        self.assertTrue(phones_equivalent("9145225446", "+19145225446"))
        self.assertTrue(phones_equivalent("+19145225446", "9145225446"))

    def test_different_numbers(self) -> None:
        self.assertFalse(phones_equivalent("9145225446", "+19145550100"))


class TestQueryPresaleLeadsByPhone(unittest.TestCase):
    def test_fallback_matches_mismatched_storage_format(self) -> None:
        stored_rows = [
            {
                "id": "lead-1",
                "name": "Arjun",
                "phone": "9145225446",
                "created_at": "2026-06-01T00:00:00Z",
            },
            {
                "id": "lead-2",
                "name": "Other",
                "phone": "+19145550100",
                "created_at": "2026-06-02T00:00:00Z",
            },
        ]
        mock_table = MagicMock()
        mock_in = MagicMock()
        mock_in.execute.return_value = MagicMock(data=[])
        mock_table.select.return_value.in_.return_value.order.return_value.limit.return_value = (
            mock_in
        )

        with patch(
            "app.services.coaching_2on1_inbound.get_coaching_supabase",
            return_value=MagicMock(table=MagicMock(return_value=mock_table)),
        ):
            with patch(
                "app.services.coaching_2on1_inbound.fetch_all_rows",
                return_value=stored_rows,
            ):
                rows = query_presale_leads_by_phone(
                    "+19145225446",
                    "id, name, phone, created_at",
                    limit=1,
                )
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["id"], "lead-1")

    def test_find_leads_by_phone_uses_fallback(self) -> None:
        with patch(
            "app.services.coaching_2on1_inbound.query_presale_leads_by_phone",
            return_value=[{"id": "x", "phone": "9145225446"}],
        ) as mock_query:
            rows = find_leads_by_phone("+19145225446")
        mock_query.assert_called_once()
        self.assertEqual(rows[0]["id"], "x")


if __name__ == "__main__":
    unittest.main()
