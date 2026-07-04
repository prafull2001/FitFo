from __future__ import annotations

import unittest
from unittest.mock import MagicMock, patch

from app.services import coaching_chat_store


class MissingLikesTableFallbackTests(unittest.TestCase):
    def setUp(self):
        coaching_chat_store._LIKES_TABLE_MISSING = False

    def tearDown(self):
        coaching_chat_store._LIKES_TABLE_MISSING = False

    @patch("app.services.coaching_chat_store.get_coaching_supabase")
    def test_attach_like_fields_when_likes_table_missing(self, get_supabase):
        table = MagicMock()
        table.select.return_value = table
        table.in_.return_value = table
        table.eq.return_value = table
        table.execute.side_effect = Exception(
            "Could not find the table 'public.coaching_chat_message_likes' "
            "in the schema cache (PGRST205)"
        )
        get_supabase.return_value.table.return_value = table

        out = coaching_chat_store.attach_like_fields(
            [{"id": "msg-1", "content": "hello"}],
            profile_id="prof-1",
        )

        self.assertEqual(out[0]["like_count"], 0)
        self.assertFalse(out[0]["liked_by_me"])

    @patch("app.services.coaching_chat_store.get_coaching_supabase")
    def test_toggle_like_noops_when_likes_table_missing(self, get_supabase):
        table = MagicMock()
        table.select.return_value = table
        table.eq.return_value = table
        table.limit.return_value = table
        table.execute.side_effect = Exception(
            "Could not find the table 'public.coaching_chat_message_likes' "
            "in the schema cache (PGRST205)"
        )
        get_supabase.return_value.table.return_value = table

        out = coaching_chat_store.toggle_message_like(
            "msg-1",
            profile_id="prof-1",
        )

        self.assertEqual(
            out,
            {"message_id": "msg-1", "liked": False, "like_count": 0},
        )


if __name__ == "__main__":
    unittest.main()
