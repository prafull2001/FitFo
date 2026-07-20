from __future__ import annotations

import os
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app
from app.routers.deps import require_profile_id
from app.services.coaching_auth import require_coach
from tests.coaching_fakes import FakeSupabase

NOW = datetime(2026, 7, 15, 21, 0, tzinfo=timezone.utc)


def _db(**extra):
    tables = {
        "coaching_coaches": [
            {"id": "coach-1", "name": "Ada", "brand_name": "Ada Fit", "profile_id": "coach-prof"}
        ],
        "coaching_clients": [
            {
                "id": "client-1",
                "coach_id": "coach-1",
                "profile_id": "prof-1",
                "name": "Client One",
                "preferred_name": "Cee",
            }
        ],
        "coaching_entitlements": [
            {
                "id": "ent-1",
                "profile_id": "prof-1",
                "coach_id": "coach-1",
                "client_id": "client-1",
                "access_active": True,
            }
        ],
        "coaching_private_calls": [],
        "coaching_live_sessions": [],
    }
    tables.update(extra)
    return FakeSupabase(tables)


def _patch(db):
    return [
        patch("app.services.coaching_private_calls.get_coaching_supabase", return_value=db),
        patch("app.services.coaching_entitlements.get_coaching_supabase", return_value=db),
        patch("app.services.coaching_live.get_coaching_supabase", return_value=db),
        patch(
            "app.services.coaching_private_calls._assert_agora_ready",
            return_value=None,
        ),
        patch(
            "app.services.coaching_private_calls._agora_publisher_token",
            return_value={
                "app_id": "app",
                "token": "tok",
                "uid": 42,
                "token_expires_at": "2026-07-15T23:00:00+00:00",
            },
        ),
        patch(
            "app.services.coaching_notifications.notify_private_call_ringing",
            return_value=None,
        ),
        patch(
            "app.services.coaching_private_calls._end_coach_live_if_needed",
            return_value=None,
        ),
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


class PrivateCallServiceTests(unittest.TestCase):
    def test_start_answer_end(self):
        from app.services import coaching_private_calls as svc

        db = _db()

        started = _run(
            db,
            lambda: svc.start_call("coach-1", "client-1", media_mode="video", now=NOW),
        )
        self.assertEqual(started["status"], "ringing")
        self.assertIsNone(started["join"])
        call_id = started["id"]

        answered = _run(
            db,
            lambda: svc.answer_call("prof-1", call_id, now=NOW + timedelta(seconds=5)),
        )
        self.assertEqual(answered["status"], "active")
        self.assertEqual(answered["join"]["role"], "publisher")
        self.assertEqual(answered["join"]["provider"], "agora")

        coach_join = _run(
            db,
            lambda: svc.join_call(
                actor="coach", actor_id="coach-1", call_id=call_id, now=NOW + timedelta(seconds=6)
            ),
        )
        self.assertEqual(coach_join["join"]["channel"], answered["join"]["channel"])

        ended = _run(
            db,
            lambda: svc.end_call(
                actor="coach",
                actor_id="coach-1",
                call_id=call_id,
                now=NOW + timedelta(minutes=2),
            ),
        )
        self.assertEqual(ended["status"], "ended")
        self.assertEqual(ended["ended_by"], "coach")

    def test_decline(self):
        from app.services import coaching_private_calls as svc

        db = _db()
        started = _run(db, lambda: svc.start_call("coach-1", "client-1", now=NOW))
        out = _run(db, lambda: svc.decline_call("prof-1", started["id"], now=NOW))
        self.assertEqual(out["status"], "declined")

    def test_cancel(self):
        from app.services import coaching_private_calls as svc

        db = _db()
        started = _run(db, lambda: svc.start_call("coach-1", "client-1", now=NOW))
        out = _run(db, lambda: svc.cancel_call("coach-1", started["id"], now=NOW))
        self.assertEqual(out["status"], "canceled")

    def test_miss_timeout(self):
        from app.services import coaching_private_calls as svc

        db = _db()
        started = _run(db, lambda: svc.start_call("coach-1", "client-1", now=NOW))
        late = NOW + timedelta(seconds=50)
        out = _run(
            db,
            lambda: svc.get_call(
                started["id"], actor="coach", actor_id="coach-1", now=late
            ),
        )
        self.assertEqual(out["status"], "missed")

    def test_busy_second_start(self):
        from app.services import coaching_private_calls as svc

        db = _db()
        _run(db, lambda: svc.start_call("coach-1", "client-1", now=NOW))
        with self.assertRaises(ValueError) as ctx:
            _run(db, lambda: svc.start_call("coach-1", "client-1", now=NOW))
        self.assertEqual(str(ctx.exception), "call_busy")

    def test_wrong_profile_cannot_answer(self):
        from app.services import coaching_private_calls as svc

        db = _db()
        started = _run(db, lambda: svc.start_call("coach-1", "client-1", now=NOW))
        with self.assertRaises(PermissionError):
            _run(db, lambda: svc.answer_call("other-prof", started["id"], now=NOW))

    def test_client_not_linked(self):
        from app.services import coaching_private_calls as svc

        db = _db(
            coaching_clients=[
                {
                    "id": "client-1",
                    "coach_id": "coach-1",
                    "profile_id": None,
                    "name": "Client One",
                }
            ],
            coaching_entitlements=[],
        )
        with self.assertRaises(ValueError) as ctx:
            _run(db, lambda: svc.start_call("coach-1", "client-1", now=NOW))
        self.assertEqual(str(ctx.exception), "client_not_linked")

    def test_start_ends_active_live_then_rings(self):
        from app.services import coaching_private_calls as svc

        db = _db(
            coaching_live_sessions=[
                {
                    "id": "live-1",
                    "coach_id": "coach-1",
                    "status": "live",
                    "started_at": NOW.isoformat(),
                    "scheduled_start_at": NOW.isoformat(),
                }
            ]
        )
        # Exercise the real end-live path (default patch stubs it out).
        with patch(
            "app.services.coaching_private_calls.get_coaching_supabase",
            return_value=db,
        ), patch(
            "app.services.coaching_entitlements.get_coaching_supabase",
            return_value=db,
        ), patch(
            "app.services.coaching_live.get_coaching_supabase",
            return_value=db,
        ), patch(
            "app.services.coaching_private_calls._assert_agora_ready",
            return_value=None,
        ), patch(
            "app.services.coaching_notifications.notify_private_call_ringing",
            return_value=None,
        ):
            started = svc.start_call("coach-1", "client-1", media_mode="video", now=NOW)

        self.assertEqual(started["status"], "ringing")
        live_rows = db.tables["coaching_live_sessions"]
        self.assertEqual(live_rows[0]["status"], "ended")
        self.assertTrue(any(c.get("status") == "ringing" for c in db.tables["coaching_private_calls"]))


class PrivateCallRouterTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)
        app.dependency_overrides[require_coach] = lambda: {"id": "coach-1", "handle": "ada"}
        app.dependency_overrides[require_profile_id] = lambda: "prof-1"

    def tearDown(self):
        app.dependency_overrides.pop(require_coach, None)
        app.dependency_overrides.pop(require_profile_id, None)

    def test_coach_start_client_answer(self):
        db = _db()
        with patch.dict(os.environ, {"AGORA_APP_ID": "x", "AGORA_APP_CERTIFICATE": "y"}):
            ps = _patch(db)
            for p in ps:
                p.start()
            try:
                resp = self.client.post(
                    "/coaching/private-calls",
                    json={"client_id": "client-1", "media_mode": "video"},
                )
                self.assertEqual(resp.status_code, 200, resp.text)
                call_id = resp.json()["id"]
                self.assertEqual(resp.json()["status"], "ringing")

                ans = self.client.post(f"/coaching/client/private-calls/{call_id}/answer")
                self.assertEqual(ans.status_code, 200, ans.text)
                self.assertEqual(ans.json()["status"], "active")
                self.assertIn("join", ans.json())
            finally:
                for p in ps:
                    p.stop()


if __name__ == "__main__":
    unittest.main()
