from __future__ import annotations

import contextlib
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app
from app.routers.deps import require_profile_id
from tests.coaching_fakes import FakeSupabase


def _db(clients=None, rooms=None, messages=None):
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
                }
            ],
            "coaching_coaches": [
                {"id": "coach-1", "name": "Coach Person", "brand_name": "TNF", "email": "coach@example.com"},
            ],
            "coaching_chat_rooms": rooms or [],
            "coaching_chat_messages": messages or [],
            "coaching_chat_message_likes": [],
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


@contextlib.contextmanager
def _wired(db):
    """Point every chat module at the same fake Supabase."""
    def _ensure_client(profile_id: str, coach_id: str):
        for client in db.tables.get("coaching_clients") or []:
            if (
                client.get("profile_id") == profile_id
                and client.get("coach_id") == coach_id
            ):
                return client
        return None

    with patch(
        "app.services.coaching_client_chat.get_coaching_supabase", return_value=db
    ), patch(
        "app.services.coaching_chat_store.get_coaching_supabase", return_value=db
    ), patch(
        "app.services.coaching_chat.get_coaching_supabase", return_value=db
    ), patch(
        "app.services.coaching_chat_member_mute.get_active_mute", return_value=None
    ), patch(
        "app.services.coaching_public.community_member_coach_ids",
        side_effect=lambda coach_id: [coach_id],
    ), patch(
        "app.services.coaching_client.ensure_client_for_coach",
        side_effect=_ensure_client,
    ):
        yield


class ClientChatServiceTests(unittest.TestCase):
    def test_send_and_read_general_message(self):
        from app.services import coaching_client_chat as svc

        db = _db()
        with _wired(db):
            sent = svc.send_message_for_client(
                "prof-1", "coach-1", kind="general", content="hello team"
            )
            out = svc.get_messages_for_client("prof-1", "coach-1", kind="general")

        self.assertEqual(sent["content"], "hello team")
        self.assertEqual(sent["user"]["id"], "client:client-1")
        self.assertFalse(sent["user"]["is_coach"])
        self.assertEqual(sent["user"]["name"], "Arjun")

        self.assertEqual(out["current_user_id"], "client:client-1")
        self.assertEqual(len(out["messages"]), 1)
        self.assertEqual(out["messages"][0]["content"], "hello team")
        self.assertTrue(out["can_post"])
        self.assertFalse(out["allow_uploads"])

        rows = db.tables["coaching_chat_messages"]
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["chat_kind"], "general")
        self.assertIsNone(rows[0]["client_id"])
        self.assertEqual(rows[0]["sender_client_id"], "client-1")

    def test_community_kind_is_general_alias(self):
        from app.services import coaching_client_chat as svc

        db = _db()
        with _wired(db):
            svc.send_message_for_client(
                "prof-1", "coach-1", kind="community", content="hi"
            )
            out = svc.get_messages_for_client("prof-1", "coach-1", kind="general")
        self.assertEqual(len(out["messages"]), 1)

    def test_announcements_are_read_only_for_clients(self):
        from app.services import coaching_client_chat as svc

        db = _db()
        with _wired(db):
            with self.assertRaises(PermissionError) as ctx:
                svc.send_message_for_client(
                    "prof-1", "coach-1", kind="announcement", content="hi"
                )
        self.assertEqual(str(ctx.exception), "announcements_read_only")

    def test_announcement_thread_shows_coach_messages(self):
        from app.services import coaching_client_chat as svc

        db = _db(
            messages=[
                {
                    "id": "m1",
                    "coach_id": "coach-1",
                    "chat_kind": "announcement",
                    "client_id": None,
                    "sender_is_coach": True,
                    "sender_client_id": None,
                    "content": "Welcome!",
                    "created_at": "2026-06-30T10:00:00Z",
                }
            ]
        )
        with _wired(db):
            out = svc.get_messages_for_client("prof-1", "coach-1", kind="announcement")
        self.assertFalse(out["can_post"])
        # get_messages_for_client returns router-shaped messages ("author").
        self.assertEqual(out["messages"][0]["author"]["id"], "coach:coach-1")
        self.assertTrue(out["messages"][0]["author"]["is_coach"])
        self.assertEqual(out["messages"][0]["author"]["name"], "TNF")

    def test_muted_member_cannot_post_shared_rooms(self):
        from app.services import coaching_client_chat as svc

        db = _db()
        with _wired(db), patch(
            "app.services.coaching_chat_member_mute.get_active_mute",
            return_value={"muted_until": "2027-01-01T00:00:00Z"},
        ):
            with self.assertRaises(PermissionError) as ctx:
                svc.send_message_for_client(
                    "prof-1", "coach-1", kind="general", content="hi"
                )
            out = svc.get_messages_for_client("prof-1", "coach-1", kind="general")
        self.assertEqual(str(ctx.exception), "member_muted")
        self.assertFalse(out["can_post"])
        self.assertTrue(out["muted"])
        self.assertEqual(out["muted_until"], "2027-01-01T00:00:00Z")

    def test_direct_threads_are_isolated_per_client(self):
        from app.services import coaching_client_chat as svc

        clients = [
            {"id": "client-1", "coach_id": "coach-1", "profile_id": "prof-1", "name": "Arjun", "email": "a@b.com"},
            {"id": "client-2", "coach_id": "coach-1", "profile_id": "prof-2", "name": "Maya", "email": "m@b.com"},
        ]
        db = _db(clients=clients)
        with _wired(db):
            svc.send_message_for_client(
                "prof-1", "coach-1", kind="direct", content="only for my coach"
            )
            mine = svc.get_messages_for_client("prof-1", "coach-1", kind="direct")
            theirs = svc.get_messages_for_client("prof-2", "coach-1", kind="direct")

        self.assertEqual(len(mine["messages"]), 1)
        self.assertEqual(len(theirs["messages"]), 0)
        self.assertTrue(mine["allow_uploads"])
        rows = db.tables["coaching_chat_messages"]
        self.assertEqual(rows[0]["client_id"], "client-1")

    def test_toggle_message_like_for_client(self):
        from app.services import coaching_client_chat as svc

        db = _db(
            messages=[
                {
                    "id": "msg-1",
                    "coach_id": "coach-1",
                    "chat_kind": "general",
                    "client_id": None,
                    "sender_is_coach": True,
                    "sender_client_id": None,
                    "content": "Welcome",
                    "created_at": "2026-07-02T19:00:00Z",
                }
            ]
        )
        with _wired(db), patch(
            "app.services.coaching_entitlements.require_chat_access",
            return_value={"client_id": "client-1"},
        ):
            liked = svc.toggle_message_like_for_client("prof-1", "msg-1")
            thread = svc.get_messages_for_client("prof-1", "coach-1", kind="general")

        self.assertTrue(liked["liked"])
        self.assertEqual(liked["like_count"], 1)
        self.assertEqual(thread["messages"][0]["like_count"], 1)
        self.assertTrue(thread["messages"][0]["liked_by_me"])

    def test_ask_allows_media_and_general_does_not(self):
        from app.services import coaching_client_chat as svc

        db = _db()
        with _wired(db), patch(
            "app.services.coaching_chat_store.upload_chat_media",
            return_value="https://cdn.example/chat/pic.jpg",
        ) as upload:
            sent = svc.send_message_for_client(
                "prof-1",
                "coach-1",
                kind="ask",
                content="",
                media_bytes=b"fake-bytes",
                media_filename="pic.jpg",
                media_content_type="image/jpeg",
            )
            dm = svc.send_message_for_client(
                "prof-1",
                "coach-1",
                kind="direct",
                content="",
                media_bytes=b"fake-bytes",
                media_filename="progress.jpg",
                media_content_type="image/jpeg",
            )
            with self.assertRaises(PermissionError) as ctx:
                svc.send_message_for_client(
                    "prof-1",
                    "coach-1",
                    kind="general",
                    content="",
                    media_bytes=b"fake-bytes",
                    media_filename="pic.jpg",
                    media_content_type="image/jpeg",
                )

        self.assertEqual(upload.call_count, 2)
        self.assertEqual(str(ctx.exception), "uploads_not_allowed")
        self.assertEqual(sent["message_type"], "image")
        self.assertEqual(dm["message_type"], "image")
        self.assertEqual(
            sent["attachments"][0]["url"], "https://cdn.example/chat/pic.jpg"
        )

    def test_direct_chat_accepts_client_video(self):
        from app.services import coaching_client_chat as svc

        db = _db()
        with _wired(db), patch(
            "app.services.coaching_chat_store.upload_chat_media",
            return_value="https://cdn.example/chat/form.mp4",
        ):
            sent = svc.send_message_for_client(
                "prof-1",
                "coach-1",
                kind="direct",
                content="Can you check my squat?",
                media_bytes=b"fake-video-bytes",
                media_filename="form.mp4",
                media_content_type="video/mp4",
            )
            thread = svc.get_messages_for_client(
                "prof-1", "coach-1", kind="direct"
            )

        self.assertEqual(sent["message_type"], "video")
        self.assertEqual(sent["attachments"][0]["content_type"], "video/mp4")
        self.assertEqual(thread["messages"][0]["attachments"][0]["url"], "https://cdn.example/chat/form.mp4")

    def test_empty_message_rejected(self):
        from app.services import coaching_client_chat as svc

        db = _db()
        with _wired(db):
            with self.assertRaises(ValueError):
                svc.send_message_for_client(
                    "prof-1", "coach-1", kind="general", content="   "
                )

    def test_requires_linked_client(self):
        from app.services import coaching_client_chat as svc

        db = _db(clients=[])
        with _wired(db):
            with self.assertRaises(PermissionError):
                svc.get_messages_for_client("prof-1", "coach-1", kind="general")

    def test_ensure_standard_shared_rooms_creates_rows_once(self):
        from app.services import coaching_client_chat as svc

        db = _db()
        with _wired(db):
            svc.ensure_standard_shared_rooms("coach-1")
            svc.ensure_standard_shared_rooms("coach-1")
        rooms = db.tables["coaching_chat_rooms"]
        self.assertEqual(len(rooms), 4)
        self.assertEqual(
            {room["room_type"] for room in rooms},
            {"announcement", "general", "ask", "presale"},
        )
        self.assertTrue(all(room["whop_channel_id"] is None for room in rooms))

    def test_direct_room_row_created_and_reused(self):
        from app.services import coaching_client_chat as svc

        db = _db()
        with _wired(db):
            first = svc.get_or_create_direct_room("coach-1", "client-1")
            second = svc.get_or_create_direct_room("coach-1", "client-1")
        self.assertEqual(first["id"], second["id"])
        self.assertEqual(first["room_type"], "private")
        self.assertEqual(first["client_id"], "client-1")
        self.assertEqual(len(db.tables["coaching_chat_rooms"]), 1)

    def test_direct_room_requires_linked_client(self):
        from app.services import coaching_client_chat as svc

        db = _db()
        with _wired(db):
            with self.assertRaises(PermissionError):
                svc.get_or_create_direct_room("other-coach", "client-1")


class ChatSnapshotTests(unittest.TestCase):
    def test_snapshot_returns_latest_per_kind(self):
        from app.services import coaching_chat_notifications as notif

        db = _db(
            clients=[
                {
                    "id": "client-1",
                    "coach_id": "coach-1",
                    "profile_id": "prof-1",
                    "name": "Arjun",
                    "email": "a@b.com",
                    "status": "active",
                }
            ],
            messages=[
                {
                    "id": "m1",
                    "coach_id": "coach-1",
                    "chat_kind": "general",
                    "client_id": None,
                    "sender_is_coach": True,
                    "sender_client_id": None,
                    "content": "old",
                    "created_at": "2026-06-30T10:00:00Z",
                },
                {
                    "id": "m2",
                    "coach_id": "coach-1",
                    "chat_kind": "general",
                    "client_id": None,
                    "sender_is_coach": False,
                    "sender_client_id": "client-1",
                    "content": "newest",
                    "created_at": "2026-06-30T11:00:00Z",
                },
                {
                    "id": "m3",
                    "coach_id": "coach-1",
                    "chat_kind": "direct",
                    "client_id": "client-1",
                    "sender_is_coach": True,
                    "sender_client_id": None,
                    "content": "dm",
                    "created_at": "2026-06-30T12:00:00Z",
                },
            ],
        )
        with patch(
            "app.services.coaching_chat_notifications.get_coaching_supabase",
            return_value=db,
        ), patch(
            "app.services.coaching_chat_store.get_coaching_supabase", return_value=db
        ):
            channels = notif.get_chat_snapshot_for_profile("prof-1")

        by_kind = {c["kind"]: c for c in channels}
        self.assertIn("general", by_kind)
        self.assertIn("direct", by_kind)
        self.assertEqual(by_kind["general"]["message_id"], "m2")
        self.assertEqual(by_kind["general"]["preview"], "newest")
        self.assertTrue(by_kind["general"]["is_mine"])
        self.assertEqual(by_kind["direct"]["author_id"], "coach:coach-1")
        self.assertFalse(by_kind["direct"]["is_mine"])

    def test_snapshot_includes_waitlist_leads(self):
        from app.services import coaching_chat_notifications as notif

        db = _db(
            clients=[
                {
                    "id": "client-wait",
                    "coach_id": "coach-1",
                    "profile_id": "prof-1",
                    "name": "Johnny",
                    "email": "j@b.com",
                    "status": "waitlist",
                }
            ],
            messages=[
                {
                    "id": "m-dm",
                    "coach_id": "coach-1",
                    "chat_kind": "direct",
                    "client_id": "client-wait",
                    "sender_is_coach": True,
                    "sender_client_id": None,
                    "content": "Thanks for hopping on",
                    "created_at": "2026-07-18T12:00:00Z",
                },
            ],
        )
        with patch(
            "app.services.coaching_chat_notifications.get_coaching_supabase",
            return_value=db,
        ), patch(
            "app.services.coaching_chat_store.get_coaching_supabase", return_value=db
        ):
            channels = notif.get_chat_snapshot_for_profile("prof-1")

        self.assertEqual(len(channels), 1)
        self.assertEqual(channels[0]["kind"], "direct")
        self.assertEqual(channels[0]["message_id"], "m-dm")


class ClientChatRouterTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)
        app.dependency_overrides[require_profile_id] = lambda: "prof-1"

    def tearDown(self):
        app.dependency_overrides.pop(require_profile_id, None)

    def test_config_is_always_enabled(self):
        resp = self.client.get("/coaching/client/chat/config")
        self.assertEqual(resp.status_code, 200)
        self.assertTrue(resp.json()["enabled"])

    def test_community_open_gated(self):
        with patch(
            "app.routers.coaching_client_chat.coaching_entitlements.require_entitlement",
            side_effect=PermissionError(),
        ):
            resp = self.client.post(
                "/coaching/client/chat/community/open", json={"coach_id": "coach-x"}
            )
        self.assertEqual(resp.status_code, 403)

    def test_community_open_returns_room(self):
        with patch(
            "app.routers.coaching_client_chat.coaching_entitlements.require_entitlement",
            return_value={"id": "ent-1", "client_id": "client-1"},
        ), patch(
            "app.routers.coaching_client_chat.coaching_client_chat.get_or_create_community_room",
            return_value={"id": "room-1", "whop_channel_id": None},
        ):
            resp = self.client.post(
                "/coaching/client/chat/community/open", json={"coach_id": "coach-1"}
            )
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["room_id"], "room-1")

    def test_native_chat_messages_are_returned(self):
        with patch(
            "app.routers.coaching_client_chat.coaching_entitlements.require_entitlement",
            return_value={"id": "ent-1", "client_id": "client-1"},
        ), patch(
            "app.routers.coaching_client_chat.coaching_client_chat.get_messages_for_client",
            # The service now returns router-shaped messages ("author"); the
            # route passes them through untouched.
            return_value={
                "current_user_id": "client:client-1",
                "messages": [
                    {
                        "id": "msg_1",
                        "content": "Hello",
                        "created_at": "2026-06-24T22:00:00Z",
                        "author": {"id": "coach:coach-1", "name": "Coach", "is_coach": True},
                    }
                ],
            },
        ):
            resp = self.client.get("/coaching/client/chat/direct/coach-1/messages")

        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["current_user_id"], "client:client-1")
        self.assertEqual(resp.json()["messages"][0]["author"]["name"], "Coach")
        self.assertTrue(resp.json()["messages"][0]["author"]["is_coach"])

    def test_native_chat_message_posts_as_the_client(self):
        with patch(
            "app.routers.coaching_client_chat.coaching_entitlements.require_entitlement",
            return_value={"id": "ent-1", "client_id": "client-1"},
        ), patch(
            "app.routers.coaching_client_chat.coaching_client_chat.send_message_for_client",
            return_value={
                "id": "msg_1",
                "content": "Hello",
                "created_at": "2026-06-24T22:00:00Z",
                "user": {"id": "client:client-1", "name": "Arjun"},
            },
        ) as send:
            resp = self.client.post(
                "/coaching/client/chat/community/coach-1/messages",
                json={"content": "Hello"},
            )

        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["message"]["author"]["id"], "client:client-1")
        send.assert_called_once_with("prof-1", "coach-1", kind="community", content="Hello")

    def test_direct_open_returns_room(self):
        with patch(
            "app.routers.coaching_client_chat.coaching_entitlements.require_chat_access",
            return_value={"id": "ent-1", "client_id": "client-1"},
        ), patch(
            "app.routers.coaching_client_chat.coaching_client_chat.get_or_create_direct_room",
            return_value={"id": "room-2", "whop_channel_id": None},
        ):
            resp = self.client.post(
                "/coaching/client/chat/direct/open", json={"coach_id": "coach-1"}
            )
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["room_id"], "room-2")


if __name__ == "__main__":
    unittest.main()
