from __future__ import annotations

import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app
from app.routers.deps import require_profile_id
from app.services import whop_chat
from tests.coaching_fakes import FakeSupabase


def _db(clients=None, rooms=None):
    return FakeSupabase(
        {
            "coaching_clients": clients
            if clients is not None
            else [
                {
                    "id": "client-1",
                    "coach_id": "coach-1",
                    "profile_id": "prof-1",
                    "name": "Arjun",
                    "email": "a@b.com",
                    "whop_user_id": None,
                }
            ],
            "coaching_coaches": [
                {"id": "coach-1", "email": "coach@example.com"},
            ],
            "coaching_chat_rooms": rooms or [],
            "coaching_entitlements": [
                {
                    "id": "ent-1",
                    "profile_id": "prof-1",
                    "coach_id": "coach-1",
                    "client_id": "client-1",
                    "access_active": True,
                }
            ],
        }
    )


def _run(db, fn):
    with patch(
        "app.services.coaching_client_chat.get_coaching_supabase", return_value=db
    ):
        return fn()


class ClientChatServiceTests(unittest.TestCase):
    def test_ensure_client_whop_user_enrolls_and_persists(self):
        from app.services import coaching_client_chat as svc

        db = _db()
        with patch(
            "app.services.coaching_client_chat.whop_chat.ensure_whop_user",
            return_value="whop-user-1",
        ):
            out = _run(db, lambda: svc.ensure_client_whop_user("client-1"))
        self.assertEqual(out, "whop-user-1")
        self.assertEqual(db.tables["coaching_clients"][0]["whop_user_id"], "whop-user-1")

    def test_ensure_client_whop_user_loads_email_from_client_row(self):
        from app.services import coaching_client_chat as svc

        db = _db()
        with patch(
            "app.services.coaching_client_chat.whop_chat.ensure_whop_user",
            return_value="whop-user-1",
        ) as enroll:
            _run(db, lambda: svc.ensure_client_whop_user("client-1"))
        _, kwargs = enroll.call_args
        self.assertEqual(kwargs["email"], "a@b.com")
        self.assertEqual(kwargs["fitfo_id"], "client-1")
        self.assertTrue(kwargs["require_email"])

    def test_ensure_client_whop_user_reuses_existing(self):
        from app.services import coaching_client_chat as svc

        db = _db(
            clients=[
                {
                    "id": "client-1",
                    "coach_id": "coach-1",
                    "profile_id": "prof-1",
                    "name": "Rohan",
                    "email": "a@b.com",
                    "whop_user_id": "already",
                }
            ]
        )
        with patch(
            "app.services.coaching_client_chat.whop_chat.ensure_whop_user"
        ) as enroll, patch(
            "app.services.coaching_client_chat.whop_chat.sync_user_display_name"
        ) as sync_name:
            out = _run(db, lambda: svc.ensure_client_whop_user("client-1"))
        self.assertEqual(out, "already")
        enroll.assert_not_called()
        sync_name.assert_called_once()

    def test_shared_room_seeds_coach_client_and_room_placeholder(self):
        # Whop dedupes DMs by exact member set, so each shared room carries a
        # distinct per-room placeholder member — otherwise general/announcement/ask
        # (all seeded with [coach, client]) would collapse into one conversation.
        from app.services import coaching_client_chat as svc

        def _enroll(**kwargs):
            fitfo_id = str(kwargs.get("fitfo_id") or "")
            return "user_room_general" if fitfo_id.startswith("room:") else "user_client"

        db = _db()
        with patch(
            "app.services.coaching_client_chat.coaching_chat.ensure_coach_whop_user",
            return_value="user_coach",
        ), patch(
            "app.services.coaching_client_chat.whop_chat.ensure_whop_user",
            side_effect=_enroll,
        ) as enroll, patch(
            "app.services.coaching_client_chat.whop_chat.create_dm_channel",
            return_value="dms_feed_general",
        ) as create_dm, patch(
            "app.services.coaching_client_chat.whop_chat.configure_chat_channel"
        ):
            out = _run(
                db,
                lambda: svc.ensure_shared_chat_room(
                    "coach-1", "general", client_id="client-1"
                ),
            )
        self.assertEqual(out["whop_channel_id"], "dms_feed_general")
        self.assertEqual(out["room_type"], "general")
        self.assertEqual(out["whop_channel_type"], "dm")
        self.assertEqual(out.get("whop_community_user_id"), "user_room_general")
        create_dm.assert_called_once_with(
            user_ids=["user_coach", "user_room_general", "user_client"],
            name="General",
        )
        # The client and the room placeholder are enrolled.
        placeholder_ids = [
            kwargs["fitfo_id"] for _, kwargs in enroll.call_args_list
        ]
        self.assertIn("client-1", placeholder_ids)
        self.assertIn("room:coach-1:general", placeholder_ids)
        room_calls = [
            kwargs
            for _, kwargs in enroll.call_args_list
            if str(kwargs.get("fitfo_id") or "").startswith("room:")
        ]
        self.assertEqual(len(room_calls), 1)
        self.assertEqual(
            room_calls[0]["email"],
            whop_chat.room_placeholder_email(coach_id="coach-1", room_type="general"),
        )

    def test_shared_room_defers_channel_without_a_client(self):
        from app.services import coaching_client_chat as svc

        db = _db()
        with patch(
            "app.services.coaching_client_chat.coaching_chat.ensure_coach_whop_user"
        ) as coach, patch(
            "app.services.coaching_client_chat.whop_chat.create_dm_channel"
        ) as create_dm:
            out = _run(db, lambda: svc.ensure_shared_chat_room("coach-1", "general"))
        self.assertIsNone(out.get("whop_channel_id"))
        coach.assert_not_called()
        create_dm.assert_not_called()
        self.assertEqual(len(db.tables["coaching_chat_rooms"]), 1)

    def test_mint_token_requires_link(self):
        from app.services import coaching_client_chat as svc

        db = _db(clients=[])
        with self.assertRaises(PermissionError):
            _run(db, lambda: svc.mint_client_chat_token("prof-1"))

    def test_community_room_created_when_missing(self):
        from app.services import coaching_client_chat as svc

        def _enroll(**kwargs):
            fitfo_id = str(kwargs.get("fitfo_id") or "")
            return "user_room_general" if fitfo_id.startswith("room:") else "user_client"

        db = _db()
        with patch(
            "app.services.coaching_client_chat.coaching_chat.ensure_coach_whop_user",
            return_value="user_coach",
        ), patch(
            "app.services.coaching_client_chat.whop_chat.ensure_whop_user",
            side_effect=_enroll,
        ), patch(
            "app.services.coaching_client_chat.whop_chat.create_dm_channel",
            return_value="dms_feed_community",
        ) as create_dm, patch(
            "app.services.coaching_client_chat.whop_chat.configure_chat_channel"
        ):
            out = _run(
                db, lambda: svc.get_or_create_community_room("coach-1", "client-1")
            )
        self.assertEqual(out["whop_channel_id"], "dms_feed_community")
        self.assertEqual(out["room_type"], "general")
        self.assertEqual(out["whop_channel_type"], "dm")
        self.assertEqual(out.get("whop_community_user_id"), "user_room_general")
        create_dm.assert_called_once_with(
            user_ids=["user_coach", "user_room_general", "user_client"],
            name="General",
        )
        self.assertEqual(len(db.tables["coaching_chat_rooms"]), 1)

    def test_community_room_reused_adds_client_to_existing_dm(self):
        from app.services import coaching_client_chat as svc

        rooms = [
            {
                "id": "room-1",
                "coach_id": "coach-1",
                "client_id": None,
                "name": "General",
                "room_type": "general",
                "whop_channel_type": "dm",
                "whop_channel_id": "dms_feed_existing",
            }
        ]
        db = _db(rooms=rooms)
        with patch(
            "app.services.coaching_client_chat.coaching_chat.ensure_coach_whop_user",
            return_value="user_coach",
        ), patch(
            "app.services.coaching_client_chat.whop_chat.ensure_whop_user",
            return_value="user_client",
        ), patch(
            "app.services.coaching_client_chat.whop_chat.add_dm_member"
        ) as add_member, patch(
            "app.services.coaching_client_chat.whop_chat.create_dm_channel"
        ) as create_dm, patch(
            "app.services.coaching_client_chat.whop_chat.configure_chat_channel"
        ):
            out = _run(
                db, lambda: svc.get_or_create_community_room("coach-1", "client-1")
            )
        self.assertEqual(out["whop_channel_id"], "dms_feed_existing")
        self.assertEqual(out["whop_channel_type"], "dm")
        add_member.assert_called_once_with(
            channel_id="dms_feed_existing", user_id="user_client"
        )
        create_dm.assert_not_called()

    def test_direct_room_created_for_client(self):
        from app.services import coaching_client_chat as svc

        db = _db()
        with patch(
            "app.services.coaching_client_chat.coaching_chat.ensure_coach_whop_user",
            return_value="user_coach",
        ), patch(
            "app.services.coaching_client_chat.whop_chat.ensure_whop_user",
            return_value="user_client",
        ), patch(
            "app.services.coaching_client_chat.whop_chat.create_dm_channel",
            return_value="dms_feed_d",
        ):
            out = _run(db, lambda: svc.get_or_create_direct_room("coach-1", "client-1"))
        self.assertEqual(out["whop_channel_id"], "dms_feed_d")
        self.assertEqual(out["room_type"], "private")
        self.assertEqual(out["whop_channel_type"], "dm")
        self.assertEqual(out["client_id"], "client-1")

    def test_existing_direct_room_is_migrated_to_a_dm(self):
        from app.services import coaching_client_chat as svc

        rooms = [
            {
                "id": "room-1",
                "coach_id": "coach-1",
                "client_id": "client-1",
                "name": "Coach Chat",
                "room_type": "private",
                "whop_channel_type": "channel",
                "whop_experience_id": "exp_old",
                "whop_channel_id": "chat_feed_old",
            }
        ]
        db = _db(rooms=rooms)
        with patch(
            "app.services.coaching_client_chat.coaching_chat.ensure_coach_whop_user",
            return_value="user_coach",
        ), patch(
            "app.services.coaching_client_chat.whop_chat.ensure_whop_user",
            return_value="user_client",
        ), patch(
            "app.services.coaching_client_chat.whop_chat.create_dm_channel",
            return_value="dms_feed_new",
        ) as create_dm:
            out = _run(db, lambda: svc.get_or_create_direct_room("coach-1", "client-1"))

        self.assertEqual(out["whop_channel_id"], "dms_feed_new")
        self.assertEqual(out["whop_channel_type"], "dm")
        self.assertIsNone(out["whop_experience_id"])
        create_dm.assert_called_once_with(
            user_ids=["user_coach", "user_client"], name="Coach Chat"
        )


class ClientChatRouterTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)
        app.dependency_overrides[require_profile_id] = lambda: "prof-1"

    def tearDown(self):
        app.dependency_overrides.pop(require_profile_id, None)

    def test_config(self):
        with patch(
            "app.routers.coaching_client_chat.whop_chat.is_configured", return_value=True
        ):
            resp = self.client.get("/coaching/client/chat/config")
        self.assertEqual(resp.status_code, 200)
        self.assertTrue(resp.json()["enabled"])

    def test_token(self):
        with patch(
            "app.routers.coaching_client_chat.whop_chat.is_configured", return_value=True
        ), patch(
            "app.routers.coaching_client_chat.coaching_client_chat.mint_client_chat_token",
            return_value="tok-123",
        ):
            resp = self.client.post("/coaching/client/chat/token")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["token"], "tok-123")

    def test_community_open_gated(self):
        with patch(
            "app.routers.coaching_client_chat.whop_chat.is_configured", return_value=True
        ), patch(
            "app.routers.coaching_client_chat.coaching_entitlements.require_entitlement",
            side_effect=PermissionError(),
        ):
            resp = self.client.post(
                "/coaching/client/chat/community/open", json={"coach_id": "coach-x"}
            )
        self.assertEqual(resp.status_code, 403)

    def test_community_open_returns_channel(self):
        with patch(
            "app.routers.coaching_client_chat.whop_chat.is_configured", return_value=True
        ), patch(
            "app.routers.coaching_client_chat.coaching_entitlements.require_entitlement",
            return_value={"id": "ent-1", "client_id": "client-1"},
        ), patch(
            "app.routers.coaching_client_chat.coaching_client_chat.get_or_create_community_room",
            return_value={"id": "room-1", "whop_channel_id": "chat_feed_1"},
        ):
            resp = self.client.post(
                "/coaching/client/chat/community/open", json={"coach_id": "coach-1"}
            )
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["whop_channel_id"], "chat_feed_1")

    def test_native_chat_messages_are_returned(self):
        with patch(
            "app.routers.coaching_client_chat.whop_chat.is_configured", return_value=True
        ), patch(
            "app.routers.coaching_client_chat.coaching_entitlements.require_entitlement",
            return_value={"id": "ent-1", "client_id": "client-1"},
        ), patch(
            "app.routers.coaching_client_chat.coaching_client_chat.get_messages_for_client",
            return_value={
                "current_user_id": "user_client",
                "messages": [
                    {
                        "id": "msg_1",
                        "content": "Hello",
                        "created_at": "2026-06-24T22:00:00Z",
                        "user": {"id": "user_coach", "name": "Coach"},
                    }
                ],
            },
        ):
            resp = self.client.get("/coaching/client/chat/direct/coach-1/messages")

        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["current_user_id"], "user_client")
        self.assertEqual(resp.json()["messages"][0]["author"]["name"], "Coach")

    def test_native_chat_message_posts_as_the_client(self):
        with patch(
            "app.routers.coaching_client_chat.whop_chat.is_configured", return_value=True
        ), patch(
            "app.routers.coaching_client_chat.coaching_entitlements.require_entitlement",
            return_value={"id": "ent-1", "client_id": "client-1"},
        ), patch(
            "app.routers.coaching_client_chat.coaching_client_chat.send_message_for_client",
            return_value={
                "id": "msg_1",
                "content": "Hello",
                "created_at": "2026-06-24T22:00:00Z",
                "user": {"id": "user_client", "name": "Arjun"},
            },
        ) as send:
            resp = self.client.post(
                "/coaching/client/chat/community/coach-1/messages",
                json={"content": "Hello"},
            )

        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["message"]["author"]["id"], "user_client")
        send.assert_called_once_with("prof-1", "coach-1", kind="community", content="Hello")

    def test_label_chat_messages_uses_fitfo_names(self):
        from app.services import coaching_client_chat as svc

        with patch(
            "app.services.coaching_client_chat.coaching_chat.ensure_coach_whop_user",
            return_value="user_coach",
        ), patch(
            "app.services.coaching_client_chat._enroll_client_row",
            return_value="user_client",
        ), patch(
            "app.services.coaching_client_chat.get_coaching_supabase"
        ) as supa, patch(
            "app.services.coaching_client_chat._client_chat_display_name",
            return_value="Rohan",
        ), patch(
            "app.services.coaching_client_chat._coach_chat_display_name",
            return_value="TNF",
        ):
            supa.return_value.table.return_value.select.return_value.eq.return_value.limit.return_value.execute.return_value.data = [
                {"brand_name": "TNF", "name": "Coach Person", "handle": "tnf"}
            ]
            labeled = svc._label_chat_messages(
                [
                    {"id": "1", "user": {"id": "user_coach", "name": "Arjun Kulkarni"}},
                    {"id": "2", "user": {"id": "user_client", "name": "Wrong"}},
                ],
                coach_id="coach-1",
                client={"id": "client-1", "profile_id": "prof-1"},
            )
        self.assertEqual(labeled[0]["user"]["name"], "TNF")
        self.assertEqual(labeled[1]["user"]["name"], "Rohan")

    def test_direct_open_returns_channel(self):
        with patch(
            "app.routers.coaching_client_chat.whop_chat.is_configured", return_value=True
        ), patch(
            "app.routers.coaching_client_chat.coaching_entitlements.require_entitlement",
            return_value={"id": "ent-1", "client_id": "client-1"},
        ), patch(
            "app.routers.coaching_client_chat.coaching_client_chat.get_or_create_direct_room",
            return_value={"id": "room-2", "whop_channel_id": "chat_feed_d"},
        ):
            resp = self.client.post(
                "/coaching/client/chat/direct/open", json={"coach_id": "coach-1"}
            )
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["whop_channel_id"], "chat_feed_d")


if __name__ == "__main__":
    unittest.main()
