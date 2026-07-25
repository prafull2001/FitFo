from __future__ import annotations

import contextlib
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app
from app.services.coaching_auth import require_coach
from tests.coaching_fakes import FakeSupabase


def _db(rooms=None, messages=None, clients=None, coaches=None):
    return FakeSupabase(
        {
            "coaching_coaches": coaches
            if coaches is not None
            else [
                {"id": "coach-1", "name": "Arjun Kulkarni", "brand_name": "TNF", "email": "a@b.com"},
            ],
            "coaching_clients": clients
            if clients is not None
            else [
                {
                    "id": "client-1",
                    "coach_id": "coach-1",
                    "profile_id": "prof-1",
                    "name": "Rohan",
                    "email": "r@b.com",
                }
            ],
            "coaching_chat_rooms": rooms or [],
            "coaching_chat_messages": messages or [],
            "coaching_chat_message_likes": [],
            "coaching_chat_thread_reads": [],
            "coaching_chat_member_mutes": [],
            "coaching_messages": [],
        }
    )


@contextlib.contextmanager
def _wired(db):
    with patch(
        "app.services.coaching_chat.get_coaching_supabase", return_value=db
    ), patch(
        "app.services.coaching_chat_store.get_coaching_supabase", return_value=db
    ), patch(
        "app.services.coaching_client_chat.get_coaching_supabase", return_value=db
    ), patch(
        "app.services.coaching_chat_member_mute.list_mutes", return_value=[]
    ), patch(
        "app.services.coaching_chat._community_coach_ids",
        side_effect=lambda coach_id: [coach_id],
    ):
        yield


def _general_room():
    return {
        "id": "room-general",
        "coach_id": "coach-1",
        "client_id": None,
        "name": "General",
        "room_type": "general",
        "archived_at": None,
    }


def _announcement_room(coach_id: str = "coach-1"):
    return {
        "id": f"room-announce-{coach_id}",
        "coach_id": coach_id,
        "client_id": None,
        "name": "Announcements",
        "room_type": "announcement",
        "archived_at": None,
    }


def _ask_room():
    return {
        "id": "room-ask",
        "coach_id": "coach-1",
        "client_id": None,
        "name": "Ask",
        "room_type": "ask",
        "archived_at": None,
    }


class CoachChatServiceTests(unittest.TestCase):
    def test_private_room_uses_the_direct_room(self) -> None:
        from app.services import coaching_chat

        expected = {"id": "room-1", "room_type": "private", "client_id": "client-1"}
        with patch(
            "app.services.coaching_client_chat.get_or_create_direct_room", return_value=expected
        ) as create_direct:
            room = coaching_chat.create_room(
                "coach-1", name="Chat with Rohan", room_type="private", client_id="client-1"
            )

        assert room == expected
        create_direct.assert_called_once_with("coach-1", "client-1", name="Chat with Rohan")

    def test_group_room_is_a_plain_db_row(self) -> None:
        from app.services import coaching_chat

        db = _db()
        with _wired(db):
            room = coaching_chat.create_room("coach-1", name="VIP crew", room_type="group")
        assert room["room_type"] == "group"
        assert room["whop_channel_id"] is None
        assert len(db.tables["coaching_chat_rooms"]) == 1

    def test_list_rooms_ensures_standard_shared_rooms(self) -> None:
        from app.services import coaching_chat

        db = _db()
        with _wired(db):
            rooms = coaching_chat.list_rooms("coach-1")
        assert {room["room_type"] for room in rooms} == {
            "announcement",
            "general",
            "ask",
            "presale",
        }

    def test_list_rooms_dedupes_private_rows_and_uses_client_names(self) -> None:
        from app.services import coaching_chat

        db = _db(
            rooms=[
                _announcement_room(),
                {
                    "id": "room-dm-old",
                    "coach_id": "coach-1",
                    "client_id": "client-1",
                    "name": "Coach Chat",
                    "room_type": "private",
                    "archived_at": None,
                    "updated_at": "2026-06-01T10:00:00Z",
                },
                {
                    "id": "room-dm-new",
                    "coach_id": "coach-1",
                    "client_id": "client-1",
                    "name": "Coach Chat",
                    "room_type": "private",
                    "archived_at": None,
                    "updated_at": "2026-06-02T10:00:00Z",
                },
            ],
        )
        with _wired(db):
            rooms = coaching_chat.list_rooms("coach-1")

        private = [room for room in rooms if room["room_type"] == "private"]
        assert len(private) == 1
        assert private[0]["id"] == "room-dm-new"
        assert private[0]["name"] == "Rohan"

    def test_coach_sends_and_reads_room_messages(self) -> None:
        from app.services import coaching_chat

        db = _db(rooms=[_general_room()])
        with _wired(db):
            sent = coaching_chat.send_room_message_for_coach(
                "coach-1", "room-general", content="welcome everyone"
            )
            out = coaching_chat.get_room_messages_for_coach("coach-1", "room-general")

        assert sent["author"]["id"] == "coach:coach-1"
        assert sent["author"]["is_coach"] is True
        assert sent["author"]["name"] == "TNF"
        assert out["current_user_id"] == "coach:coach-1"
        assert out["room"]["kind"] == "general"
        assert len(out["messages"]) == 1
        assert out["messages"][0]["content"] == "welcome everyone"

    def test_coach_ask_allows_media_and_general_does_not(self) -> None:
        from app.services import coaching_chat

        db = _db(rooms=[_ask_room(), _general_room()])
        with _wired(db), patch(
            "app.services.coaching_chat_store.upload_chat_media",
            return_value="https://cdn.example/chat/form.mp4",
        ) as upload:
            sent = coaching_chat.send_room_message_with_media_for_coach(
                "coach-1",
                "room-ask",
                content="check this form",
                media_bytes=b"fake-video",
                media_filename="form.mp4",
                media_content_type="video/mp4",
            )
            with self.assertRaises(PermissionError):
                coaching_chat.send_room_message_with_media_for_coach(
                    "coach-1",
                    "room-general",
                    content="",
                    media_bytes=b"fake-video",
                    media_filename="form.mp4",
                    media_content_type="video/mp4",
                )

        upload.assert_called_once()
        assert sent["message_type"] == "video"
        assert sent["attachments"][0]["url"] == "https://cdn.example/chat/form.mp4"
        assert sent["content"] == "check this form"

    def test_room_messages_label_client_authors(self) -> None:
        from app.services import coaching_chat

        db = _db(
            rooms=[_general_room()],
            messages=[
                {
                    "id": "m1",
                    "coach_id": "coach-1",
                    "chat_kind": "general",
                    "client_id": None,
                    "sender_is_coach": False,
                    "sender_client_id": "client-1",
                    "content": "hi coach",
                    "created_at": "2026-06-30T10:00:00Z",
                }
            ],
        )
        with _wired(db):
            out = coaching_chat.get_room_messages_for_coach("coach-1", "room-general")
        author = out["messages"][0]["author"]
        assert author["id"] == "client:client-1"
        assert author["name"] == "Rohan"
        assert author["is_coach"] is False
        assert author["client_id"] == "client-1"

    def test_room_is_scoped_to_the_coach(self) -> None:
        from app.services import coaching_chat

        db = _db(rooms=[_general_room()])
        with _wired(db):
            try:
                coaching_chat.get_room_messages_for_coach("other-coach", "room-general")
                assert False, "expected PermissionError"
            except PermissionError:
                pass

    def test_delete_room_message_removes_the_row(self) -> None:
        from app.services import coaching_chat

        db = _db(
            rooms=[_general_room()],
            messages=[
                {
                    "id": "m1",
                    "coach_id": "coach-1",
                    "chat_kind": "general",
                    "client_id": None,
                    "sender_is_coach": False,
                    "sender_client_id": "client-1",
                    "content": "spam",
                    "created_at": "2026-06-30T10:00:00Z",
                }
            ],
        )
        with _wired(db):
            coaching_chat.delete_room_message_for_coach("coach-1", "room-general", "m1")
        assert db.tables["coaching_chat_messages"] == []

    def test_direct_thread_for_coach(self) -> None:
        from app.services import coaching_chat

        db = _db()
        with _wired(db):
            sent = coaching_chat.send_direct_message_for_coach(
                "coach-1", "client-1", content="how was the workout?"
            )
            thread = coaching_chat.get_direct_thread_for_coach("coach-1", "client-1")

        assert sent["author"]["id"] == "coach:coach-1"
        assert thread["current_user_id"] == "coach:coach-1"
        assert len(thread["messages"]) == 1
        row = db.tables["coaching_chat_messages"][0]
        assert row["chat_kind"] == "direct"
        assert row["client_id"] == "client-1"

    def test_direct_thread_requires_owned_client(self) -> None:
        from app.services import coaching_chat

        db = _db()
        with _wired(db):
            try:
                coaching_chat.get_direct_thread_for_coach("other-coach", "client-1")
                assert False, "expected PermissionError"
            except PermissionError:
                pass

    def test_coach_can_edit_own_direct_message(self) -> None:
        from app.services import coaching_chat

        db = _db(
            messages=[
                {
                    "id": "m1",
                    "coach_id": "coach-1",
                    "chat_kind": "direct",
                    "client_id": "client-1",
                    "sender_is_coach": True,
                    "sender_client_id": None,
                    "content": "old text",
                    "created_at": "2026-07-03T10:00:00Z",
                }
            ]
        )
        with _wired(db):
            updated = coaching_chat.edit_direct_message_for_coach(
                "coach-1", "client-1", "m1", content="new text"
            )
        assert updated["content"] == "new text"
        assert updated["edited_at"]
        assert db.tables["coaching_chat_messages"][0]["content"] == "new text"

    def test_direct_thread_merges_jacob_nuno_sibling_messages(self) -> None:
        """Inbox previews remap siblings; opening the thread must show those replies."""
        from app.services import coaching_chat

        coaches = [
            {"id": "coach-nuno", "name": "Nuno", "handle": "nuno"},
            {"id": "coach-jacob", "name": "Jacob", "handle": "jacob"},
        ]
        clients = [
            {
                "id": "client-nuno",
                "coach_id": "coach-nuno",
                "profile_id": "prof-shared",
                "name": "Hussein",
                "email": "h@example.com",
            },
            {
                "id": "client-jacob",
                "coach_id": "coach-jacob",
                "profile_id": "prof-shared",
                "name": "Hussein",
                "email": "h@example.com",
            },
        ]
        messages = [
            {
                "id": "m-welcome",
                "coach_id": "coach-nuno",
                "chat_kind": "direct",
                "client_id": "client-nuno",
                "sender_is_coach": True,
                "sender_client_id": None,
                "content": "Welcome Hussein",
                "created_at": "2026-07-08T10:00:00Z",
            },
            {
                "id": "m-reply",
                "coach_id": "coach-jacob",
                "chat_kind": "direct",
                "client_id": "client-jacob",
                "sender_is_coach": False,
                "sender_client_id": "client-jacob",
                "content": "Also sent a mail to support",
                "created_at": "2026-07-19T22:00:00Z",
            },
        ]
        db = _db(coaches=coaches, clients=clients, messages=messages)
        with _wired(db), patch(
            "app.services.coaching_cohort.get_coaching_supabase", return_value=db
        ), patch(
            "app.services.coaching_cohort._jacob_nuno_coach_ids",
            return_value=frozenset({"coach-nuno", "coach-jacob"}),
        ):
            thread = coaching_chat.get_direct_thread_for_coach(
                "coach-nuno", "client-nuno"
            )

        contents = [m["content"] for m in thread["messages"]]
        assert "Welcome Hussein" in contents
        assert "Also sent a mail to support" in contents
        assert len(contents) == 2

    def test_opening_direct_thread_marks_native_messages_read(self) -> None:
        from app.services import coaching_chat, coaching_cohort

        messages = [
            {
                "id": "m1",
                "coach_id": "coach-1",
                "chat_kind": "direct",
                "client_id": "client-1",
                "sender_is_coach": False,
                "sender_client_id": "client-1",
                "content": "Hey coach",
                "created_at": "2026-07-03T10:00:00Z",
            }
        ]
        db = _db(messages=messages)
        with _wired(db), patch(
            "app.services.coaching_cohort.get_coaching_supabase", return_value=db
        ):
            pending_before = coaching_cohort._pending_direct_messages(
                "coach-1", ["client-1"]
            )
            assert "client-1" in pending_before

            coaching_chat.get_direct_thread_for_coach("coach-1", "client-1")

            pending_after = coaching_cohort._pending_direct_messages(
                "coach-1", ["client-1"]
            )
            assert "client-1" not in pending_after
            awaiting_after = coaching_cohort._awaiting_coach_reply_direct_messages_for_coaches(
                ["coach-1"], ["client-1"]
            )
            assert "client-1" in awaiting_after
            assert len(db.tables["coaching_chat_thread_reads"]) == 1

    def test_new_client_message_after_read_shows_unread_again(self) -> None:
        from app.services import coaching_cohort

        messages = [
            {
                "id": "m1",
                "coach_id": "coach-1",
                "chat_kind": "direct",
                "client_id": "client-1",
                "sender_is_coach": False,
                "sender_client_id": "client-1",
                "content": "First",
                "created_at": "2026-07-03T10:00:00Z",
            },
            {
                "id": "m2",
                "coach_id": "coach-1",
                "chat_kind": "direct",
                "client_id": "client-1",
                "sender_is_coach": False,
                "sender_client_id": "client-1",
                "content": "Follow up",
                "created_at": "2026-07-03T11:00:00Z",
            },
        ]
        db = _db(messages=messages)
        db.tables["coaching_chat_thread_reads"] = [
            {
                "coach_id": "coach-1",
                "client_id": "client-1",
                "read_at": "2026-07-03T10:30:00Z",
            }
        ]
        with patch("app.services.coaching_cohort.get_coaching_supabase", return_value=db), patch(
            "app.services.coaching_chat_store.get_coaching_supabase", return_value=db
        ):
            pending = coaching_cohort._pending_direct_messages("coach-1", ["client-1"])

        assert pending["client-1"]["preview"] == "Follow up"

    def test_coach_chat_display_name_prefers_person_name(self) -> None:
        from app.services.coaching_chat import _coach_chat_display_name

        assert (
            _coach_chat_display_name(
                {"brand_name": "TNF", "name": "Arjun Kulkarni", "handle": "tnf", "email": "a@b.com"}
            )
            == "Arjun Kulkarni"
        )

    def test_client_chat_display_name_prefers_username_over_fitfo_user(self) -> None:
        from app.services.coaching_chat_store import client_display_name_from_row

        with patch(
            "app.services.supabase_db.get_profile_by_id",
            return_value={
                "full_name": "Fitfo User",
                "username": "arjun",
            },
        ):
            assert (
                client_display_name_from_row({"profile_id": "p1", "name": "Fitfo User"})
                == "@arjun"
            )

    def test_client_chat_display_name_uses_full_name_without_username(self) -> None:
        from app.services.coaching_chat_store import client_display_name_from_row

        with patch(
            "app.services.supabase_db.get_profile_by_id",
            return_value={"full_name": "Rohan K", "username": None},
        ):
            assert client_display_name_from_row({"profile_id": "p2"}) == "Rohan K"

    def test_duo_cohosts_see_shared_announcements(self) -> None:
        from app.services import coaching_chat

        db = _db(
            coaches=[
                {"id": "coach-1", "name": "Jacob", "brand_name": "Jacob", "email": "j@b.com"},
                {"id": "coach-2", "name": "Nuno", "brand_name": "Nuno", "email": "n@b.com"},
            ],
            rooms=[_announcement_room("coach-1"), _announcement_room("coach-2")],
            messages=[
                {
                    "id": "m-jacob",
                    "coach_id": "coach-1",
                    "chat_kind": "announcement",
                    "client_id": None,
                    "sender_is_coach": True,
                    "sender_client_id": None,
                    "content": "Launch starts at 8pm",
                    "created_at": "2026-07-02T19:00:00Z",
                },
                {
                    "id": "m-nuno",
                    "coach_id": "coach-2",
                    "chat_kind": "announcement",
                    "client_id": None,
                    "sender_is_coach": True,
                    "sender_client_id": None,
                    "content": "See you on the live call",
                    "created_at": "2026-07-02T19:05:00Z",
                },
            ],
        )

        with _wired(db), patch(
            "app.services.coaching_chat._community_coach_ids",
            return_value=["coach-1", "coach-2"],
        ):
            out = coaching_chat.get_room_messages_for_coach(
                "coach-2", "room-announce-coach-2"
            )

        assert [m["content"] for m in out["messages"]] == [
            "Launch starts at 8pm",
            "See you on the live call",
        ]
        assert out["messages"][0]["author"]["name"] == "Jacob"
        assert out["messages"][1]["author"]["name"] == "Nuno"


class MessageLikeTests(unittest.TestCase):
    def test_toggle_like_for_coach(self) -> None:
        from app.services import coaching_chat as svc

        db = _db(
            messages=[
                {
                    "id": "msg-1",
                    "coach_id": "coach-1",
                    "chat_kind": "general",
                    "client_id": None,
                    "sender_is_coach": False,
                    "sender_client_id": "client-1",
                    "content": "Great session",
                    "created_at": "2026-07-02T19:00:00Z",
                }
            ],
            rooms=[_general_room()],
        )
        with _wired(db):
            first = svc.toggle_message_like_for_coach("coach-1", "msg-1")
            second = svc.toggle_message_like_for_coach("coach-1", "msg-1")
            thread = svc.get_room_messages_for_coach("coach-1", "room-general")

        assert first == {"message_id": "msg-1", "liked": True, "like_count": 1}
        assert second == {"message_id": "msg-1", "liked": False, "like_count": 0}
        assert thread["messages"][0]["like_count"] == 0
        assert thread["messages"][0]["liked_by_me"] is False

        with _wired(db):
            svc.toggle_message_like_for_coach("coach-1", "msg-1")
            thread = svc.get_room_messages_for_coach("coach-1", "room-general")
        assert thread["messages"][0]["like_count"] == 1
        assert thread["messages"][0]["liked_by_me"] is True


class CoachChatRouterTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)
        app.dependency_overrides[require_coach] = lambda: {"id": "coach-1"}

    def tearDown(self):
        app.dependency_overrides.pop(require_coach, None)

    def test_private_room_requires_a_client(self) -> None:
        response = self.client.post(
            "/coaching/me/chat/rooms",
            json={"name": "Private chat", "room_type": "private"},
        )
        assert response.status_code == 422
        assert response.json()["detail"] == "client_required"

    def test_config_is_always_enabled(self) -> None:
        response = self.client.get("/coaching/me/chat/config")
        assert response.status_code == 200
        assert response.json() == {"enabled": True, "can_create_rooms": True}


if __name__ == "__main__":
    unittest.main()
