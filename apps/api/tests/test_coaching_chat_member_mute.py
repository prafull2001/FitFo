from __future__ import annotations

import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

from tests.coaching_fakes import FakeSupabase


def _iso(delta_seconds: int) -> str:
    return (datetime.now(timezone.utc) + timedelta(seconds=delta_seconds)).isoformat()


class MemberMuteServiceTests(unittest.TestCase):
    def _run(self, db, fn):
        with patch(
            "app.services.coaching_chat_member_mute.get_coaching_supabase",
            return_value=db,
        ):
            return fn()

    def test_set_mute_timed_and_active(self):
        from app.services import coaching_chat_member_mute as svc

        db = FakeSupabase({"coaching_chat_member_mutes": []})
        out = self._run(db, lambda: svc.set_mute("coach-1", "client-1", duration="1h"))
        self.assertIsNotNone(out["muted_until"])

        active = self._run(db, lambda: svc.get_active_mute("coach-1", "client-1"))
        self.assertIsNotNone(active)
        self.assertEqual(active["client_id"], "client-1")

    def test_set_mute_forever_has_no_expiry(self):
        from app.services import coaching_chat_member_mute as svc

        db = FakeSupabase({"coaching_chat_member_mutes": []})
        out = self._run(
            db, lambda: svc.set_mute("coach-1", "client-1", duration="forever")
        )
        self.assertIsNone(out["muted_until"])
        active = self._run(db, lambda: svc.get_active_mute("coach-1", "client-1"))
        self.assertIsNotNone(active)

    def test_invalid_duration_rejected(self):
        from app.services import coaching_chat_member_mute as svc

        db = FakeSupabase({"coaching_chat_member_mutes": []})
        with self.assertRaises(ValueError):
            self._run(db, lambda: svc.set_mute("coach-1", "client-1", duration="5m"))

    def test_expired_mute_is_inactive_and_pruned(self):
        from app.services import coaching_chat_member_mute as svc

        db = FakeSupabase(
            {
                "coaching_chat_member_mutes": [
                    {
                        "coach_id": "coach-1",
                        "client_id": "client-1",
                        "muted_until": _iso(-60),
                    }
                ]
            }
        )
        active = self._run(db, lambda: svc.get_active_mute("coach-1", "client-1"))
        self.assertIsNone(active)
        self.assertEqual(db.tables["coaching_chat_member_mutes"], [])

    def test_clear_mute_removes_row(self):
        from app.services import coaching_chat_member_mute as svc

        db = FakeSupabase(
            {
                "coaching_chat_member_mutes": [
                    {"coach_id": "coach-1", "client_id": "client-1", "muted_until": None}
                ]
            }
        )
        self._run(db, lambda: svc.clear_mute("coach-1", "client-1"))
        self.assertEqual(db.tables["coaching_chat_member_mutes"], [])

    def test_list_mutes_filters_expired(self):
        from app.services import coaching_chat_member_mute as svc

        db = FakeSupabase(
            {
                "coaching_chat_member_mutes": [
                    {"coach_id": "coach-1", "client_id": "client-1", "muted_until": _iso(3600)},
                    {"coach_id": "coach-1", "client_id": "client-2", "muted_until": _iso(-60)},
                    {"coach_id": "coach-1", "client_id": "client-3", "muted_until": None},
                ]
            }
        )
        mutes = self._run(db, lambda: svc.list_mutes("coach-1"))
        self.assertEqual(
            sorted(m["client_id"] for m in mutes), ["client-1", "client-3"]
        )


class MutedMemberSendTests(unittest.TestCase):
    def test_muted_client_cannot_post_in_shared_rooms(self):
        from app.services import coaching_client_chat as svc

        db = FakeSupabase(
            {
                "coaching_clients": [
                    {
                        "id": "client-1",
                        "coach_id": "coach-1",
                        "profile_id": "prof-1",
                        "name": "Arjun",
                        "email": "a@b.com",
                        "whop_user_id": "user_client",
                    }
                ],
            }
        )
        with patch(
            "app.services.coaching_client_chat.get_coaching_supabase", return_value=db
        ), patch(
            # Fall through to the chat module's own roster lookup on the fake db.
            "app.services.coaching_client.ensure_client_for_coach",
            return_value=None,
        ), patch(
            "app.services.coaching_chat_member_mute.get_active_mute",
            return_value={"coach_id": "coach-1", "client_id": "client-1", "muted_until": None},
        ):
            with self.assertRaises(PermissionError) as ctx:
                svc.send_message_for_client(
                    "prof-1", "coach-1", kind="general", content="hi"
                )
        self.assertEqual(str(ctx.exception), "member_muted")

    def test_muted_client_can_still_dm_their_coach(self):
        from app.services import coaching_client_chat as svc

        db = FakeSupabase(
            {
                "coaching_clients": [
                    {
                        "id": "client-1",
                        "coach_id": "coach-1",
                        "profile_id": "prof-1",
                        "name": "Arjun",
                        "email": "a@b.com",
                        "whop_user_id": "user_client",
                    }
                ],
                "coaching_coaches": [{"id": "coach-1", "email": "c@d.com"}],
                "coaching_chat_rooms": [],
            }
        )
        with patch(
            "app.services.coaching_client_chat.get_coaching_supabase", return_value=db
        ), patch(
            "app.services.coaching_chat_store.get_coaching_supabase", return_value=db
        ), patch(
            # Fall through to the chat module's own roster lookup on the fake db.
            "app.services.coaching_client.ensure_client_for_coach",
            return_value=None,
        ), patch(
            "app.services.coaching_chat_member_mute.get_active_mute"
        ) as mute_check:
            out = svc.send_message_for_client(
                "prof-1", "coach-1", kind="direct", content="hi"
            )
        self.assertEqual(out["content"], "hi")
        self.assertEqual(out["user"]["id"], "client:client-1")
        # The direct thread never consults the mute table.
        mute_check.assert_not_called()


if __name__ == "__main__":
    unittest.main()
