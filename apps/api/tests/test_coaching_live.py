from __future__ import annotations

import unittest
import os
from datetime import datetime, timezone
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app
from app.routers.deps import require_profile_id
from app.services.coaching_auth import require_coach
from tests.coaching_fakes import FakeSupabase

NOW = datetime(2026, 6, 24, 20, 0, tzinfo=timezone.utc)


def _db(sessions=None, questions=None):
    return FakeSupabase(
        {
            "coaching_entitlements": [
                {
                    "id": "ent-1",
                    "profile_id": "prof-1",
                    "coach_id": "coach-1",
                    "client_id": "client-1",
                    "access_active": True,
                }
            ],
            "coaching_live_sessions": sessions or [],
            "coaching_live_questions": questions or [],
            "coaching_live_chat_messages": [],
            "coaching_live_attendees": [],
        }
    )


def _patch(db):
    return [
        patch("app.services.coaching_live.get_coaching_supabase", return_value=db),
        patch("app.services.coaching_live_mute.get_coaching_supabase", return_value=db),
        patch("app.services.coaching_entitlements.get_coaching_supabase", return_value=db),
    ]


def _run(db, fn):
    ps = _patch(db)
    for p in ps:
        p.start()
    try:
        return fn()
    finally:
        for p in ps:
            p.stop()


class LiveStatusTests(unittest.TestCase):
    def test_derive_status(self):
        from app.services import coaching_live as svc

        live = {
            "status": "scheduled",
            "scheduled_start_at": "2026-06-24T19:00:00Z",
            "scheduled_end_at": "2026-06-24T21:00:00Z",
        }
        self.assertEqual(svc.derive_status(live, NOW), "live")

        replay = {
            "status": "ended",
            "scheduled_end_at": "2026-06-20T21:00:00Z",
            "replay_url": "https://r",
        }
        self.assertEqual(svc.derive_status(replay, NOW), "replay")

        recording = {
            "status": "ended",
            "scheduled_end_at": "2026-06-20T21:00:00Z",
            "recording_url": "https://cdn.example/call.mp4",
        }
        self.assertEqual(svc.derive_status(recording, NOW), "replay")
        self.assertEqual(svc.session_watch_url(recording), "https://cdn.example/call.mp4")

        future = {"status": "scheduled", "scheduled_start_at": "2026-06-30T19:00:00Z"}
        self.assertEqual(svc.derive_status(future, NOW), "scheduled")

        # A scheduled call with a start but NO end, still within the assumed
        # live window, reads as live (external join-url lives have no native
        # start event to flip status → "live").
        no_end_recent = {
            "status": "scheduled",
            "scheduled_start_at": "2026-06-24T19:30:00Z",  # 30m before NOW
        }
        self.assertEqual(svc.derive_status(no_end_recent, NOW), "live")

        # Regression: a scheduled call with a start in the past and no end must
        # NOT stick as "live" forever. Once past the assumed window it ends —
        # this is the "coach always stays live" bug.
        no_end_stale = {
            "status": "scheduled",
            "scheduled_start_at": "2026-06-24T10:00:00Z",  # 10h before NOW
        }
        self.assertEqual(svc.derive_status(no_end_stale, NOW), "ended")

        no_end_stale_replay = {
            "status": "scheduled",
            "scheduled_start_at": "2026-06-24T10:00:00Z",
            "replay_url": "https://r",
        }
        self.assertEqual(svc.derive_status(no_end_stale_replay, NOW), "replay")

    def test_live_status_expires_when_never_ended(self):
        from app.services import coaching_live as svc

        # A room the coach actually left running (recent start) stays live.
        running = {
            "status": "live",
            "started_at": "2026-06-24T19:30:00Z",  # 30m before NOW
        }
        self.assertEqual(svc.derive_status(running, NOW), "live")

        # Room stuck "live" long past the max duration (coach crashed / never
        # pressed End) must fall back to ended, not report live forever.
        stale = {
            "status": "live",
            "started_at": "2026-06-24T10:00:00Z",  # 10h before NOW
        }
        self.assertEqual(svc.derive_status(stale, NOW), "ended")

        # If a recording exists, a stale room becomes a replay instead.
        stale_replay = {
            "status": "live",
            "started_at": "2026-06-24T10:00:00Z",
            "recording_url": "https://cdn.example/live.mp4",
        }
        self.assertEqual(svc.derive_status(stale_replay, NOW), "replay")

        # Running well past a scheduled end (beyond the grace window) also ends.
        overran = {
            "status": "live",
            "started_at": "2026-06-24T15:30:00Z",
            "scheduled_end_at": "2026-06-24T16:00:00Z",  # 4h before NOW
        }
        self.assertEqual(svc.derive_status(overran, NOW), "ended")


class LiveServiceTests(unittest.TestCase):
    def test_list_excludes_cancelled_and_gates(self):
        from app.services import coaching_live as svc

        sessions = [
            {"id": "s1", "coach_id": "coach-1", "status": "scheduled",
             "scheduled_start_at": "2026-06-30T19:00:00Z"},
            {"id": "s2", "coach_id": "coach-1", "status": "cancelled"},
        ]
        out = _run(_db(sessions), lambda: svc.list_for_member("prof-1", "coach-1", now=NOW))
        ids = [s["id"] for s in out]
        self.assertEqual(ids, ["s1"])
        self.assertEqual(out[0]["status"], "scheduled")

    def test_list_without_entitlement_raises(self):
        from app.services import coaching_live as svc

        db = FakeSupabase({"coaching_entitlements": [], "coaching_live_sessions": []})
        with self.assertRaises(PermissionError):
            _run(db, lambda: svc.list_for_member("prof-1", "coach-1", now=NOW))

    def test_list_allows_community_member_without_paid_entitlement(self):
        from app.services import coaching_live as svc

        sessions = [
            {
                "id": "s1",
                "coach_id": "coach-1",
                "status": "scheduled",
                "scheduled_start_at": "2026-06-30T19:00:00Z",
            }
        ]
        db = FakeSupabase(
            {
                "coaching_entitlements": [],
                "coaching_live_sessions": sessions,
                "coaching_clients": [
                    {
                        "id": "client-1",
                        "profile_id": "prof-1",
                        "coach_id": "coach-1",
                        "name": "Member",
                    }
                ],
            }
        )

        def run():
            with patch(
                "app.services.coaching_live.is_community_member_for_coach",
                return_value=True,
            ), patch(
                "app.services.coaching_client.ensure_client_for_coach",
                return_value={"id": "client-1", "profile_id": "prof-1", "coach_id": "coach-1"},
            ):
                return svc.list_for_member("prof-1", "coach-1", now=NOW)

        out = _run(db, run)
        self.assertEqual([s["id"] for s in out], ["s1"])

    def test_ask_question_inserts(self):
        from app.services import coaching_live as svc

        db = _db([{"id": "s1", "coach_id": "coach-1", "status": "scheduled"}])
        out = _run(db, lambda: svc.ask_question("prof-1", "s1", "How to deload?"))
        self.assertEqual(out["session_id"], "s1")
        self.assertEqual(out["client_id"], "client-1")
        self.assertEqual(out["body"], "How to deload?")

    def test_ask_question_gated(self):
        from app.services import coaching_live as svc

        # Session belongs to coach-2, but the member has no entitlement there.
        db = _db([{"id": "s9", "coach_id": "coach-2", "status": "scheduled"}])
        with self.assertRaises(PermissionError):
            _run(db, lambda: svc.ask_question("prof-1", "s9", "hi"))

    def test_coach_create_session(self):
        from app.services import coaching_live as svc

        db = _db()
        out = _run(
            db,
            lambda: svc.create_session(
                "coach-1", title="Form Friday", scheduled_start_at="2026-07-01T19:00:00Z",
                join_url="https://zoom",
            ),
        )
        self.assertEqual(out["title"], "Form Friday")
        self.assertEqual(out["coach_id"], "coach-1")
        self.assertEqual(len(db.tables["coaching_live_sessions"]), 1)

    def test_start_live_session_creates_agora_room_and_host_token(self):
        from app.services import coaching_live as svc

        db = _db()

        def run():
            with patch("app.services.coaching_live._assert_provider_ready"), patch(
                "app.services.coaching_live._agora_token",
                return_value={
                    "app_id": "a" * 32,
                    "token": "token",
                    "uid": 42,
                    "token_expires_at": "2026-06-24T22:00:00+00:00",
                },
            ):
                return svc.start_live_session("coach-1", title="Form Friday")

        with patch.dict(
            os.environ,
            {"AGORA_APP_ID": "a" * 32, "AGORA_APP_CERTIFICATE": "b" * 32},
        ):
            out = _run(db, run)

        self.assertEqual(out["provider"], "agora")
        self.assertEqual(out["role"], "host")
        self.assertEqual(out["app_id"], "a" * 32)
        self.assertTrue(out["token"])
        self.assertTrue(out["channel"].startswith("coach_coach_1_live_"))
        self.assertEqual(db.tables["coaching_live_sessions"][0]["status"], "live")
        self.assertEqual(db.tables["coaching_live_attendees"][0]["role"], "host")

    def test_member_join_live_gates_and_records_attendee(self):
        from app.services import coaching_live as svc

        db = _db([
            {
                "id": "s1",
                "coach_id": "coach-1",
                "status": "live",
                "provider": "agora",
                "provider_channel_id": "coach_1_live_s1",
            }
        ])
        def run():
            with patch(
                "app.services.coaching_live._agora_token",
                return_value={
                    "app_id": "a" * 32,
                    "token": "token",
                    "uid": 42,
                    "token_expires_at": "2026-06-24T22:00:00+00:00",
                },
            ), patch(
                # Attendance is fire-and-forget in prod; run it inline so the
                # fake-DB patches are still active when the row is written.
                "app.services.coaching_live.submit_background",
                side_effect=lambda fn, *a, **kw: fn(*a, **kw),
            ):
                return svc.join_session_as_member("prof-1", "s1")

        with patch.dict(
            os.environ,
            {"AGORA_APP_ID": "a" * 32, "AGORA_APP_CERTIFICATE": "b" * 32},
        ):
            out = _run(db, run)

        self.assertEqual(out["role"], "audience")
        self.assertEqual(out["channel"], "coach_1_live_s1")
        self.assertEqual(db.tables["coaching_live_attendees"][0]["user_id"], "prof-1")

    def test_audience_count_distinct_members(self):
        from app.services import coaching_live as svc

        db = _db([
            {
                "id": "s1",
                "coach_id": "coach-1",
                "status": "live",
                "provider": "agora",
                "provider_channel_id": "coach_1_live_s1",
            }
        ])
        db.tables["coaching_live_attendees"] = [
            {"session_id": "s1", "role": "audience", "user_id": "prof-1"},
            {"session_id": "s1", "role": "audience", "user_id": "prof-1"},
            {"session_id": "s1", "role": "audience", "user_id": "prof-2"},
            {"session_id": "s1", "role": "host", "coach_id": "coach-1"},
        ]

        count = _run(db, lambda: svc.audience_count("s1"))
        self.assertEqual(count, 2)

        stats = _run(db, lambda: svc.live_session_stats("coach-1", "s1"))
        self.assertEqual(stats["audience_count"], 2)

    def test_member_leave_stamps_left_at(self):
        from app.services import coaching_live as svc

        db = _db([
            {
                "id": "s1",
                "coach_id": "coach-1",
                "status": "live",
                "provider": "agora",
                "provider_channel_id": "coach_1_live_s1",
            }
        ])
        db.tables["coaching_live_attendees"] = [
            {
                "id": "a1",
                "session_id": "s1",
                "role": "audience",
                "user_id": "prof-1",
                "joined_at": "2026-06-24T20:00:00+00:00",
                "left_at": None,
            }
        ]

        out = _run(db, lambda: svc.leave_session_as_member("prof-1", "s1"))
        self.assertTrue(out["left"])
        self.assertIsNotNone(db.tables["coaching_live_attendees"][0]["left_at"])

    def test_guest_join_and_leave_records_guest_id(self):
        from app.services import coaching_live as svc

        guest = "11111111-1111-1111-1111-111111111111"
        session_id = "s-public-guest"
        db = _db([
            {
                "id": session_id,
                "coach_id": "coach-1",
                "status": "live",
                "provider": "agora",
                "provider_channel_id": "coach_1_live_public",
                "is_public": True,
            }
        ])

        def join():
            with patch(
                "app.services.coaching_live._agora_token",
                return_value={
                    "app_id": "a" * 32,
                    "token": "token",
                    "uid": 7,
                    "token_expires_at": "2026-06-24T22:00:00+00:00",
                },
            ):
                return svc.join_public_session_as_guest(session_id, guest)

        with patch.dict(
            os.environ,
            {"AGORA_APP_ID": "a" * 32, "AGORA_APP_CERTIFICATE": "b" * 32},
        ):
            _run(db, join)

        self.assertEqual(db.tables["coaching_live_attendees"][0]["guest_id"], guest)
        self.assertIsNone(db.tables["coaching_live_attendees"][0].get("left_at"))

        leave = _run(
            db, lambda: svc.leave_public_session_as_guest(session_id, guest)
        )
        self.assertTrue(leave["left"])
        self.assertIsNotNone(db.tables["coaching_live_attendees"][0]["left_at"])

    def test_list_live_attendees_roster(self):
        from app.services import coaching_live as svc

        db = _db([
            {
                "id": "s1",
                "coach_id": "coach-1",
                "status": "live",
                "provider": "agora",
                "provider_channel_id": "coach_1_live_s1",
            }
        ])
        db.tables["coaching_live_attendees"] = [
            {
                "id": "a1",
                "session_id": "s1",
                "role": "audience",
                "user_id": "prof-1",
                "joined_at": "2026-06-24T20:00:00+00:00",
                "left_at": None,
            },
            {
                "id": "a2",
                "session_id": "s1",
                "role": "audience",
                "guest_id": "22222222-2222-2222-2222-222222222222",
                "joined_at": "2026-06-24T20:05:00+00:00",
                "left_at": "2026-06-24T20:10:00+00:00",
            },
        ]

        with patch(
            "app.services.coaching_live._client_display_name_for_profile",
            return_value="Alex",
        ), patch(
            "app.services.coaching_live._assert_co_host",
            return_value=None,
        ):
            roster = _run(db, lambda: svc.list_live_attendees("coach-1", "s1"))

        self.assertEqual(roster["watching_now"], 1)
        self.assertEqual(roster["audience_count"], 2)
        self.assertEqual(roster["attendees"][0]["display_name"], "Alex")
        self.assertTrue(roster["attendees"][0]["watching"])
        self.assertFalse(roster["attendees"][1]["watching"])
        self.assertEqual(roster["attendees"][1]["duration_seconds"], 300)

    def test_live_chat_insert_and_list(self):
        from app.services import coaching_live as svc

        db = _db([
            {
                "id": "s1",
                "coach_id": "coach-1",
                "status": "live",
                "provider": "agora",
                "provider_channel_id": "coach_1_live_s1",
            }
        ])
        sent = _run(db, lambda: svc.send_chat_message("prof-1", "s1", "Great cue"))
        self.assertEqual(sent["message"], "Great cue")
        self.assertEqual(sent["sender_role"], "audience")

        out = _run(db, lambda: svc.list_chat_messages("prof-1", "s1"))
        self.assertEqual([m["message"] for m in out], ["Great cue"])

    def test_member_display_name_skips_profile_id_placeholder_email(self):
        from app.services import coaching_live as svc

        ent = {
            "profile_id": "35094212-9b02-49ff-a572-f7d48fd335c5",
            "client_id": "client-1",
            "email": "35094212-9b02-49ff-a572-f7d48fd335c5@app.fitfo",
        }
        db = FakeSupabase(
            {
                "coaching_clients": [
                    {
                        "id": "client-1",
                        "profile_id": "35094212-9b02-49ff-a572-f7d48fd335c5",
                        "preferred_name": "Rohan",
                    }
                ]
            }
        )
        with patch("app.services.coaching_live.get_coaching_supabase", return_value=db):
            name = svc._member_display_name(ent)
        self.assertEqual(name, "Rohan")

    def test_enrich_chat_messages_replaces_uuid_display_name(self):
        from app.services import coaching_live as svc

        db = FakeSupabase(
            {
                "coaching_clients": [
                    {
                        "id": "client-1",
                        "profile_id": "35094212-9b02-49ff-a572-f7d48fd335c5",
                        "name": "Rohan",
                    }
                ]
            }
        )
        rows = [
            {
                "id": "m1",
                "sender_role": "audience",
                "user_id": "35094212-9b02-49ff-a572-f7d48fd335c5",
                "display_name": "35094212-9b02-49ff-a572-f7d48fd335c5",
                "message": "Lets go",
            }
        ]
        with patch("app.services.coaching_live.get_coaching_supabase", return_value=db):
            out = svc._enrich_chat_messages(rows)
        self.assertEqual(out[0]["display_name"], "Rohan")

    def test_duo_partner_can_join_host_existing_live(self):
        from app.services import coaching_live as svc

        db = _db([
            {
                "id": "s1",
                "coach_id": "coach-1",
                "status": "live",
                "provider": "agora",
                "provider_channel_id": "coach_1_live_s1",
            }
        ])
        def run():
            with patch(
                "app.services.coaching_live.community_member_coach_ids",
                return_value=["coach-1", "coach-2"],
            ), patch(
                "app.services.coaching_live._agora_token",
                return_value={
                    "app_id": "a" * 32,
                    "token": "token",
                    "uid": 99,
                    "token_expires_at": "2026-06-24T22:00:00+00:00",
                },
            ):
                return svc.join_session_as_coach("coach-2", "s1")

        with patch.dict(
            os.environ,
            {"AGORA_APP_ID": "a" * 32, "AGORA_APP_CERTIFICATE": "b" * 32},
        ):
            out = _run(db, run)

        self.assertEqual(out["role"], "host")
        self.assertEqual(out["channel"], "coach_1_live_s1")
        self.assertEqual(db.tables["coaching_live_attendees"][-1]["coach_id"], "coach-2")

    def test_start_live_reuses_duo_partner_room(self):
        from app.services import coaching_live as svc

        db = _db([
            {
                "id": "s1",
                "coach_id": "coach-1",
                "status": "live",
                "provider": "agora",
                "provider_channel_id": "coach_1_live_s1",
            }
        ])
        def run():
            with patch(
                "app.services.coaching_live.community_member_coach_ids",
                return_value=["coach-1", "coach-2"],
            ), patch(
                "app.services.coaching_live._agora_token",
                return_value={
                    "app_id": "a" * 32,
                    "token": "token",
                    "uid": 99,
                    "token_expires_at": "2026-06-24T22:00:00+00:00",
                },
            ):
                return svc.start_live_session("coach-2", title="Co-host")

        with patch.dict(
            os.environ,
            {"AGORA_APP_ID": "a" * 32, "AGORA_APP_CERTIFICATE": "b" * 32},
        ):
            out = _run(db, run)

        self.assertEqual(out["session_id"], "s1")
        self.assertEqual(out["role"], "host")
        self.assertEqual(len(db.tables["coaching_live_sessions"]), 1)

    def test_duo_partner_can_end_community_live(self):
        from app.services import coaching_live as svc

        db = _db([
            {
                "id": "s1",
                "coach_id": "coach-1",
                "status": "live",
                "provider": "agora",
                "provider_channel_id": "coach_1_live_s1",
            }
        ])
        def run():
            with patch(
                "app.services.coaching_live.community_member_coach_ids",
                return_value=["coach-1", "coach-2"],
            ):
                return svc.end_live_session("coach-2", "s1")

        out = _run(db, run)

        self.assertEqual(out["status"], "ended")

    def test_member_entitlement_on_duo_partner_coach_grants_live_access(self):
        from app.services import coaching_live as svc

        db = FakeSupabase(
            {
                "coaching_entitlements": [
                    {
                        "id": "ent-1",
                        "profile_id": "prof-1",
                        "coach_id": "coach-2",
                        "client_id": "client-1",
                        "access_active": True,
                    }
                ],
                "coaching_live_sessions": [
                    {
                        "id": "s1",
                        "coach_id": "coach-1",
                        "status": "live",
                        "provider": "agora",
                        "provider_channel_id": "coach_1_live_s1",
                    }
                ],
                "coaching_live_attendees": [],
            }
        )
        def run():
            with patch(
                "app.services.coaching_live.community_member_coach_ids",
                return_value=["coach-1", "coach-2"],
            ), patch(
                "app.services.coaching_entitlements.get_coaching_supabase",
                return_value=db,
            ), patch(
                "app.services.coaching_live._agora_token",
                return_value={
                    "app_id": "a" * 32,
                    "token": "token",
                    "uid": 99,
                    "token_expires_at": "2026-06-24T22:00:00+00:00",
                },
            ):
                return svc.join_session_as_member("prof-1", "s1")

        with patch.dict(
            os.environ,
            {"AGORA_APP_ID": "a" * 32, "AGORA_APP_CERTIFICATE": "b" * 32},
        ):
            out = _run(db, run)

        self.assertEqual(out["role"], "audience")


class LiveClientRouterTests(unittest.TestCase):
    def setUp(self):
        from app.services.rate_limit import live_chat_limiter

        self.client = TestClient(app)
        app.dependency_overrides[require_profile_id] = lambda: "prof-1"
        live_chat_limiter.reset()

    def tearDown(self):
        from app.services.rate_limit import live_chat_limiter

        app.dependency_overrides.pop(require_profile_id, None)
        live_chat_limiter.reset()

    def test_list_endpoint(self):
        with patch(
            "app.routers.coaching_live.coaching_live.list_for_member",
            return_value=[{"id": "s1", "status": "scheduled"}],
        ):
            resp = self.client.get("/coaching/client/live-sessions?coach_id=coach-1")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["sessions"][0]["id"], "s1")

    def test_list_gated(self):
        with patch(
            "app.routers.coaching_live.coaching_live.list_for_member",
            side_effect=PermissionError(),
        ):
            resp = self.client.get("/coaching/client/live-sessions?coach_id=coach-x")
        self.assertEqual(resp.status_code, 403)

    def test_ask_question_endpoint(self):
        with patch(
            "app.routers.coaching_live.coaching_live.ask_question",
            return_value={"id": "q1", "body": "hi"},
        ):
            resp = self.client.post(
                "/coaching/client/live-sessions/s1/questions", json={"body": "hi"}
            )
        self.assertEqual(resp.status_code, 201)

    def test_questions_list_endpoint(self):
        with patch(
            "app.routers.coaching_live.coaching_live.list_questions",
            return_value=[{"id": "q1"}],
        ):
            resp = self.client.get("/coaching/client/live-sessions/s1/questions")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["questions"][0]["id"], "q1")

    def test_join_endpoint(self):
        with patch(
            "app.routers.coaching_live.coaching_live.join_session_as_member",
            return_value={"session_id": "s1", "provider": "agora", "role": "audience"},
        ):
            resp = self.client.post("/coaching/client/live-sessions/s1/join")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["role"], "audience")

    def test_chat_endpoint(self):
        with patch(
            "app.routers.coaching_live.coaching_live.send_chat_message",
            return_value={"id": "m1", "message": "hi"},
        ):
            resp = self.client.post(
                "/coaching/client/live-sessions/s1/chat", json={"message": "hi"}
            )
        self.assertEqual(resp.status_code, 201)
        self.assertEqual(resp.json()["id"], "m1")

    def test_chat_endpoint_rate_limited(self):
        with patch(
            "app.routers.coaching_live.coaching_live.send_chat_message",
            return_value={"id": "m1", "message": "hi"},
        ):
            first = self.client.post(
                "/coaching/client/live-sessions/s1/chat", json={"message": "hi"}
            )
            second = self.client.post(
                "/coaching/client/live-sessions/s1/chat", json={"message": "again"}
            )
        self.assertEqual(first.status_code, 201)
        self.assertEqual(second.status_code, 429)


class LiveCoachRouterTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)
        app.dependency_overrides[require_coach] = lambda: {"id": "coach-1", "handle": "rohan"}

    def tearDown(self):
        app.dependency_overrides.pop(require_coach, None)

    def test_coach_create(self):
        with patch(
            "app.routers.coaching_coach.coaching_live.create_session",
            return_value={"id": "s1", "title": "Form Friday"},
        ):
            resp = self.client.post(
                "/coaching/live-sessions",
                json={"title": "Form Friday", "scheduled_start_at": "2026-07-01T19:00:00Z"},
            )
        self.assertEqual(resp.status_code, 201)
        self.assertEqual(resp.json()["title"], "Form Friday")

    def test_coach_start_live(self):
        with patch(
            "app.routers.coaching_coach.coaching_live.start_live_session",
            return_value={"session_id": "s1", "provider": "agora", "role": "host"},
        ):
            resp = self.client.post("/coaching/live/start", json={"title": "Form Friday"})
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["role"], "host")

    def test_coach_end_live(self):
        with patch(
            "app.routers.coaching_coach.coaching_live.end_live_session",
            return_value={"id": "s1", "status": "ended"},
        ):
            resp = self.client.post("/coaching/live-sessions/s1/end")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["status"], "ended")


class ProfanityCensorTests(unittest.TestCase):
    def test_masks_banned_word(self):
        from app.services.profanity import censor

        self.assertEqual(censor("that is fuck"), "that is f***")
        self.assertEqual(censor("Shit happens"), "S*** happens")

    def test_leaves_clean_text_untouched(self):
        from app.services.profanity import censor

        self.assertEqual(censor("great class today"), "great class today")
        self.assertEqual(censor("assess the situation"), "assess the situation")

    def test_case_insensitive_and_obfuscation(self):
        from app.services.profanity import censor

        self.assertEqual(censor("FUCK"), "F***")
        self.assertNotIn("shit", censor("sh1t").lower())
        self.assertNotIn("fuck", censor("f u c k").lower().replace(" ", ""))

    def test_only_masks_the_word_not_the_message(self):
        from app.services.profanity import censor

        out = censor("you are a bitch but ok")
        self.assertTrue(out.startswith("you are a b"))
        self.assertTrue(out.endswith("but ok"))


class LiveChatMuteTests(unittest.TestCase):
    def _live_db(self):
        return _db([
            {
                "id": "s1",
                "coach_id": "coach-1",
                "status": "live",
                "provider": "agora",
                "provider_channel_id": "coach_1_live_s1",
            }
        ])

    def test_muted_member_cannot_send(self):
        from app.services import coaching_live as svc
        from app.services.coaching_live_mute import MutedError

        db = self._live_db()
        _run(db, lambda: svc.mute_participant_as_coach("coach-1", "s1", "prof-1", duration="1h"))
        with self.assertRaises(MutedError):
            _run(db, lambda: svc.send_chat_message("prof-1", "s1", "let me post"))

    def test_unmute_restores_posting(self):
        from app.services import coaching_live as svc

        db = self._live_db()
        _run(db, lambda: svc.mute_participant_as_coach("coach-1", "s1", "prof-1", duration="forever"))
        _run(db, lambda: svc.unmute_participant_as_coach("coach-1", "s1", "prof-1"))
        sent = _run(db, lambda: svc.send_chat_message("prof-1", "s1", "back again"))
        self.assertEqual(sent["message"], "back again")

    def test_coach_send_bypasses_mute(self):
        from app.services import coaching_live as svc

        db = self._live_db()
        _run(db, lambda: svc.mute_participant_as_coach("coach-1", "s1", "prof-1", duration="forever"))
        sent = _run(db, lambda: svc.send_chat_message_as_coach("coach-1", "s1", "coach msg"))
        self.assertEqual(sent["sender_role"], "coach")

    def test_expired_mute_allows_send(self):
        from app.services import coaching_live as svc

        db = self._live_db()
        db.tables["coaching_live_chat_mutes"] = [
            {
                "coach_id": "coach-1",
                "user_id": "prof-1",
                "muted_until": "2020-01-01T00:00:00Z",
            }
        ]
        sent = _run(db, lambda: svc.send_chat_message("prof-1", "s1", "expired now"))
        self.assertEqual(sent["message"], "expired now")

    def test_censors_stored_chat(self):
        from app.services import coaching_live as svc

        db = self._live_db()
        sent = _run(db, lambda: svc.send_chat_message("prof-1", "s1", "this is shit"))
        self.assertEqual(sent["message"], "this is s***")


if __name__ == "__main__":
    unittest.main()
