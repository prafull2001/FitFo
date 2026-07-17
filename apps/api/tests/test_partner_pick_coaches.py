"""Partner picker includes test coaches hidden from Discover."""

from __future__ import annotations

import unittest
from unittest.mock import MagicMock, patch

from app.services import coaching_public


class _Result:
    def __init__(self, data):
        self.data = data


class PartnerPickCoachesTests(unittest.TestCase):
    def test_includes_test_coaches_and_skips_demo(self):
        rows = [
            {
                "id": "e1",
                "name": "Ethan",
                "handle": "ethan",
                "brand_name": "Ethan Coaching",
                "photo_url": None,
                "pitch": None,
                "listed_in_discover": False,
            },
            {
                "id": "d1",
                "name": "Demo",
                "handle": "demo",
                "brand_name": None,
                "photo_url": None,
                "pitch": None,
                "listed_in_discover": True,
            },
            {
                "id": "j1",
                "name": "Jesse",
                "handle": "jesse",
                "brand_name": "JW",
                "photo_url": "https://x/j.jpg",
                "pitch": "hi",
                "listed_in_discover": True,
            },
        ]
        table = MagicMock()
        table.select.return_value = table
        table.eq.return_value = table
        table.order.return_value = table
        table.execute.return_value = _Result(rows)
        supa = MagicMock()
        supa.table.return_value = table

        with patch.object(coaching_public, "get_coaching_supabase", return_value=supa):
            out = coaching_public.list_partner_pick_coaches()

        ids = [c["id"] for c in out]
        self.assertIn("e1", ids)
        self.assertIn("j1", ids)
        self.assertNotIn("d1", ids)
        ethan = next(c for c in out if c["id"] == "e1")
        self.assertFalse(ethan["listed_in_discover"])


if __name__ == "__main__":
    unittest.main()
