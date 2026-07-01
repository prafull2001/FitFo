from __future__ import annotations

import unittest
from unittest.mock import patch

from tests.coaching_fakes import FakeSupabase


class CoachingChatMuteTests(unittest.TestCase):
    def test_set_and_list_mute(self):
        from app.services import coaching_chat_mute as svc

        db = FakeSupabase({"coaching_chat_mutes": []})
        with patch("app.services.coaching_chat_mute.get_coaching_supabase", return_value=db):
            svc.set_mute("prof-1", "coach-1", "general", muted=True)
            rows = svc.list_mutes("prof-1")

        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["coach_id"], "coach-1")
        self.assertEqual(rows[0]["chat_kind"], "general")
        self.assertTrue(rows[0]["muted"])

    def test_is_muted_false_when_unset(self):
        from app.services import coaching_chat_mute as svc

        db = FakeSupabase({"coaching_chat_mutes": []})
        with patch("app.services.coaching_chat_mute.get_coaching_supabase", return_value=db):
            self.assertFalse(svc.is_muted("prof-1", "coach-1", "ask"))

    def test_normalize_community_kind(self):
        from app.services import coaching_chat_mute as svc

        db = FakeSupabase({"coaching_chat_mutes": []})
        with patch("app.services.coaching_chat_mute.get_coaching_supabase", return_value=db):
            svc.set_mute("prof-1", "coach-1", "community", muted=True)
            self.assertTrue(svc.is_muted("prof-1", "coach-1", "general"))


if __name__ == "__main__":
    unittest.main()
