from __future__ import annotations

import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app
from app.routers.deps import require_profile_id
from app.services.coaching_auth import require_coach
from tests.coaching_fakes import FakeSupabase

NOW = datetime(2026, 8, 3, 17, 0, tzinfo=timezone.utc)
SOON = NOW + timedelta(days=1)


def _db(**extra):
    tables = {
        "coaching_coaches": [
            {
                "id": "coach-1",
                "name": "Ada",
                "brand_name": "Ada Fit",
                "profile_id": "coach-prof",
            }
        ],
        "coaching_clients": [
            {
                "id": "client-1",
                "coach_id": "coach-1",
                "profile_id": "prof-1",
                "name": "Client One",
                "preferred_name": "Cee",
            },
            {
                "id": "client-2",
                "coach_id": "coach-1",
                "profile_id": "prof-2",
                "name": "Client Two",
                "preferred_name": "Dee",
            },
            {
                "id": "client-other",
                "coach_id": "coach-2",
                "profile_id": "prof-3",
                "name": "Someone Else",
            },
        ],
        "coaching_entitlements": [
            {
                "id": "ent-1",
                "profile_id": "prof-1",
                "coach_id": "coach-1",
                "client_id": "client-1",
                "access_active": True,
            },
            {
                "id": "ent-2",
                "profile_id": "prof-2",
                "coach_id": "coach-1",
                "client_id": "client-2",
                "access_active": True,
            },
        ],
        "coaching_scheduled_calls": [],
        "coaching_private_calls": [],
        "coaching_live_sessions": [],
        "coaching_notifications": [],
    }
    tables.update(extra)
    return FakeSupabase(tables)


def _patches(db):
    """Patch the DB everywhere the service reaches, and silence real pushes."""
    return [
        patch(
            "app.services.coaching_scheduled_calls.get_coaching_supabase",
            return_value=db,
        ),
        patch(
            "app.services.coaching_entitlements.get_coaching_supabase",
            return_value=db,
        ),
        patch(
            "app.services.coaching_notifications.get_coaching_supabase",
            return_value=db,
        ),
        patch(
            "app.services.coaching_notifications._push_to_profile",
            return_value=None,
        ),
    ]


def _run(db, fn, extra_patches=()):
    ps = [*_patches(db), *extra_patches]
    for p in ps:
        p.start()
    try:
        return fn()
    finally:
        for p in ps:
            p.stop()


class ScheduledCallServiceTests(unittest.TestCase):
    def test_booking_without_approval_is_confirmed_immediately(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db()
        call = _run(
            db,
            lambda: svc.create_call(
                "coach-1",
                "client-1",
                scheduled_start_at=SOON.isoformat(),
                duration_minutes=30,
                title="Form check",
                requires_approval=False,
                now=NOW,
            ),
        )
        self.assertEqual(call["status"], "confirmed")
        self.assertFalse(call["requires_approval"])
        self.assertEqual(call["title"], "Form check")
        self.assertEqual(call["client_profile_id"], "prof-1")

    def test_approval_required_starts_pending_then_client_accepts(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db()
        call = _run(
            db,
            lambda: svc.create_call(
                "coach-1",
                "client-1",
                scheduled_start_at=SOON.isoformat(),
                requires_approval=True,
                now=NOW,
            ),
        )
        self.assertEqual(call["status"], "pending")

        accepted = _run(
            db,
            lambda: svc.respond("prof-1", call["id"], accept=True, now=NOW),
        )
        self.assertEqual(accepted["status"], "confirmed")
        self.assertIsNotNone(accepted["responded_at"])

    def test_client_can_decline_with_a_reason(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db()
        call = _run(
            db,
            lambda: svc.create_call(
                "coach-1",
                "client-1",
                scheduled_start_at=SOON.isoformat(),
                requires_approval=True,
                now=NOW,
            ),
        )
        declined = _run(
            db,
            lambda: svc.respond(
                "prof-1", call["id"], accept=False, reason="Work meeting", now=NOW
            ),
        )
        self.assertEqual(declined["status"], "declined")
        self.assertEqual(declined["decline_reason"], "Work meeting")

    def test_responding_twice_is_rejected(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db()
        call = _run(
            db,
            lambda: svc.create_call(
                "coach-1",
                "client-1",
                scheduled_start_at=SOON.isoformat(),
                requires_approval=True,
                now=NOW,
            ),
        )
        _run(db, lambda: svc.respond("prof-1", call["id"], accept=True, now=NOW))
        with self.assertRaises(ValueError) as ctx:
            _run(db, lambda: svc.respond("prof-1", call["id"], accept=True, now=NOW))
        self.assertEqual(str(ctx.exception), "call_not_pending")

    def test_another_clients_profile_cannot_respond(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db()
        call = _run(
            db,
            lambda: svc.create_call(
                "coach-1",
                "client-1",
                scheduled_start_at=SOON.isoformat(),
                requires_approval=True,
                now=NOW,
            ),
        )
        with self.assertRaises(PermissionError):
            _run(db, lambda: svc.respond("prof-2", call["id"], accept=True, now=NOW))

    def test_coach_cannot_schedule_another_coachs_client(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db()
        with self.assertRaises(PermissionError):
            _run(
                db,
                lambda: svc.create_call(
                    "coach-1",
                    "client-other",
                    scheduled_start_at=SOON.isoformat(),
                    now=NOW,
                ),
            )

    def test_start_in_the_past_is_rejected(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db()
        with self.assertRaises(ValueError) as ctx:
            _run(
                db,
                lambda: svc.create_call(
                    "coach-1",
                    "client-1",
                    scheduled_start_at=(NOW - timedelta(hours=1)).isoformat(),
                    now=NOW,
                ),
            )
        self.assertEqual(str(ctx.exception), "start_in_past")

    def test_overlapping_slot_is_rejected(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db()
        _run(
            db,
            lambda: svc.create_call(
                "coach-1",
                "client-1",
                scheduled_start_at=SOON.isoformat(),
                duration_minutes=60,
                now=NOW,
            ),
        )
        # Starts 30 minutes into the first call: overlap.
        with self.assertRaises(ValueError) as ctx:
            _run(
                db,
                lambda: svc.create_call(
                    "coach-1",
                    "client-2",
                    scheduled_start_at=(SOON + timedelta(minutes=30)).isoformat(),
                    duration_minutes=30,
                    now=NOW,
                ),
            )
        self.assertEqual(str(ctx.exception), "slot_conflict")

    def test_back_to_back_slots_are_allowed(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db()
        _run(
            db,
            lambda: svc.create_call(
                "coach-1",
                "client-1",
                scheduled_start_at=SOON.isoformat(),
                duration_minutes=30,
                now=NOW,
            ),
        )
        second = _run(
            db,
            lambda: svc.create_call(
                "coach-1",
                "client-2",
                scheduled_start_at=(SOON + timedelta(minutes=30)).isoformat(),
                duration_minutes=30,
                now=NOW,
            ),
        )
        self.assertEqual(second["status"], "confirmed")

    def test_cancelled_slot_frees_the_time(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db()
        first = _run(
            db,
            lambda: svc.create_call(
                "coach-1",
                "client-1",
                scheduled_start_at=SOON.isoformat(),
                duration_minutes=60,
                now=NOW,
            ),
        )
        _run(
            db,
            lambda: svc.cancel_call(
                actor="coach", actor_id="coach-1", call_id=first["id"], now=NOW
            ),
        )
        second = _run(
            db,
            lambda: svc.create_call(
                "coach-1",
                "client-2",
                scheduled_start_at=SOON.isoformat(),
                duration_minutes=60,
                now=NOW,
            ),
        )
        self.assertEqual(second["status"], "confirmed")

    def test_moving_an_approved_call_sends_it_back_to_pending(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db()
        call = _run(
            db,
            lambda: svc.create_call(
                "coach-1",
                "client-1",
                scheduled_start_at=SOON.isoformat(),
                requires_approval=True,
                now=NOW,
            ),
        )
        _run(db, lambda: svc.respond("prof-1", call["id"], accept=True, now=NOW))

        moved = _run(
            db,
            lambda: svc.update_call(
                "coach-1",
                call["id"],
                scheduled_start_at=(SOON + timedelta(hours=2)).isoformat(),
                now=NOW,
            ),
        )
        self.assertEqual(moved["status"], "pending")
        self.assertIsNone(moved["responded_at"])

    def test_editing_only_the_title_keeps_the_confirmation(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db()
        call = _run(
            db,
            lambda: svc.create_call(
                "coach-1",
                "client-1",
                scheduled_start_at=SOON.isoformat(),
                requires_approval=True,
                now=NOW,
            ),
        )
        _run(db, lambda: svc.respond("prof-1", call["id"], accept=True, now=NOW))
        edited = _run(
            db,
            lambda: svc.update_call(
                "coach-1", call["id"], title="Week 3 review", now=NOW
            ),
        )
        self.assertEqual(edited["status"], "confirmed")
        self.assertEqual(edited["title"], "Week 3 review")

    def test_turning_approval_off_confirms_the_call(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db()
        call = _run(
            db,
            lambda: svc.create_call(
                "coach-1",
                "client-1",
                scheduled_start_at=SOON.isoformat(),
                requires_approval=True,
                now=NOW,
            ),
        )
        self.assertEqual(call["status"], "pending")
        updated = _run(
            db,
            lambda: svc.update_call(
                "coach-1", call["id"], requires_approval=False, now=NOW
            ),
        )
        self.assertEqual(updated["status"], "confirmed")

    def test_a_confirmed_call_is_startable_at_any_time(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db()
        call = _run(
            db,
            lambda: svc.create_call(
                "coach-1",
                "client-1",
                scheduled_start_at=SOON.isoformat(),
                duration_minutes=30,
                now=NOW,
            ),
        )
        # A day out: the coach can still ring on demand.
        self.assertTrue(call["can_start"])

        at_time = _run(
            db,
            lambda: svc.get_for_coach("coach-1", call["id"], now=SOON),
        )
        self.assertTrue(at_time["can_start"])

        long_after = _run(
            db,
            lambda: svc.get_for_coach(
                "coach-1", call["id"], now=SOON + timedelta(hours=3)
            ),
        )
        self.assertTrue(long_after["can_start"])

    def test_starting_a_pending_call_is_rejected(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db()
        call = _run(
            db,
            lambda: svc.create_call(
                "coach-1",
                "client-1",
                scheduled_start_at=SOON.isoformat(),
                requires_approval=True,
                now=NOW,
            ),
        )
        with self.assertRaises(ValueError) as ctx:
            _run(db, lambda: svc.start_call("coach-1", call["id"], now=SOON))
        self.assertEqual(str(ctx.exception), "awaiting_client_approval")

    def test_starting_well_before_the_scheduled_time_is_allowed(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db()
        call = _run(
            db,
            lambda: svc.create_call(
                "coach-1",
                "client-1",
                scheduled_start_at=SOON.isoformat(),
                now=NOW,
            ),
        )
        # NOW is a day before SOON; the coach can still ring immediately.
        fake_live = {"id": "live-call-early", "status": "ringing", "join": None}
        started = _run(
            db,
            lambda: svc.start_call("coach-1", call["id"], now=NOW),
            extra_patches=[
                patch(
                    "app.services.coaching_private_calls.start_call",
                    return_value=fake_live,
                )
            ],
        )
        self.assertEqual(started["private_call_id"], "live-call-early")
        self.assertEqual(started["started_at"], NOW.isoformat())

    def test_start_spawns_a_private_call_and_links_it(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db()
        call = _run(
            db,
            lambda: svc.create_call(
                "coach-1",
                "client-1",
                scheduled_start_at=SOON.isoformat(),
                now=NOW,
            ),
        )
        fake_live = {"id": "live-call-1", "status": "ringing", "join": None}
        started = _run(
            db,
            lambda: svc.start_call("coach-1", call["id"], now=SOON),
            extra_patches=[
                patch(
                    "app.services.coaching_private_calls.start_call",
                    return_value=fake_live,
                )
            ],
        )
        self.assertEqual(started["private_call_id"], "live-call-1")
        self.assertIsNotNone(started["started_at"])
        self.assertEqual(started["call"]["status"], "ringing")

    def test_client_list_shows_upcoming_and_hides_declined(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db()
        keep = _run(
            db,
            lambda: svc.create_call(
                "coach-1",
                "client-1",
                scheduled_start_at=SOON.isoformat(),
                now=NOW,
            ),
        )
        drop = _run(
            db,
            lambda: svc.create_call(
                "coach-1",
                "client-1",
                scheduled_start_at=(SOON + timedelta(hours=4)).isoformat(),
                requires_approval=True,
                now=NOW,
            ),
        )
        _run(db, lambda: svc.respond("prof-1", drop["id"], accept=False, now=NOW))

        calls = _run(db, lambda: svc.list_for_client("prof-1", now=NOW))
        ids = [c["id"] for c in calls]
        self.assertIn(keep["id"], ids)
        self.assertNotIn(drop["id"], ids)

    def test_coach_list_attaches_client_names_in_time_order(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db()
        _run(
            db,
            lambda: svc.create_call(
                "coach-1",
                "client-2",
                scheduled_start_at=(SOON + timedelta(hours=3)).isoformat(),
                now=NOW,
            ),
        )
        _run(
            db,
            lambda: svc.create_call(
                "coach-1",
                "client-1",
                scheduled_start_at=SOON.isoformat(),
                now=NOW,
            ),
        )
        calls = _run(db, lambda: svc.list_for_coach("coach-1", now=NOW))
        self.assertEqual([c["client_name"] for c in calls], ["Cee", "Dee"])


class ScheduledCallApiTests(unittest.TestCase):
    """Route-level checks: auth wiring and the status codes the UI branches on."""

    def setUp(self):
        app.dependency_overrides[require_coach] = lambda: {
            "id": "coach-1",
            "handle": "ada",
        }
        app.dependency_overrides[require_profile_id] = lambda: "prof-1"
        self.client = TestClient(app)

    def tearDown(self):
        app.dependency_overrides.clear()

    def test_schedule_then_accept_round_trip(self):
        db = _db()
        ps = _patches(db)
        for p in ps:
            p.start()
        try:
            created = self.client.post(
                "/coaching/scheduled-calls",
                json={
                    "client_id": "client-1",
                    "scheduled_start_at": (
                        datetime.now(timezone.utc) + timedelta(days=2)
                    ).isoformat(),
                    "duration_minutes": 45,
                    "title": "Check in",
                    "requires_approval": True,
                },
            )
            self.assertEqual(created.status_code, 201, created.text)
            call_id = created.json()["id"]
            self.assertEqual(created.json()["status"], "pending")

            listed = self.client.get("/coaching/scheduled-calls")
            self.assertEqual(listed.status_code, 200)
            self.assertEqual(len(listed.json()["calls"]), 1)

            accepted = self.client.post(
                f"/coaching/client/scheduled-calls/{call_id}/accept"
            )
            self.assertEqual(accepted.status_code, 200, accepted.text)
            self.assertEqual(accepted.json()["status"], "confirmed")

            mine = self.client.get("/coaching/client/scheduled-calls")
            self.assertEqual(mine.status_code, 200)
            self.assertEqual(len(mine.json()["calls"]), 1)
        finally:
            for p in ps:
                p.stop()

    def test_overlap_returns_409(self):
        db = _db()
        ps = _patches(db)
        for p in ps:
            p.start()
        try:
            start = (datetime.now(timezone.utc) + timedelta(days=2)).isoformat()
            first = self.client.post(
                "/coaching/scheduled-calls",
                json={
                    "client_id": "client-1",
                    "scheduled_start_at": start,
                    "duration_minutes": 60,
                },
            )
            self.assertEqual(first.status_code, 201, first.text)

            second = self.client.post(
                "/coaching/scheduled-calls",
                json={
                    "client_id": "client-2",
                    "scheduled_start_at": start,
                    "duration_minutes": 60,
                },
            )
            self.assertEqual(second.status_code, 409)
            self.assertEqual(second.json()["detail"], "slot_conflict")
        finally:
            for p in ps:
                p.stop()

    def test_past_start_returns_400(self):
        db = _db()
        ps = _patches(db)
        for p in ps:
            p.start()
        try:
            res = self.client.post(
                "/coaching/scheduled-calls",
                json={
                    "client_id": "client-1",
                    "scheduled_start_at": (
                        datetime.now(timezone.utc) - timedelta(hours=2)
                    ).isoformat(),
                },
            )
            self.assertEqual(res.status_code, 400)
            self.assertEqual(res.json()["detail"], "start_in_past")
        finally:
            for p in ps:
                p.stop()

    def test_unknown_client_returns_404(self):
        db = _db()
        ps = _patches(db)
        for p in ps:
            p.start()
        try:
            res = self.client.post(
                "/coaching/scheduled-calls",
                json={
                    "client_id": "nope",
                    "scheduled_start_at": (
                        datetime.now(timezone.utc) + timedelta(days=1)
                    ).isoformat(),
                },
            )
            self.assertEqual(res.status_code, 404)
        finally:
            for p in ps:
                p.stop()


if __name__ == "__main__":
    unittest.main()


class ScheduledCallEdgeCaseTests(unittest.TestCase):
    """Boundaries, adversarial input, idempotency, and timezone handling."""

    # ── duration boundaries ────────────────────────────────────────────────

    def test_duration_bounds_are_enforced(self):
        from app.services import coaching_scheduled_calls as svc

        for minutes in (5, 480):
            db = _db()
            call = _run(
                db,
                lambda m=minutes: svc.create_call(
                    "coach-1",
                    "client-1",
                    scheduled_start_at=SOON.isoformat(),
                    duration_minutes=m,
                    now=NOW,
                ),
            )
            self.assertEqual(call["duration_minutes"], minutes)

        for bad in (4, 481, 0, -30):
            db = _db()
            with self.assertRaises(ValueError, msg=f"{bad} should be rejected") as ctx:
                _run(
                    db,
                    lambda b=bad: svc.create_call(
                        "coach-1",
                        "client-1",
                        scheduled_start_at=SOON.isoformat(),
                        duration_minutes=b,
                        now=NOW,
                    ),
                )
            self.assertEqual(str(ctx.exception), "invalid_duration")

    def test_non_numeric_duration_is_rejected(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db()
        with self.assertRaises(ValueError) as ctx:
            _run(
                db,
                lambda: svc.create_call(
                    "coach-1",
                    "client-1",
                    scheduled_start_at=SOON.isoformat(),
                    duration_minutes="thirty",
                    now=NOW,
                ),
            )
        self.assertEqual(str(ctx.exception), "invalid_duration")

    # ── adversarial input ──────────────────────────────────────────────────

    def test_malformed_start_time_is_rejected_not_silently_defaulted(self):
        from app.services import coaching_scheduled_calls as svc

        for bad in ("not-a-date", "2026-13-45T99:99:99", "", None):
            db = _db()
            with self.assertRaises(ValueError, msg=f"{bad!r} should be rejected"):
                _run(
                    db,
                    lambda b=bad: svc.create_call(
                        "coach-1", "client-1", scheduled_start_at=b, now=NOW
                    ),
                )

    def test_overlong_title_and_note_are_truncated_not_rejected(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db()
        call = _run(
            db,
            lambda: svc.create_call(
                "coach-1",
                "client-1",
                scheduled_start_at=SOON.isoformat(),
                title="T" * 500,
                note="N" * 5000,
                now=NOW,
            ),
        )
        self.assertEqual(len(call["title"]), 120)
        self.assertEqual(len(call["note"]), 1000)

    def test_unicode_and_whitespace_titles_survive(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db()
        call = _run(
            db,
            lambda: svc.create_call(
                "coach-1",
                "client-1",
                scheduled_start_at=SOON.isoformat(),
                title="  Форма проверка 💪  ",
                now=NOW,
            ),
        )
        self.assertEqual(call["title"], "Форма проверка 💪")

    def test_blank_title_falls_back_to_the_default(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db()
        call = _run(
            db,
            lambda: svc.create_call(
                "coach-1",
                "client-1",
                scheduled_start_at=SOON.isoformat(),
                title="   ",
                now=NOW,
            ),
        )
        self.assertEqual(call["title"], "Coaching call")

    def test_invalid_media_mode_is_rejected(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db()
        with self.assertRaises(ValueError) as ctx:
            _run(
                db,
                lambda: svc.create_call(
                    "coach-1",
                    "client-1",
                    scheduled_start_at=SOON.isoformat(),
                    media_mode="hologram",
                    now=NOW,
                ),
            )
        self.assertEqual(str(ctx.exception), "invalid_media_mode")

    # ── timezone handling ──────────────────────────────────────────────────

    def test_offset_timestamps_are_normalized_to_utc_for_conflicts(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db()
        # 2026-08-04 18:00 UTC expressed as 23:30 at +05:30.
        utc_form = datetime(2026, 8, 4, 18, 0, tzinfo=timezone.utc)
        _run(
            db,
            lambda: svc.create_call(
                "coach-1",
                "client-1",
                scheduled_start_at=utc_form.isoformat(),
                duration_minutes=60,
                now=NOW,
            ),
        )
        # Same instant, different notation: must still collide.
        with self.assertRaises(ValueError) as ctx:
            _run(
                db,
                lambda: svc.create_call(
                    "coach-1",
                    "client-2",
                    scheduled_start_at="2026-08-04T23:30:00+05:30",
                    duration_minutes=30,
                    now=NOW,
                ),
            )
        self.assertEqual(str(ctx.exception), "slot_conflict")

    def test_naive_timestamps_are_treated_as_utc(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db()
        call = _run(
            db,
            lambda: svc.create_call(
                "coach-1",
                "client-1",
                scheduled_start_at="2026-08-04T18:00:00",
                now=NOW,
            ),
        )
        self.assertEqual(call["status"], "confirmed")

    def test_zulu_suffix_is_accepted(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db()
        call = _run(
            db,
            lambda: svc.create_call(
                "coach-1",
                "client-1",
                scheduled_start_at="2026-08-04T18:00:00Z",
                now=NOW,
            ),
        )
        self.assertEqual(call["status"], "confirmed")

    # ── conflict window edges ──────────────────────────────────────────────

    def test_a_long_earlier_call_is_still_detected_as_a_conflict(self):
        """Guards the lookback window in find_conflict."""
        from app.services import coaching_scheduled_calls as svc

        db = _db()
        _run(
            db,
            lambda: svc.create_call(
                "coach-1",
                "client-1",
                scheduled_start_at=SOON.isoformat(),
                duration_minutes=480,  # 8 hours
                now=NOW,
            ),
        )
        # Starts 7 hours in: still inside the long call.
        with self.assertRaises(ValueError) as ctx:
            _run(
                db,
                lambda: svc.create_call(
                    "coach-1",
                    "client-2",
                    scheduled_start_at=(SOON + timedelta(hours=7)).isoformat(),
                    duration_minutes=30,
                    now=NOW,
                ),
            )
        self.assertEqual(str(ctx.exception), "slot_conflict")

    def test_conflicts_are_scoped_per_coach(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db(
            coaching_clients=[
                {
                    "id": "client-1",
                    "coach_id": "coach-1",
                    "profile_id": "prof-1",
                    "name": "One",
                },
                {
                    "id": "client-b",
                    "coach_id": "coach-2",
                    "profile_id": "prof-b",
                    "name": "Bee",
                },
            ],
            coaching_entitlements=[
                {
                    "id": "e1",
                    "profile_id": "prof-1",
                    "coach_id": "coach-1",
                    "client_id": "client-1",
                    "access_active": True,
                },
                {
                    "id": "e2",
                    "profile_id": "prof-b",
                    "coach_id": "coach-2",
                    "client_id": "client-b",
                    "access_active": True,
                },
            ],
        )
        _run(
            db,
            lambda: svc.create_call(
                "coach-1",
                "client-1",
                scheduled_start_at=SOON.isoformat(),
                duration_minutes=60,
                now=NOW,
            ),
        )
        # A different coach booking the identical slot must succeed.
        other = _run(
            db,
            lambda: svc.create_call(
                "coach-2",
                "client-b",
                scheduled_start_at=SOON.isoformat(),
                duration_minutes=60,
                now=NOW,
            ),
        )
        self.assertEqual(other["status"], "confirmed")

    # ── can_start is state-gated, not time-gated ───────────────────────────

    def test_can_start_ignores_the_clock_entirely(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db()
        call = _run(
            db,
            lambda: svc.create_call(
                "coach-1",
                "client-1",
                scheduled_start_at=SOON.isoformat(),
                duration_minutes=30,
                now=NOW,
            ),
        )
        cases = [
            (SOON - timedelta(days=7), "a week early"),
            (SOON - timedelta(minutes=16), "just before the old early bound"),
            (SOON, "exactly on time"),
            (SOON + timedelta(minutes=61), "past the old grace window"),
            (SOON + timedelta(days=7), "a week late"),
        ]
        for when, label in cases:
            got = _run(
                db, lambda w=when: svc.get_for_coach("coach-1", call["id"], now=w)
            )
            self.assertTrue(got["can_start"], label)

    def test_pending_calls_are_never_startable(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db()
        call = _run(
            db,
            lambda: svc.create_call(
                "coach-1",
                "client-1",
                scheduled_start_at=SOON.isoformat(),
                requires_approval=True,
                now=NOW,
            ),
        )
        at_time = _run(
            db, lambda: svc.get_for_coach("coach-1", call["id"], now=SOON)
        )
        self.assertFalse(at_time["can_start"])

    # ── idempotency / repeat actions ───────────────────────────────────────

    def test_cancelling_twice_is_rejected_the_second_time(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db()
        call = _run(
            db,
            lambda: svc.create_call(
                "coach-1", "client-1", scheduled_start_at=SOON.isoformat(), now=NOW
            ),
        )
        _run(
            db,
            lambda: svc.cancel_call(
                actor="coach", actor_id="coach-1", call_id=call["id"], now=NOW
            ),
        )
        with self.assertRaises(ValueError) as ctx:
            _run(
                db,
                lambda: svc.cancel_call(
                    actor="coach", actor_id="coach-1", call_id=call["id"], now=NOW
                ),
            )
        self.assertEqual(str(ctx.exception), "call_not_open")

    def test_cancelled_and_declined_calls_cannot_be_started(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db()
        cancelled = _run(
            db,
            lambda: svc.create_call(
                "coach-1", "client-1", scheduled_start_at=SOON.isoformat(), now=NOW
            ),
        )
        _run(
            db,
            lambda: svc.cancel_call(
                actor="coach", actor_id="coach-1", call_id=cancelled["id"], now=NOW
            ),
        )
        with self.assertRaises(ValueError) as ctx:
            _run(db, lambda: svc.start_call("coach-1", cancelled["id"], now=SOON))
        self.assertEqual(str(ctx.exception), "call_not_open")

        declined = _run(
            db,
            lambda: svc.create_call(
                "coach-1",
                "client-1",
                scheduled_start_at=(SOON + timedelta(hours=5)).isoformat(),
                requires_approval=True,
                now=NOW,
            ),
        )
        _run(db, lambda: svc.respond("prof-1", declined["id"], accept=False, now=NOW))
        with self.assertRaises(ValueError):
            _run(
                db,
                lambda: svc.start_call(
                    "coach-1", declined["id"], now=SOON + timedelta(hours=5)
                ),
            )

    def test_cancelled_call_cannot_be_rescheduled(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db()
        call = _run(
            db,
            lambda: svc.create_call(
                "coach-1", "client-1", scheduled_start_at=SOON.isoformat(), now=NOW
            ),
        )
        _run(
            db,
            lambda: svc.cancel_call(
                actor="coach", actor_id="coach-1", call_id=call["id"], now=NOW
            ),
        )
        with self.assertRaises(ValueError) as ctx:
            _run(
                db,
                lambda: svc.update_call(
                    "coach-1",
                    call["id"],
                    scheduled_start_at=(SOON + timedelta(days=1)).isoformat(),
                    now=NOW,
                ),
            )
        self.assertEqual(str(ctx.exception), "call_not_open")

    def test_rescheduling_into_the_past_is_rejected(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db()
        call = _run(
            db,
            lambda: svc.create_call(
                "coach-1", "client-1", scheduled_start_at=SOON.isoformat(), now=NOW
            ),
        )
        with self.assertRaises(ValueError) as ctx:
            _run(
                db,
                lambda: svc.update_call(
                    "coach-1",
                    call["id"],
                    scheduled_start_at=(NOW - timedelta(days=1)).isoformat(),
                    now=NOW,
                ),
            )
        self.assertEqual(str(ctx.exception), "start_in_past")

    def test_rescheduling_onto_its_own_slot_is_allowed(self):
        """The call must not collide with itself."""
        from app.services import coaching_scheduled_calls as svc

        db = _db()
        call = _run(
            db,
            lambda: svc.create_call(
                "coach-1",
                "client-1",
                scheduled_start_at=SOON.isoformat(),
                duration_minutes=30,
                now=NOW,
            ),
        )
        moved = _run(
            db,
            lambda: svc.update_call(
                "coach-1",
                call["id"],
                scheduled_start_at=(SOON + timedelta(minutes=10)).isoformat(),
                now=NOW,
            ),
        )
        self.assertEqual(moved["status"], "confirmed")

    # ── cross-coach authorization ──────────────────────────────────────────

    def test_another_coach_cannot_touch_the_call(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db()
        call = _run(
            db,
            lambda: svc.create_call(
                "coach-1", "client-1", scheduled_start_at=SOON.isoformat(), now=NOW
            ),
        )
        for action in (
            lambda: svc.get_for_coach("coach-2", call["id"], now=NOW),
            lambda: svc.start_call("coach-2", call["id"], now=SOON),
            lambda: svc.complete_call("coach-2", call["id"], now=NOW),
            lambda: svc.update_call("coach-2", call["id"], title="x", now=NOW),
            lambda: svc.cancel_call(
                actor="coach", actor_id="coach-2", call_id=call["id"], now=NOW
            ),
        ):
            with self.assertRaises(PermissionError):
                _run(db, action)

    def test_client_can_cancel_their_own_confirmed_call(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db()
        call = _run(
            db,
            lambda: svc.create_call(
                "coach-1", "client-1", scheduled_start_at=SOON.isoformat(), now=NOW
            ),
        )
        out = _run(
            db,
            lambda: svc.cancel_call(
                actor="client", actor_id="prof-1", call_id=call["id"], now=NOW
            ),
        )
        self.assertEqual(out["status"], "cancelled")
        self.assertEqual(out["cancelled_by"], "client")

    def test_a_different_profile_cannot_cancel_the_call(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db()
        call = _run(
            db,
            lambda: svc.create_call(
                "coach-1", "client-1", scheduled_start_at=SOON.isoformat(), now=NOW
            ),
        )
        with self.assertRaises(PermissionError):
            _run(
                db,
                lambda: svc.cancel_call(
                    actor="client", actor_id="prof-2", call_id=call["id"], now=NOW
                ),
            )

    def test_unknown_actor_is_rejected(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db()
        call = _run(
            db,
            lambda: svc.create_call(
                "coach-1", "client-1", scheduled_start_at=SOON.isoformat(), now=NOW
            ),
        )
        with self.assertRaises(ValueError) as ctx:
            _run(
                db,
                lambda: svc.cancel_call(
                    actor="admin", actor_id="coach-1", call_id=call["id"], now=NOW
                ),
            )
        self.assertEqual(str(ctx.exception), "invalid_actor")

    def test_unlinked_client_cannot_be_scheduled(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db(
            coaching_clients=[
                {
                    "id": "client-x",
                    "coach_id": "coach-1",
                    "profile_id": None,
                    "name": "Unlinked",
                }
            ],
            coaching_entitlements=[],
        )
        with self.assertRaises(ValueError) as ctx:
            _run(
                db,
                lambda: svc.create_call(
                    "coach-1", "client-x", scheduled_start_at=SOON.isoformat(), now=NOW
                ),
            )
        self.assertEqual(str(ctx.exception), "client_not_linked")

    def test_client_without_active_entitlement_is_refused(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db(
            coaching_entitlements=[
                {
                    "id": "ent-1",
                    "profile_id": "prof-1",
                    "coach_id": "coach-1",
                    "client_id": "client-1",
                    "access_active": False,
                }
            ]
        )
        with self.assertRaises(PermissionError):
            _run(
                db,
                lambda: svc.create_call(
                    "coach-1", "client-1", scheduled_start_at=SOON.isoformat(), now=NOW
                ),
            )

    # ── contract shape (web + mobile both read these) ──────────────────────

    def test_public_payload_contract(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db()
        call = _run(
            db,
            lambda: svc.create_call(
                "coach-1", "client-1", scheduled_start_at=SOON.isoformat(), now=NOW
            ),
        )
        required = {
            "id",
            "coach_id",
            "client_id",
            "client_profile_id",
            "title",
            "note",
            "scheduled_start_at",
            "duration_minutes",
            "requires_approval",
            "status",
            "media_mode",
            "responded_at",
            "decline_reason",
            "private_call_id",
            "started_at",
            "completed_at",
            "cancelled_at",
            "cancelled_by",
            "created_by",
            "created_at",
            "updated_at",
            "can_start",
        }
        self.assertTrue(required.issubset(call.keys()), required - call.keys())
        self.assertIsInstance(call["can_start"], bool)
        self.assertIsInstance(call["requires_approval"], bool)
        self.assertIsInstance(call["duration_minutes"], int)
        # client_name is coach-facing only.
        listed = _run(db, lambda: svc.list_for_coach("coach-1", now=NOW))
        self.assertIn("client_name", listed[0])

    def test_notification_failure_does_not_break_scheduling(self):
        """A broken push must never lose the booking."""
        from app.services import coaching_scheduled_calls as svc

        db = _db()
        call = _run(
            db,
            lambda: svc.create_call(
                "coach-1", "client-1", scheduled_start_at=SOON.isoformat(), now=NOW
            ),
            extra_patches=[
                patch(
                    "app.services.coaching_notifications.notify_client_call_scheduled",
                    side_effect=RuntimeError("push provider down"),
                )
            ],
        )
        self.assertEqual(call["status"], "confirmed")
        stored = _run(db, lambda: svc.list_for_coach("coach-1", now=NOW))
        self.assertEqual(len(stored), 1)


class LiveSessionConflictTests(unittest.TestCase):
    """A coach cannot host a broadcast and a 1:1 in the same slot."""

    def _db_with_live(self, *, start: datetime, end: datetime | None, status="scheduled"):
        row = {
            "id": "live-1",
            "coach_id": "coach-1",
            "title": "Weekly Q&A",
            "scheduled_start_at": start.isoformat(),
            "scheduled_end_at": end.isoformat() if end else None,
            "status": status,
        }
        return _db(coaching_live_sessions=[row])

    def test_booking_over_a_live_session_is_rejected(self):
        from app.services import coaching_scheduled_calls as svc

        db = self._db_with_live(start=SOON, end=SOON + timedelta(hours=1))
        with self.assertRaises(ValueError) as ctx:
            _run(
                db,
                lambda: svc.create_call(
                    "coach-1",
                    "client-1",
                    scheduled_start_at=(SOON + timedelta(minutes=30)).isoformat(),
                    duration_minutes=30,
                    now=NOW,
                ),
            )
        self.assertEqual(str(ctx.exception), "slot_conflict")

    def test_booking_beside_a_live_session_is_allowed(self):
        from app.services import coaching_scheduled_calls as svc

        db = self._db_with_live(start=SOON, end=SOON + timedelta(hours=1))
        call = _run(
            db,
            lambda: svc.create_call(
                "coach-1",
                "client-1",
                scheduled_start_at=(SOON + timedelta(hours=1)).isoformat(),
                duration_minutes=30,
                now=NOW,
            ),
        )
        self.assertEqual(call["status"], "confirmed")

    def test_a_cancelled_live_session_does_not_block(self):
        from app.services import coaching_scheduled_calls as svc

        db = self._db_with_live(
            start=SOON, end=SOON + timedelta(hours=1), status="cancelled"
        )
        call = _run(
            db,
            lambda: svc.create_call(
                "coach-1",
                "client-1",
                scheduled_start_at=SOON.isoformat(),
                duration_minutes=30,
                now=NOW,
            ),
        )
        self.assertEqual(call["status"], "confirmed")

    def test_a_live_without_an_end_time_blocks_the_default_length(self):
        from app.services import coaching_scheduled_calls as svc

        db = self._db_with_live(start=SOON, end=None)
        with self.assertRaises(ValueError):
            _run(
                db,
                lambda: svc.create_call(
                    "coach-1",
                    "client-1",
                    scheduled_start_at=(SOON + timedelta(minutes=15)).isoformat(),
                    duration_minutes=30,
                    now=NOW,
                ),
            )
        # ...but a slot past that assumed 30 minutes is free.
        ok = _run(
            db,
            lambda: svc.create_call(
                "coach-1",
                "client-1",
                scheduled_start_at=(SOON + timedelta(minutes=30)).isoformat(),
                duration_minutes=30,
                now=NOW,
            ),
        )
        self.assertEqual(ok["status"], "confirmed")

    def test_another_coachs_live_session_is_irrelevant(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db(
            coaching_live_sessions=[
                {
                    "id": "live-other",
                    "coach_id": "coach-2",
                    "title": "Not mine",
                    "scheduled_start_at": SOON.isoformat(),
                    "scheduled_end_at": (SOON + timedelta(hours=1)).isoformat(),
                    "status": "scheduled",
                }
            ]
        )
        call = _run(
            db,
            lambda: svc.create_call(
                "coach-1",
                "client-1",
                scheduled_start_at=SOON.isoformat(),
                now=NOW,
            ),
        )
        self.assertEqual(call["status"], "confirmed")


class PreCallReminderTests(unittest.TestCase):
    """send_due_reminders fires once, only inside the lead window."""

    def _booked(self, db, *, start: datetime):
        from app.services import coaching_scheduled_calls as svc

        return _run(
            db,
            lambda: svc.create_call(
                "coach-1",
                "client-1",
                scheduled_start_at=start.isoformat(),
                duration_minutes=30,
                now=NOW,
            ),
        )

    def test_a_call_inside_the_lead_window_is_reminded_once(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db()
        start = NOW + timedelta(minutes=10)
        self._booked(db, start=start)

        sent = _run(db, lambda: svc.send_due_reminders(now=NOW))
        self.assertEqual(sent, 1)

        # Second sweep must not re-notify.
        again = _run(db, lambda: svc.send_due_reminders(now=NOW))
        self.assertEqual(again, 0)

    def test_a_call_beyond_the_lead_window_is_left_alone(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db()
        self._booked(db, start=NOW + timedelta(hours=3))
        self.assertEqual(_run(db, lambda: svc.send_due_reminders(now=NOW)), 0)

    def test_a_long_past_call_is_not_reminded(self):
        from app.services import coaching_scheduled_calls as svc

        # Booked in the future, then swept well after it should have run: the
        # job was down, and a late "starting soon" is worse than silence.
        db = _db()
        self._booked(db, start=NOW + timedelta(minutes=10))
        way_later = NOW + timedelta(hours=3)
        self.assertEqual(_run(db, lambda: svc.send_due_reminders(now=way_later)), 0)

    def test_a_pending_call_is_not_reminded(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db()
        _run(
            db,
            lambda: svc.create_call(
                "coach-1",
                "client-1",
                scheduled_start_at=(NOW + timedelta(minutes=10)).isoformat(),
                requires_approval=True,
                now=NOW,
            ),
        )
        self.assertEqual(_run(db, lambda: svc.send_due_reminders(now=NOW)), 0)

    def test_rescheduling_earns_a_fresh_reminder(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db()
        call = self._booked(db, start=NOW + timedelta(minutes=10))
        self.assertEqual(_run(db, lambda: svc.send_due_reminders(now=NOW)), 1)

        moved_to = NOW + timedelta(days=1, minutes=10)
        _run(
            db,
            lambda: svc.update_call(
                "coach-1",
                call["id"],
                scheduled_start_at=moved_to.isoformat(),
                now=NOW,
            ),
        )
        later = moved_to - timedelta(minutes=10)
        self.assertEqual(_run(db, lambda: svc.send_due_reminders(now=later)), 1)

    def test_a_cancelled_call_is_not_reminded(self):
        from app.services import coaching_scheduled_calls as svc

        db = _db()
        call = self._booked(db, start=NOW + timedelta(minutes=10))
        _run(
            db,
            lambda: svc.cancel_call(
                actor="coach", actor_id="coach-1", call_id=call["id"], now=NOW
            ),
        )
        self.assertEqual(_run(db, lambda: svc.send_due_reminders(now=NOW)), 0)
