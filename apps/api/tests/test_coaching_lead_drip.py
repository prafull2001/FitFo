"""Tests for the 31-day coaching lead-nurture drip engine (migration 232).

No network, no real Supabase: ``_FakeSupabase`` is a minimal in-memory stand-in
for the handful of postgrest-style calls the engine makes (select/insert/
update with eq/ilike/in_/order/limit/range), including unique-constraint
rejection on insert so the claim-before-send idempotency lock can be tested
for real rather than assumed. ``coaching_lead_drip._render_for_state`` is
monkeypatched everywhere a send is exercised, since the actual rendering
module (``coaching_drip_emails``) is owned by another agent and may not exist
yet — these tests pin THIS module's storage/state-machine contract, not the
email copy.
"""

from __future__ import annotations

import unittest
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional
from unittest.mock import patch

from app.services import coaching_lead_drip as drip


# ---------------------------------------------------------------------------
# Minimal fake Supabase client
# ---------------------------------------------------------------------------
class _Result:
    def __init__(self, data: List[Dict[str, Any]]) -> None:
        self.data = data


class _FakeTable:
    def __init__(self, name: str, unique_keys=None) -> None:
        self.name = name
        self.rows: List[Dict[str, Any]] = []
        self.unique_keys = unique_keys or []


class _FakeQuery:
    def __init__(self, table: _FakeTable) -> None:
        self.table = table
        self.filters: List[tuple] = []
        self.order_spec: Optional[tuple] = None
        self.limit_n: Optional[int] = None
        self.range_ab: Optional[tuple] = None
        self.op: Optional[str] = None
        self.payload: Any = None

    # -- verb methods --------------------------------------------------
    def select(self, *_args, **_kwargs) -> "_FakeQuery":
        self.op = self.op or "select"
        return self

    def insert(self, payload: Any) -> "_FakeQuery":
        self.op = "insert"
        self.payload = payload
        return self

    def update(self, payload: Any) -> "_FakeQuery":
        self.op = "update"
        self.payload = payload
        return self

    # -- filter methods --------------------------------------------------
    def eq(self, col: str, val: Any) -> "_FakeQuery":
        self.filters.append(("eq", col, val))
        return self

    def ilike(self, col: str, val: Any) -> "_FakeQuery":
        self.filters.append(("ilike", col, val))
        return self

    def in_(self, col: str, vals: Any) -> "_FakeQuery":
        self.filters.append(("in", col, list(vals)))
        return self

    def order(self, col: str, *, desc: bool = False, nullsfirst: Optional[bool] = None, foreign_table=None) -> "_FakeQuery":
        self.order_spec = (col, desc, nullsfirst)
        return self

    def limit(self, n: int) -> "_FakeQuery":
        self.limit_n = n
        return self

    def range(self, a: int, b: int) -> "_FakeQuery":
        self.range_ab = (a, b)
        return self

    # -- execution --------------------------------------------------
    def _matches(self, row: Dict[str, Any]) -> bool:
        for op, col, val in self.filters:
            rv = row.get(col)
            if op == "eq":
                if rv != val:
                    return False
            elif op == "ilike":
                if str(rv or "").lower() != str(val or "").lower():
                    return False
            elif op == "in":
                if rv not in val:
                    return False
        return True

    def execute(self) -> _Result:
        if self.op == "insert":
            return self._do_insert()
        if self.op == "update":
            return self._do_update()
        return self._do_select()

    def _do_select(self) -> _Result:
        rows = [r for r in self.table.rows if self._matches(r)]
        if self.order_spec:
            col, desc, nullsfirst = self.order_spec

            def sort_key(r: Dict[str, Any]):
                v = r.get(col)
                if v is None:
                    return (0 if nullsfirst else 1, "")
                return (1 if nullsfirst else 0, v)

            rows.sort(key=sort_key, reverse=desc)
        if self.range_ab is not None:
            a, b = self.range_ab
            rows = rows[a : b + 1]
        elif self.limit_n is not None:
            rows = rows[: self.limit_n]
        # Return copies so callers mutating the result dict don't corrupt
        # the fake table's internal state behind the engine's back.
        return _Result([dict(r) for r in rows])

    def _do_insert(self) -> _Result:
        items = self.payload if isinstance(self.payload, list) else [self.payload]
        inserted = []
        for item in items:
            row = dict(item)
            row.setdefault("id", str(uuid.uuid4()))
            for key_fn in self.table.unique_keys:
                new_key = key_fn(row)
                for existing in self.table.rows:
                    if key_fn(existing) == new_key:
                        raise Exception(
                            f'duplicate key value violates unique constraint "{self.table.name}_uidx" (23505)'
                        )
            self.table.rows.append(row)
            inserted.append(dict(row))
        return _Result(inserted)

    def _do_update(self) -> _Result:
        matched = [r for r in self.table.rows if self._matches(r)]
        for r in matched:
            r.update(self.payload)
        return _Result([dict(r) for r in matched])


class _FakeSupabase:
    def __init__(self) -> None:
        self.tables: Dict[str, _FakeTable] = {
            "coaching_lead_drip_state": _FakeTable(
                "coaching_lead_drip_state",
                unique_keys=[lambda r: (str(r.get("email") or "").lower(), r.get("funnel_key"))],
            ),
            "coaching_lead_drip_log": _FakeTable(
                "coaching_lead_drip_log",
                unique_keys=[lambda r: (r.get("state_id"), r.get("day"))],
            ),
            "email_opt_outs": _FakeTable("email_opt_outs"),
            "coaching_entitlements": _FakeTable("coaching_entitlements"),
            "coaching_presale_leads": _FakeTable("coaching_presale_leads"),
            "coaching_2on1_presale_leads": _FakeTable("coaching_2on1_presale_leads"),
            "coaching_coaches": _FakeTable("coaching_coaches"),
        }

    def table(self, name: str) -> _FakeQuery:
        if name not in self.tables:
            self.tables[name] = _FakeTable(name)
        return _FakeQuery(self.tables[name])


# ---------------------------------------------------------------------------
# Test helpers
# ---------------------------------------------------------------------------
def _iso(dt: Optional[datetime]) -> Optional[str]:
    return dt.isoformat() if dt else None


def _insert_state(
    supa: _FakeSupabase,
    *,
    email: str,
    coach_id: Optional[str] = None,
    status: str = "active",
    day_cursor: int = 0,
    last_sent_at: Optional[datetime] = None,
    name: Optional[str] = None,
    token: Optional[str] = None,
) -> Dict[str, Any]:
    row = {
        "email": email,
        "coach_id": coach_id,
        "funnel_key": drip._funnel_key(coach_id),
        "name": name,
        "source": "test",
        "source_table": "test",
        "status": status,
        "day_cursor": day_cursor,
        "enrolled_at": _iso(datetime.now(timezone.utc)),
        "last_sent_at": _iso(last_sent_at),
        "stopped_at": None,
        "stop_reason": None,
        "unsubscribe_token": token or str(uuid.uuid4()),
        "created_at": _iso(datetime.now(timezone.utc)),
        "updated_at": _iso(datetime.now(timezone.utc)),
    }
    result = supa.table("coaching_lead_drip_state").insert(row).execute()
    return result.data[0]


def _get_state(supa: _FakeSupabase, state_id: str) -> Dict[str, Any]:
    for row in supa.tables["coaching_lead_drip_state"].rows:
        if row["id"] == state_id:
            return row
    raise AssertionError(f"state {state_id} not found")


class _RenderedEmail:
    def __init__(self, day: int) -> None:
        self.subject = f"Day {day} subject"
        self.html = f"<p>day {day}</p>"
        self.text = f"day {day}"
        self.preheader = f"preheader {day}"


def _fake_render_for_state(_supa, state: Dict[str, Any], day: int):
    return _RenderedEmail(day), f"https://fitfo.app/unsubscribe?t={state['unsubscribe_token']}"


class _SendRecorder:
    """Stand-in for email_send.send_email. `fail_days` raises for those days."""

    def __init__(self, fail_days: Optional[set] = None) -> None:
        self.calls: List[Dict[str, Any]] = []
        self.fail_days = fail_days or set()
        self._n = 0

    def __call__(self, *, to, subject, html, text=None, headers=None, **_kw):
        self._n += 1
        self.calls.append({"to": to, "subject": subject, "headers": headers})
        if subject in self.fail_days:
            raise RuntimeError("simulated send failure")
        return {"id": f"msg-{self._n}"}


# ---------------------------------------------------------------------------
# Day-due arithmetic
# ---------------------------------------------------------------------------
class DueArithmeticTests(unittest.TestCase):
    """Each lead's daily email is anchored to the hour they signed up.

    Day 1 fires at enrollment; day N+1 targets ``enrolled_at + N days``, opened
    a little early by the tolerance window so a periodic tick never has to land
    on the exact minute, and floored by ``_DUE_MIN_GAP_HOURS`` so a backlog can
    never fire two days back to back.
    """

    @staticmethod
    def _state(*, enrolled_hours_ago: float, last_sent_hours_ago: float, day_cursor: int):
        now = datetime.now(timezone.utc)
        return {
            "enrolled_at": _iso(now - timedelta(hours=enrolled_hours_ago)),
            "last_sent_at": _iso(now - timedelta(hours=last_sent_hours_ago)),
            "day_cursor": day_cursor,
        }

    def test_day_one_is_due_immediately(self) -> None:
        # No send yet: enrollment IS their signup moment.
        self.assertTrue(drip._is_due({"last_sent_at": None}))

    def test_due_at_the_signup_hour_the_next_day(self) -> None:
        # Enrolled 24h ago, day 1 sent then: day 2's anchor is now.
        state = self._state(enrolled_hours_ago=24, last_sent_hours_ago=24, day_cursor=1)
        self.assertTrue(drip._is_due(state))

    def test_not_due_at_a_different_hour_of_day(self) -> None:
        # Enrolled 19h ago at 14:00; it is now 09:00 and day 2's anchor is
        # still 5h out. The old "20h since last send" rule would have fired.
        state = self._state(enrolled_hours_ago=19, last_sent_hours_ago=19, day_cursor=1)
        self.assertFalse(drip._is_due(state))

    def test_tolerance_window_opens_the_anchor_early(self) -> None:
        # 30 minutes before the exact anchor, inside the 90 minute default.
        state = self._state(enrolled_hours_ago=23.5, last_sent_hours_ago=23.5, day_cursor=1)
        self.assertTrue(drip._is_due(state))

    def test_a_late_tick_still_delivers(self) -> None:
        # The scheduler was down for a day. The anchor is long past, so the day
        # goes out on the next tick rather than being skipped.
        state = self._state(enrolled_hours_ago=72, last_sent_hours_ago=48, day_cursor=1)
        self.assertTrue(drip._is_due(state))

    def test_backlog_does_not_fire_two_days_back_to_back(self) -> None:
        # Several days are anchor-due after an outage, but one just went out,
        # so the min-gap floor holds the next one back.
        state = self._state(enrolled_hours_ago=96, last_sent_hours_ago=1, day_cursor=2)
        self.assertFalse(drip._is_due(state))

    def test_two_ticks_an_hour_apart_do_not_both_fire(self) -> None:
        state = self._state(enrolled_hours_ago=25, last_sent_hours_ago=1, day_cursor=1)
        self.assertFalse(drip._is_due(state))

    def test_not_due_just_after_a_send(self) -> None:
        state = {"last_sent_at": _iso(datetime.now(timezone.utc) - timedelta(minutes=5))}
        self.assertFalse(drip._is_due(state))

    def test_missing_anchor_falls_back_to_the_floor(self) -> None:
        # Legacy rows without enrolled_at must still progress, not stall.
        stale = {"last_sent_at": _iso(datetime.now(timezone.utc) - timedelta(hours=30))}
        self.assertTrue(drip._is_due(stale))


# ---------------------------------------------------------------------------
# Claim-then-send idempotency
# ---------------------------------------------------------------------------
class ClaimIdempotencyTests(unittest.TestCase):
    def setUp(self) -> None:
        self.supa = _FakeSupabase()
        self.state = {
            "id": str(uuid.uuid4()),
            "email": "lead@example.com",
            "funnel_key": "jn2on1",
            "coach_id": None,
            "name": "Lead",
            "unsubscribe_token": str(uuid.uuid4()),
        }
        self.render_patch = patch.object(drip, "_render_for_state", _fake_render_for_state)
        self.render_patch.start()
        self.recorder = _SendRecorder()
        self.send_patch = patch.object(drip.email_send, "send_email", self.recorder)
        self.send_patch.start()

    def tearDown(self) -> None:
        self.render_patch.stop()
        self.send_patch.stop()

    def test_second_claim_for_the_same_day_sends_nothing(self) -> None:
        first = drip._send_one_day(self.supa, self.state, 1)
        second = drip._send_one_day(self.supa, self.state, 1)

        self.assertEqual(first, "sent")
        self.assertEqual(second, "skipped")
        self.assertEqual(len(self.recorder.calls), 1)

        log_rows = self.supa.tables["coaching_lead_drip_log"].rows
        self.assertEqual(len(log_rows), 1)
        self.assertEqual(log_rows[0]["status"], "sent")

    def test_a_previously_failed_day_is_reclaimed_and_retried(self) -> None:
        self.recorder.fail_days.add("Day 1 subject")
        first = drip._send_one_day(self.supa, self.state, 1)
        self.assertEqual(first, "failed")

        log_rows = self.supa.tables["coaching_lead_drip_log"].rows
        self.assertEqual(len(log_rows), 1)  # same row re-claimed, not a new one
        self.assertEqual(log_rows[0]["status"], "failed")
        self.assertTrue(log_rows[0]["error"].startswith("attempt 1:"))

        self.recorder.fail_days.clear()
        second = drip._send_one_day(self.supa, self.state, 1)
        self.assertEqual(second, "sent")
        self.assertEqual(len(self.supa.tables["coaching_lead_drip_log"].rows), 1)

    def test_state_marked_failed_after_max_attempts(self) -> None:
        self.recorder.fail_days.add("Day 1 subject")
        for _ in range(drip._MAX_DAY_FAILURES - 1):
            outcome = drip._send_one_day(self.supa, self.state, 1)
            self.assertEqual(outcome, "failed")
        last = drip._send_one_day(self.supa, self.state, 1)
        self.assertEqual(last, "state_failed")


# ---------------------------------------------------------------------------
# run_drip_tick: suppression, completion
# ---------------------------------------------------------------------------
class TickTests(unittest.TestCase):
    def setUp(self) -> None:
        self.supa = _FakeSupabase()
        self.render_patch = patch.object(drip, "_render_for_state", _fake_render_for_state)
        self.render_patch.start()
        self.recorder = _SendRecorder()
        self.send_patch = patch.object(drip.email_send, "send_email", self.recorder)
        self.send_patch.start()
        self.supa_patch = patch.object(drip, "get_coaching_supabase", lambda: self.supa)
        self.supa_patch.start()

    def tearDown(self) -> None:
        self.render_patch.stop()
        self.send_patch.stop()
        self.supa_patch.stop()

    def test_day_one_sends_and_advances_cursor(self) -> None:
        state = _insert_state(self.supa, email="new@example.com")
        summary = drip.run_drip_tick(limit=10)

        self.assertEqual(summary["sent"], 1)
        updated = _get_state(self.supa, state["id"])
        self.assertEqual(updated["day_cursor"], 1)
        self.assertIsNotNone(updated["last_sent_at"])
        self.assertEqual(updated["status"], "active")

    def test_opted_out_address_is_suppressed_mid_sequence(self) -> None:
        state = _insert_state(self.supa, email="quit@example.com", day_cursor=5)
        self.supa.table("email_opt_outs").insert({"email": "quit@example.com"}).execute()

        summary = drip.run_drip_tick(limit=10)

        self.assertEqual(summary["unsubscribed"], 1)
        self.assertEqual(len(self.recorder.calls), 0)
        updated = _get_state(self.supa, state["id"])
        self.assertEqual(updated["status"], "unsubscribed")
        self.assertEqual(updated["day_cursor"], 5)  # untouched

    def test_purchased_address_is_suppressed_mid_sequence(self) -> None:
        state = _insert_state(self.supa, email="bought@example.com", day_cursor=3)
        self.supa.table("coaching_entitlements").insert(
            {"email": "bought@example.com", "access_active": True, "status": "active"}
        ).execute()

        summary = drip.run_drip_tick(limit=10)

        self.assertEqual(summary["converted"], 1)
        self.assertEqual(len(self.recorder.calls), 0)
        updated = _get_state(self.supa, state["id"])
        self.assertEqual(updated["status"], "converted")
        self.assertEqual(updated["stop_reason"], "purchased")

    def test_completes_at_day_31(self) -> None:
        state = _insert_state(
            self.supa,
            email="done@example.com",
            day_cursor=drip.DRIP_TOTAL_DAYS,
            last_sent_at=datetime.now(timezone.utc) - timedelta(hours=48),
        )
        summary = drip.run_drip_tick(limit=10)

        self.assertEqual(summary["completed"], 1)
        self.assertEqual(len(self.recorder.calls), 0)
        updated = _get_state(self.supa, state["id"])
        self.assertEqual(updated["status"], "complete")

    def test_not_due_row_is_left_alone(self) -> None:
        _insert_state(
            self.supa,
            email="waiting@example.com",
            day_cursor=2,
            last_sent_at=datetime.now(timezone.utc) - timedelta(hours=2),
        )
        summary = drip.run_drip_tick(limit=10)

        self.assertEqual(summary["skipped_not_due"], 1)
        self.assertEqual(len(self.recorder.calls), 0)

    def test_dry_run_writes_nothing(self) -> None:
        state = _insert_state(self.supa, email="preview@example.com")
        summary = drip.run_drip_tick(limit=10, dry_run=True)

        self.assertEqual(summary["would_send"], 1)
        self.assertEqual(len(self.recorder.calls), 0)
        updated = _get_state(self.supa, state["id"])
        self.assertEqual(updated["day_cursor"], 0)
        self.assertIsNone(updated["last_sent_at"])


# ---------------------------------------------------------------------------
# unsubscribe_by_token / stop_for_email
# ---------------------------------------------------------------------------
class UnsubscribeTests(unittest.TestCase):
    def setUp(self) -> None:
        self.supa = _FakeSupabase()
        self.supa_patch = patch.object(drip, "get_coaching_supabase", lambda: self.supa)
        self.supa_patch.start()
        self.optout_patch = patch.object(drip, "_record_email_opt_out", lambda email, reason: None)
        self.optout_patch.start()

    def tearDown(self) -> None:
        self.supa_patch.stop()
        self.optout_patch.stop()

    def test_unknown_token_returns_none(self) -> None:
        self.assertIsNone(drip.unsubscribe_by_token(str(uuid.uuid4())))

    def test_marks_unsubscribed_and_reports_already_on_second_call(self) -> None:
        token = str(uuid.uuid4())
        state = _insert_state(self.supa, email="stopme@example.com", token=token)

        first = drip.unsubscribe_by_token(token)
        self.assertEqual(first, {"email": "stopme@example.com", "already": False})
        updated = _get_state(self.supa, state["id"])
        self.assertEqual(updated["status"], "unsubscribed")
        self.assertEqual(updated["stop_reason"], "unsubscribe_link")

        second = drip.unsubscribe_by_token(token)
        self.assertEqual(second, {"email": "stopme@example.com", "already": True})

    def test_stops_every_funnel_for_the_address(self) -> None:
        token = str(uuid.uuid4())
        state_a = _insert_state(self.supa, email="multi@example.com", coach_id="coach-1", token=token)
        state_b = _insert_state(self.supa, email="multi@example.com", coach_id="coach-2")

        drip.unsubscribe_by_token(token)

        self.assertEqual(_get_state(self.supa, state_a["id"])["status"], "unsubscribed")
        self.assertEqual(_get_state(self.supa, state_b["id"])["status"], "unsubscribed")


# ---------------------------------------------------------------------------
# Enrollment
# ---------------------------------------------------------------------------
class EnrollmentTests(unittest.TestCase):
    def setUp(self) -> None:
        self.supa = _FakeSupabase()
        self.supa_patch = patch.object(drip, "get_coaching_supabase", lambda: self.supa)
        self.supa_patch.start()

    def tearDown(self) -> None:
        self.supa_patch.stop()

    def test_enrolls_from_both_lead_tables(self) -> None:
        self.supa.table("coaching_presale_leads").insert(
            {"email": "CoachLead@Example.com", "coach_id": "coach-1", "name": "Coach Lead", "source": "handle"}
        ).execute()
        self.supa.table("coaching_2on1_presale_leads").insert(
            {"email": "duolead@example.com", "name": "Duo Lead", "source": "landing"}
        ).execute()

        summary = drip.enroll_pending_leads(limit=500)

        self.assertEqual(summary["enrolled"], 2)
        rows = self.supa.tables["coaching_lead_drip_state"].rows
        emails_and_funnels = {(r["email"], r["funnel_key"]) for r in rows}
        self.assertIn(("coachlead@example.com", "coach:coach-1"), emails_and_funnels)
        self.assertIn(("duolead@example.com", "jn2on1"), emails_and_funnels)

    def test_skips_already_enrolled_opted_out_and_purchased(self) -> None:
        self.supa.table("coaching_presale_leads").insert(
            [
                {"email": "dupe@example.com", "coach_id": "coach-1", "name": "Dupe"},
                {"email": "quit@example.com", "coach_id": "coach-1", "name": "Quit"},
                {"email": "bought@example.com", "coach_id": "coach-1", "name": "Bought"},
                {"email": "not-an-email", "coach_id": "coach-1", "name": "Bad"},
            ]
        ).execute()
        _insert_state(self.supa, email="dupe@example.com", coach_id="coach-1")
        self.supa.table("email_opt_outs").insert({"email": "quit@example.com"}).execute()
        self.supa.table("coaching_entitlements").insert(
            {"email": "bought@example.com", "access_active": True, "status": "active"}
        ).execute()

        summary = drip.enroll_pending_leads(limit=500)

        self.assertEqual(summary["enrolled"], 0)
        self.assertEqual(summary["skipped_existing"], 1)
        self.assertEqual(summary["skipped_suppressed"], 1)
        self.assertEqual(summary["skipped_purchased"], 1)
        self.assertEqual(summary["skipped_invalid"], 1)

    def test_skips_anyone_who_was_ever_a_customer(self) -> None:
        """Past customers are not cold leads.

        Someone who subscribed and cancelled, someone sitting on a coach's
        roster, and someone who redeemed a JN launch code have all already had
        a relationship with us. Pitching them a first-month discount as if we
        had never met is worse than not emailing at all, so enrollment excludes
        every one of them even though none has *active* access right now.
        """
        self.supa.table("coaching_presale_leads").insert(
            [
                {"email": "cancelled@example.com", "coach_id": "coach-1", "name": "Cancelled"},
                {"email": "reserved@example.com", "coach_id": "coach-1", "name": "Reserved"},
                {"email": "onroster@example.com", "coach_id": "coach-1", "name": "Roster"},
                {"email": "fresh@example.com", "coach_id": "coach-1", "name": "Fresh"},
            ]
        ).execute()
        self.supa.table("coaching_2on1_presale_leads").insert(
            [
                {"email": "paidjn@example.com", "name": "Paid JN", "launch_paid_at": "2026-01-01T00:00:00Z"},
                {"email": "redeemed@example.com", "name": "Redeemed", "code_redeemed_at": "2026-01-01T00:00:00Z"},
                {"email": "freshjn@example.com", "name": "Fresh JN"},
            ]
        ).execute()
        self.supa.table("coaching_entitlements").insert(
            [
                {"email": "cancelled@example.com", "access_active": False, "status": "cancelled"},
                {"email": "reserved@example.com", "access_active": False, "status": "reserved"},
            ]
        ).execute()
        self.supa.table("coaching_clients").insert({"email": "onroster@example.com"}).execute()

        summary = drip.enroll_pending_leads(limit=500)

        enrolled = {r["email"] for r in self.supa.tables["coaching_lead_drip_state"].rows}
        self.assertEqual(enrolled, {"fresh@example.com", "freshjn@example.com"})
        self.assertEqual(summary["enrolled"], 2)
        self.assertEqual(summary["skipped_purchased"], 5)

    def test_defers_funnels_the_campaigns_engine_already_owns(self) -> None:
        """Never enroll into a funnel an active engine campaign is running.

        Both systems read these same lead tables. If both enroll, one person
        gets two different 31-day sequences from the same brand at the same
        time, and nothing surfaces that until somebody complains. The engine
        wins wherever it is switched on.
        """
        self.supa.table("coaching_presale_leads").insert(
            {"email": "coachlead@example.com", "coach_id": "coach-1", "name": "Coach Lead"}
        ).execute()
        self.supa.table("coaching_2on1_presale_leads").insert(
            {"email": "duolead@example.com", "name": "Duo Lead"}
        ).execute()

        # The engine actively owns the coach funnel; its JN campaign is only a
        # draft, so that funnel is still the drip's to send.
        with patch.object(
            drip,
            "funnels_owned_by_the_engine",
            lambda: {drip._funnel_key("coach-1")},
        ):
            summary = drip.enroll_pending_leads(limit=500)

        enrolled = {r["email"] for r in self.supa.tables["coaching_lead_drip_state"].rows}
        self.assertEqual(enrolled, {"duolead@example.com"})
        self.assertEqual(summary["skipped_engine_owns_funnel"], 1)
        self.assertEqual(summary["enrolled"], 1)

    def test_draft_engine_campaigns_do_not_claim_a_funnel(self) -> None:
        """A draft or paused campaign is not sending, so it must not stop the drip.

        Treating it as an owner would silently halt the only thing that was
        mailing and replace it with nothing.
        """
        from app.services import marketing_campaigns

        campaigns = [
            {"funnel_key": "coach:coach-1", "status": "draft"},
            {"funnel_key": "jn2on1", "status": "paused"},
            {"funnel_key": "coach:coach-2", "status": "active"},
            {"funnel_key": None, "status": "active"},  # platform campaign, no funnel
        ]
        with patch.object(marketing_campaigns, "list_campaigns", lambda: campaigns):
            owned = drip.funnels_owned_by_the_engine()
        self.assertEqual(owned, {"coach:coach-2"})

    def test_limit_caps_new_enrollments(self) -> None:
        self.supa.table("coaching_2on1_presale_leads").insert(
            [{"email": f"lead{i}@example.com", "name": f"Lead {i}"} for i in range(5)]
        ).execute()

        summary = drip.enroll_pending_leads(limit=2)

        self.assertEqual(summary["enrolled"], 2)
        self.assertEqual(len(self.supa.tables["coaching_lead_drip_state"].rows), 2)


if __name__ == "__main__":
    unittest.main()
