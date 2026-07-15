from __future__ import annotations

import unittest
from unittest.mock import MagicMock, patch

from app.services import coaching_public


class FetchCommunityPresaleLeadsTests(unittest.TestCase):
    def test_falls_back_when_audience_quiz_column_missing(self):
        lead = {
            "id": "lead-1",
            "name": "Alex",
            "phone": "+15551234567",
            "email": "alex@example.com",
            "source": "presale",
            "created_at": "2026-01-01T00:00:00Z",
        }
        table = MagicMock()
        table.select.return_value = table
        table.in_.return_value = table
        table.order.return_value = table
        table.execute.side_effect = [
            Exception('column coaching_presale_leads.card_saved_at does not exist'),
            Exception('column coaching_presale_leads.card_saved_at does not exist'),
            Exception('column coaching_presale_leads.audience_quiz does not exist'),
            MagicMock(data=[lead]),
        ]
        supa = MagicMock()
        supa.table.return_value = table

        with patch(
            "app.services.coaching_public.get_coaching_supabase",
            return_value=supa,
        ), patch(
            "app.services.coaching_public.community_member_coach_ids",
            return_value=["coach-1"],
        ):
            rows = coaching_public.fetch_community_presale_leads("coach-1")

        self.assertEqual(rows, [lead])
        self.assertEqual(table.select.call_count, 4)
        self.assertIn("audience_quiz", table.select.call_args_list[0].args[0])
        self.assertNotIn("audience_quiz", table.select.call_args_list[1].args[0])


if __name__ == "__main__":
    unittest.main()
