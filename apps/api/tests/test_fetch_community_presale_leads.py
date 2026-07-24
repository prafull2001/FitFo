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

    def test_saves_manual_texted_for_all_matching_community_presale_rows(self):
        table = MagicMock()
        table.select.return_value = table
        table.update.return_value = table
        table.in_.return_value = table
        table.eq.return_value = table
        table.limit.return_value = table
        table.execute.side_effect = [
            MagicMock(
                data=[
                    {
                        "id": "lead-1",
                        "phone": "+15551234567",
                        "coach_id": "coach-2",
                    }
                ]
            ),
            MagicMock(data=[]),
        ]
        supa = MagicMock()
        supa.table.return_value = table

        with patch(
            "app.services.coaching_public.get_coaching_supabase",
            return_value=supa,
        ), patch(
            "app.services.coaching_public.community_member_coach_ids",
            return_value=["coach-1", "coach-2"],
        ):
            result = coaching_public.set_growth_lead_texted(
                "coach-1",
                "lead-1",
                kind="live_rsvp",
                texted=True,
            )

        self.assertIsNotNone(result)
        assert result is not None
        self.assertIsNotNone(result["notified_at"])
        table.update.assert_called_once()
        self.assertIsNotNone(table.update.call_args.args[0]["notified_at"])
        table.in_.assert_called_with("coach_id", ["coach-1", "coach-2"])
        table.eq.assert_any_call("phone", "+15551234567")

    def test_rejects_manual_texted_for_another_coachs_pipeline_lead(self):
        table = MagicMock()
        table.select.return_value = table
        table.eq.return_value = table
        table.limit.return_value = table
        table.execute.return_value = MagicMock(
            data=[{"id": "lead-1", "assigned_coach_id": "coach-2"}]
        )
        supa = MagicMock()
        supa.table.return_value = table

        with patch(
            "app.services.coaching_public.get_coaching_supabase",
            return_value=supa,
        ):
            result = coaching_public.set_growth_lead_texted(
                "coach-1",
                "lead-1",
                kind="pipeline",
                texted=True,
            )

        self.assertIsNone(result)
        table.update.assert_not_called()

    def test_clears_manual_texted_for_owned_pipeline_lead(self):
        table = MagicMock()
        table.select.return_value = table
        table.update.return_value = table
        table.eq.return_value = table
        table.limit.return_value = table
        table.execute.side_effect = [
            MagicMock(data=[{"id": "lead-1", "assigned_coach_id": "coach-1"}]),
            MagicMock(data=[]),
        ]
        supa = MagicMock()
        supa.table.return_value = table

        with patch(
            "app.services.coaching_public.get_coaching_supabase",
            return_value=supa,
        ):
            result = coaching_public.set_growth_lead_texted(
                "coach-1",
                "lead-1",
                kind="pipeline",
                texted=False,
            )

        self.assertEqual(result["notified_at"], None)
        table.update.assert_called_once_with({"last_contacted_at": None})


if __name__ == "__main__":
    unittest.main()
