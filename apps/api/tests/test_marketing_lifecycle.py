"""End-to-end lifecycle tests for the marketing engine, against an in-memory
fake Supabase (see ``tests/marketing_fakes.py``).

``tests/test_marketing_engine.py`` covers the pure functions — rendering,
segment math, due-time arithmetic. Nothing there ever touches a database, so
none of it proves that ``enroll_contacts``, ``run_campaign_tick``, ``deliver``,
chaining, or the claim-before-send lock actually behave correctly once real
rows, real races, and real suppression lists are in the loop. That is what
this file is for: the engine is about to run unattended against real people's
inboxes and phones, and there is no staging environment to catch a double-send
or a suppressed contact getting mailed anyway before it happens to somebody.

Every test freezes the clock (``marketing_db.utc_now`` / ``utc_now_iso``)
rather than calling ``datetime.now()``, and stubs both senders
(``email_send.send_email``, ``telnyx_sms.send_sms``) plus the coaching-side
customer gates (``coaching_lead_drip.ever_customer_emails`` /
``active_customer_emails``). No test in this file makes a network call.
"""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

import pytest

from app.services import coaching_lead_drip, email_send, telnyx_sms
from app.services import marketing_db as mdb
from app.services import marketing_engine as engine

from tests.marketing_fakes import FakeSupabase, patch_supabase

# 2026-08-03 14:00 America/New_York == 18:00 UTC (EDT, UTC-4). Inside every
# campaign's default quiet-hours window (8-21) and default weekday set.
NOW = datetime(2026, 8, 3, 18, 0, tzinfo=timezone.utc)

# Matches the pure-logic suite's EVENT_AT (test_marketing_engine.py) so the two
# files reason about the same webinar shape: 2026-08-12 14:00 ET.
EVENT_AT = datetime(2026, 8, 12, 18, 0, tzinfo=timezone.utc)


# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------

@pytest.fixture
def fake(monkeypatch) -> FakeSupabase:
    db = FakeSupabase()
    patch_supabase(monkeypatch, db)
    return db


class _Clock:
    """A mutable "now" tests can move forward between ticks."""

    def __init__(self, moment: datetime):
        self.now = moment


@pytest.fixture
def clock(monkeypatch) -> _Clock:
    holder = _Clock(NOW)
    # engine/campaigns/contacts/pricing all call `mdb.utc_now()` as a live
    # attribute lookup on the marketing_db module (they import the module,
    # not the function), so patching it here is enough for every caller.
    monkeypatch.setattr(mdb, "utc_now", lambda: holder.now)
    monkeypatch.setattr(mdb, "utc_now_iso", lambda: holder.now.isoformat())
    return holder


class _Senders:
    def __init__(self):
        self.email: List[Dict[str, Any]] = []
        self.sms: List[Dict[str, Any]] = []


@pytest.fixture
def senders(monkeypatch) -> _Senders:
    rec = _Senders()

    def _send_email(**kwargs: Any) -> Dict[str, str]:
        rec.email.append(kwargs)
        return {"id": f"email-{len(rec.email)}"}

    def _send_sms(*, to: str, body: str) -> Dict[str, str]:
        rec.sms.append({"to": to, "body": body})
        return {"id": f"sms-{len(rec.sms)}"}

    monkeypatch.setattr(email_send, "send_email", _send_email)
    monkeypatch.setattr(telnyx_sms, "send_sms", _send_sms)
    return rec


@pytest.fixture
def no_customers(monkeypatch) -> None:
    """Nobody is or has ever been a paying customer, unless a test overrides it."""
    monkeypatch.setattr(coaching_lead_drip, "ever_customer_emails", lambda: set())
    monkeypatch.setattr(coaching_lead_drip, "active_customer_emails", lambda: set())


# ---------------------------------------------------------------------------
# Row factories — deliberately bypass marketing_campaigns.create_campaign /
# create_step (which validate and reach for readiness/provider config); the
# functions under test are the engine's, not the CRUD layer's, so tests build
# already-active rows directly, the way a long-running campaign actually looks.
# ---------------------------------------------------------------------------

def base_campaign(fake: FakeSupabase, **overrides: Any) -> Dict[str, Any]:
    campaign: Dict[str, Any] = {
        "id": str(uuid.uuid4()),
        "key": overrides.pop("key", f"camp-{uuid.uuid4().hex[:8]}"),
        "name": "Test Campaign",
        "status": "active",
        "channel": "email",
        "timezone": "America/New_York",
        "send_hour_local": 14,
        "send_minute_local": 0,
        "quiet_start_hour": 8,
        "quiet_end_hour": 21,
        "send_weekdays": [1, 2, 3, 4, 5, 6, 7],
        "default_delay_days": 1,
        "send_anchor": "local_time",
        "schedule_mode": "sequence",
        "auto_enroll": False,
        "exclude_customers": False,
        "stop_on_conversion": True,
        # High enough that `time.sleep(1/throttle)` in run_campaign_tick never
        # meaningfully slows the suite down.
        "throttle_per_sec": 1000.0,
        "daily_budget_usd": 0,
        "max_messages_per_contact": 0,
        "from_name": "FitFo",
        "from_email": "FitFo <noreply@fitfo.app>",
        "reply_to": "support@fitfo.app",
        "settings": {},
        "on_complete_campaign_id": None,
        "chain_on_statuses": ["completed"],
    }
    campaign.update(overrides)
    fake.seed("marketing_campaigns", [campaign])
    return campaign


def add_step(fake: FakeSupabase, campaign: Dict[str, Any], *, index: int, **overrides: Any) -> Dict[str, Any]:
    step: Dict[str, Any] = {
        "id": str(uuid.uuid4()),
        "campaign_id": campaign["id"],
        "step_index": index,
        "channel": "email",
        "status": "enabled",
        "delay_days": 1,
        "subject": f"Step {index}",
        "blocks": [{"type": "text", "text": "Hi {{first_name}}"}],
        "sms_body": None,
        "promo_mode": "none",
    }
    step.update(overrides)
    fake.seed("marketing_campaign_steps", [step])
    return step


def add_contact(fake: FakeSupabase, *, email: Optional[str] = None, phone: Optional[str] = None, **overrides: Any) -> Dict[str, Any]:
    contact: Dict[str, Any] = {
        "id": str(uuid.uuid4()),
        "email": email,
        "phone": phone,
        "first_name": "Alex",
        "full_name": "Alex Rivera",
        "attributes": {},
    }
    contact.update(overrides)
    fake.seed("marketing_contacts", [contact])
    return contact


def enrollment_for(fake: FakeSupabase, campaign_id: str, contact_id: str) -> Dict[str, Any]:
    return next(
        r
        for r in fake.rows("marketing_enrollments")
        if r["campaign_id"] == campaign_id and r["contact_id"] == contact_id
    )


# ---------------------------------------------------------------------------
# 1. Sequence: enroll -> tick -> cursor advances, next_due_at moves forward
# ---------------------------------------------------------------------------

def test_sequence_tick_sends_step_one_and_advances_the_cursor(fake, clock, senders, no_customers):
    """Prevents: a fresh signup never getting their day-1 email, or the
    scheduler re-sending day 1 forever because the cursor never moved."""
    campaign = base_campaign(fake)
    add_step(fake, campaign, index=1, delay_days=0, subject="Day 1")
    add_step(fake, campaign, index=2, delay_days=1, subject="Day 2")
    contacts = [add_contact(fake, email=f"lead{i}@example.com") for i in range(3)]

    outcome = engine.enroll_contacts(campaign, [c["id"] for c in contacts])
    assert outcome == {"enrolled": 3, "skipped": 0}
    for c in contacts:
        enrollment = enrollment_for(fake, campaign["id"], c["id"])
        assert enrollment["step_cursor"] == 0
        assert enrollment["next_due_at"] is not None

    summary = engine.run_campaign_tick(campaign)
    assert summary["sent"] == 3
    assert len(senders.email) == 3
    assert {call["subject"] for call in senders.email} == {"Day 1"}

    for c in contacts:
        enrollment = enrollment_for(fake, campaign["id"], c["id"])
        assert enrollment["step_cursor"] == 1
        assert enrollment["status"] == "active"
        due = mdb.parse_utc(enrollment["next_due_at"])
        assert due is not None and due > clock.now


# ---------------------------------------------------------------------------
# 2. Idempotency: the claim-before-send lock rejects a repeat attempt
# ---------------------------------------------------------------------------

def test_tick_idempotency_never_sends_the_same_enrollment_step_twice(fake, clock, senders, no_customers):
    """Prevents: a second worker (or a re-run before a cursor update is
    visible) racing the same due enrollment and mailing somebody twice."""
    campaign = base_campaign(fake)
    add_step(fake, campaign, index=1, delay_days=0)
    contact = add_contact(fake, email="race@example.com")
    engine.enroll_contacts(campaign, [contact["id"]])

    engine.run_campaign_tick(campaign)
    assert len(senders.email) == 1

    # Simulate a second worker re-presenting the same enrollment for the same
    # step — e.g. a stale read of next_due_at/step_cursor from before the
    # first tick's advance committed.
    enrollment = enrollment_for(fake, campaign["id"], contact["id"])
    fake.table("marketing_enrollments").update(
        {"status": "active", "step_cursor": 0, "next_due_at": clock.now.isoformat()}
    ).eq("id", enrollment["id"]).execute()

    engine.run_campaign_tick(campaign)

    # The unique (enrollment_id, step_id) index is what must stop this, not
    # some higher-level "already active" check.
    assert len(senders.email) == 1
    sends = [r for r in fake.rows("marketing_sends") if r["enrollment_id"] == enrollment["id"]]
    assert len(sends) == 1


# ---------------------------------------------------------------------------
# 3. Suppression after enrollment, before send
# ---------------------------------------------------------------------------

def test_suppression_between_enrollment_and_tick_blocks_the_send(fake, clock, senders, no_customers):
    """Prevents: mailing somebody who unsubscribed after signing up but
    before their first scheduled message went out — suppression must be
    checked at send time, not cached from enrollment."""
    campaign = base_campaign(fake)
    add_step(fake, campaign, index=1, delay_days=0)
    contact = add_contact(fake, email="optout@example.com")
    engine.enroll_contacts(campaign, [contact["id"]])

    fake.seed("email_opt_outs", [{"email": "optout@example.com"}])

    summary = engine.run_campaign_tick(campaign)
    assert summary["sent"] == 0
    assert summary["skipped_suppressed"] == 1
    assert len(senders.email) == 0

    enrollment = enrollment_for(fake, campaign["id"], contact["id"])
    assert enrollment["status"] == "unsubscribed"


# ---------------------------------------------------------------------------
# 4. Conversion mid-sequence
# ---------------------------------------------------------------------------

def test_conversion_mid_sequence_stops_the_enrollment_as_converted(fake, clock, senders, monkeypatch):
    """Prevents: pitching a first-month discount to somebody who bought
    between enrollment and this tick — the single worst thing this system
    can do."""
    monkeypatch.setattr(coaching_lead_drip, "ever_customer_emails", lambda: set())
    campaign = base_campaign(fake, stop_on_conversion=True)
    add_step(fake, campaign, index=1, delay_days=0)
    contact = add_contact(fake, email="buyer@example.com")
    engine.enroll_contacts(campaign, [contact["id"]])

    monkeypatch.setattr(coaching_lead_drip, "active_customer_emails", lambda: {"buyer@example.com"})

    summary = engine.run_campaign_tick(campaign)
    assert summary["sent"] == 0
    assert summary["skipped_converted"] == 1
    assert len(senders.email) == 0

    enrollment = enrollment_for(fake, campaign["id"], contact["id"])
    assert enrollment["status"] == "converted"
    updated_contact = next(r for r in fake.rows("marketing_contacts") if r["id"] == contact["id"])
    assert updated_contact["converted_at"] is not None


# ---------------------------------------------------------------------------
# 5. Quiet hours
# ---------------------------------------------------------------------------

def test_quiet_hours_send_nothing_and_leave_the_enrollment_due(fake, clock, senders, no_customers):
    """Prevents: a paused-overnight backlog firing at 3am because a message
    was already "due" — the window is re-checked at send time."""
    campaign = base_campaign(fake)
    add_step(fake, campaign, index=1, delay_days=0)
    contact = add_contact(fake, email="night@example.com")
    engine.enroll_contacts(campaign, [contact["id"]])

    # 3am America/New_York (EDT, UTC-4) on the following day.
    clock.now = datetime(2026, 8, 4, 7, 0, tzinfo=timezone.utc)
    summary = engine.run_campaign_tick(campaign)
    assert summary["sent"] == 0
    assert summary["skipped_window"] == 1
    assert len(senders.email) == 0

    enrollment = enrollment_for(fake, campaign["id"], contact["id"])
    assert enrollment["status"] == "active"
    assert enrollment["next_due_at"] is not None


# ---------------------------------------------------------------------------
# 6. Provider failure -> retries -> stop after _MAX_STEP_ATTEMPTS
# ---------------------------------------------------------------------------

def test_provider_failure_marks_failed_and_stops_after_max_attempts(fake, clock, senders, no_customers, monkeypatch):
    """Prevents: a permanently-bad address (or a provider outage) retrying
    forever instead of giving up, and a retry silently double-claiming a new
    send row each attempt instead of reusing the one row."""
    campaign = base_campaign(fake)
    add_step(fake, campaign, index=1, delay_days=0)
    contact = add_contact(fake, email="bounce@example.com")
    engine.enroll_contacts(campaign, [contact["id"]])

    def _boom(**_kwargs: Any) -> Dict[str, Any]:
        raise RuntimeError("simulated provider outage")

    monkeypatch.setattr(email_send, "send_email", _boom)

    for attempt in range(1, engine._MAX_STEP_ATTEMPTS + 1):
        engine.run_campaign_tick(campaign)
        enrollment = enrollment_for(fake, campaign["id"], contact["id"])
        send = fake.rows("marketing_sends")[0]
        assert send["status"] == "failed"
        if attempt < engine._MAX_STEP_ATTEMPTS:
            assert enrollment["status"] == "active", f"stopped too early on attempt {attempt}"
        else:
            assert enrollment["status"] == "failed"

    # Retries reuse the one claimed-then-failed row; a bug here would leave a
    # duplicate marketing_sends row per attempt.
    assert len(fake.rows("marketing_sends")) == 1


# ---------------------------------------------------------------------------
# 7. Completing the last step
# ---------------------------------------------------------------------------

def test_completing_the_last_step_marks_the_enrollment_completed(fake, clock, senders, no_customers):
    """Prevents: a finished sequence sitting "active" forever with nothing
    left to send, which would also block campaign chaining downstream."""
    campaign = base_campaign(fake)
    add_step(fake, campaign, index=1, delay_days=0)
    contact = add_contact(fake, email="grad@example.com")
    engine.enroll_contacts(campaign, [contact["id"]])

    engine.run_campaign_tick(campaign)

    enrollment = enrollment_for(fake, campaign["id"], contact["id"])
    assert enrollment["status"] == "completed"
    assert enrollment["completed_at"] is not None
    assert enrollment["next_due_at"] is None


# ---------------------------------------------------------------------------
# 8. Chaining: completed -> next campaign, exactly once
# ---------------------------------------------------------------------------

def test_chaining_enrolls_a_completed_contact_into_the_next_campaign_once(fake, clock, senders, no_customers):
    """Prevents: the warmest lead a drip produces (the person who finished
    it without buying) falling on the floor instead of landing in the
    evergreen rotation, and a re-run of chaining enrolling them twice."""
    campaign_b = base_campaign(fake, key="evergreen-target", schedule_mode="evergreen")
    add_step(fake, campaign_b, index=1, channel="email", weight=1, cooldown_days=45, audience_filter="not_converted")

    campaign_a = base_campaign(
        fake, key="drip-source", on_complete_campaign_id=campaign_b["id"], chain_on_statuses=["completed"]
    )
    add_step(fake, campaign_a, index=1, delay_days=0)

    contact = add_contact(fake, email="warm-lead@example.com")
    engine.enroll_contacts(campaign_a, [contact["id"]])
    engine.run_campaign_tick(campaign_a)  # completes the single-step sequence

    enrollment_a = enrollment_for(fake, campaign_a["id"], contact["id"])
    assert enrollment_a["status"] == "completed"

    outcome = engine.run_chaining(campaign_a)
    assert outcome["chained"] == 1

    b_enrollments = [r for r in fake.rows("marketing_enrollments") if r["campaign_id"] == campaign_b["id"]]
    assert len(b_enrollments) == 1
    assert b_enrollments[0]["contact_id"] == contact["id"]

    enrollment_a = enrollment_for(fake, campaign_a["id"], contact["id"])
    assert enrollment_a["chained_at"] is not None

    # A second pass must not chain the already-chained contact again.
    outcome2 = engine.run_chaining(campaign_a)
    assert outcome2["chained"] == 0
    b_enrollments2 = [r for r in fake.rows("marketing_enrollments") if r["campaign_id"] == campaign_b["id"]]
    assert len(b_enrollments2) == 1


# ---------------------------------------------------------------------------
# 9. Chaining ignores converted/unsubscribed
# ---------------------------------------------------------------------------

def test_chaining_does_not_pick_up_converted_or_unsubscribed_enrollments(fake, clock, senders, no_customers):
    """Prevents: a customer who already bought (or someone who opted out)
    being dropped into a nurture/evergreen rotation they never asked for."""
    campaign_b = base_campaign(fake, key="evergreen-target-2", schedule_mode="evergreen")
    add_step(fake, campaign_b, index=1)

    campaign_a = base_campaign(
        fake, key="source-2", on_complete_campaign_id=campaign_b["id"], chain_on_statuses=["completed"]
    )
    add_step(fake, campaign_a, index=1)

    converted_contact = add_contact(fake, email="converted@example.com")
    unsub_contact = add_contact(fake, email="unsub@example.com")

    # Seeded directly in their terminal states — only the chaining predicate
    # (which statuses qualify) is under test here, not how they got there.
    fake.seed(
        "marketing_enrollments",
        [
            {
                "campaign_id": campaign_a["id"],
                "contact_id": converted_contact["id"],
                "status": "converted",
                "step_cursor": 1,
                "next_due_at": None,
            },
            {
                "campaign_id": campaign_a["id"],
                "contact_id": unsub_contact["id"],
                "status": "unsubscribed",
                "step_cursor": 0,
                "next_due_at": None,
            },
        ],
    )

    outcome = engine.run_chaining(campaign_a)
    assert outcome["chained"] == 0
    assert not [r for r in fake.rows("marketing_enrollments") if r["campaign_id"] == campaign_b["id"]]


# ---------------------------------------------------------------------------
# 10. Evergreen daily budget
# ---------------------------------------------------------------------------

def test_evergreen_budget_stops_the_tick_before_everyone_is_sent_to(fake, clock, senders, no_customers):
    """Prevents: an evergreen campaign (which never finishes on its own)
    blowing through its daily spend ceiling because the tick kept sending
    once the projected cost crossed the budget."""
    # EMAIL_COST_USD is 0.0004/message; 0.0009 covers exactly two sends and
    # not a third (0.0008 <= 0.0009 < 0.0012).
    campaign = base_campaign(fake, schedule_mode="evergreen", daily_budget_usd=0.0009)
    add_step(fake, campaign, index=1, channel="email", weight=1, cooldown_days=45, audience_filter="not_converted")
    contacts = [add_contact(fake, email=f"pool{i}@example.com") for i in range(5)]
    engine.enroll_contacts(campaign, [c["id"] for c in contacts])

    summary = engine.run_campaign_tick(campaign)
    assert summary["sent"] == 2
    assert summary.get("budget_exhausted") is True
    assert len(senders.email) == 2


# ---------------------------------------------------------------------------
# 11. Evergreen rotation respects cooldown across ticks
# ---------------------------------------------------------------------------

def test_evergreen_rotation_never_repeats_a_step_within_its_cooldown(fake, clock, senders, no_customers):
    """Prevents: the same angle being re-sent to somebody before its
    cooldown expires just because a later tick came around — the pool must
    keep circulating, not loop on one message."""
    campaign = base_campaign(fake, schedule_mode="evergreen", email_gap_hours=0)
    step_a = add_step(
        fake, campaign, index=1, channel="email", weight=1, cooldown_days=45, audience_filter="not_converted", angle="a"
    )
    step_b = add_step(
        fake, campaign, index=2, channel="email", weight=1, cooldown_days=45, audience_filter="not_converted", angle="b"
    )
    contact = add_contact(fake, email="loop@example.com")
    engine.enroll_contacts(campaign, [contact["id"]])

    for _ in range(3):
        engine.run_campaign_tick(campaign)
        clock.now = clock.now + timedelta(minutes=5)

    sends = fake.rows("marketing_sends")
    step_ids_sent = [s["step_id"] for s in sends]
    # Tick 1 sends the never-seen step (a wins the tie on step_index), tick 2
    # sends the other never-seen one (b), tick 3 finds both on cooldown.
    assert step_ids_sent == [step_a["id"], step_b["id"]]
    assert len(senders.email) == 2


# ---------------------------------------------------------------------------
# 12. Event mode: a late registrant's confirmation, never the expired backlog
# ---------------------------------------------------------------------------

def _event_campaign(fake: FakeSupabase, **overrides: Any) -> Dict[str, Any]:
    campaign = base_campaign(fake, schedule_mode="event", event_at=EVENT_AT.isoformat(), **overrides)
    add_step(fake, campaign, index=1, offset_minutes=None, subject="You're confirmed")
    add_step(fake, campaign, index=2, offset_minutes=-1440, subject="24 hours to go")
    add_step(fake, campaign, index=3, offset_minutes=-60, subject="1 hour to go")
    add_step(fake, campaign, index=4, offset_minutes=0, subject="We're live")
    return campaign


# Regression guard for a real bug: `enroll_contacts` used to seed an event-mode
# enrollment's next_due_at from the earliest still-pending event step, computed
# against an empty enrollment dict. The registration confirmation has a NULL
# offset ("on registration") and so has no due time without an enrollment to
# anchor it — it was silently dropped, next_due_at landed on a later reminder,
# and the join link went out days late. Now seeded to `now`.
def test_event_mode_late_registrant_gets_confirmation_not_the_expired_backlog(fake, senders, no_customers, monkeypatch):
    """Should prevent: a registrant who signs up shortly before a webinar
    missing their instant confirmation/join-link because the engine thinks
    the 24h/1h reminders (already in the past) are what's "next"."""
    now = EVENT_AT - timedelta(minutes=20)
    monkeypatch.setattr(mdb, "utc_now", lambda: now)
    monkeypatch.setattr(mdb, "utc_now_iso", lambda: now.isoformat())

    campaign = _event_campaign(fake)
    contact = add_contact(fake, email="late-signup@example.com")
    engine.enroll_contacts(campaign, [contact["id"]])

    summary = engine.run_campaign_tick(campaign)
    assert summary["sent"] == 1, "the registration confirmation must go out on the very next tick"
    assert len(senders.email) == 1
    assert senders.email[0]["subject"] == "You're confirmed"

    subjects_sent = [c["subject"] for c in senders.email]
    assert "24 hours to go" not in subjects_sent
    assert "1 hour to go" not in subjects_sent


def test_event_mode_expired_reminders_never_fire_even_once_the_bug_catches_up(fake, senders, no_customers, monkeypatch):
    """A softer, currently-passing companion to the xfail above: whatever the
    seeding bug does to *when* the confirmation goes out, it must never
    produce the 24h/1h reminders once their moment has passed."""
    now = EVENT_AT - timedelta(minutes=20)
    monkeypatch.setattr(mdb, "utc_now", lambda: now)
    monkeypatch.setattr(mdb, "utc_now_iso", lambda: now.isoformat())

    campaign = _event_campaign(fake)
    contact = add_contact(fake, email="late-signup-2@example.com")
    engine.enroll_contacts(campaign, [contact["id"]])

    engine.run_campaign_tick(campaign)

    # Jump to just after the event and tick again — however delayed the
    # confirmation was, the already-expired reminders must still never send.
    later = EVENT_AT + timedelta(minutes=5)
    monkeypatch.setattr(mdb, "utc_now", lambda: later)
    monkeypatch.setattr(mdb, "utc_now_iso", lambda: later.isoformat())
    engine.run_campaign_tick(campaign)

    subjects_sent = [c["subject"] for c in senders.email]
    assert "24 hours to go" not in subjects_sent
    assert "1 hour to go" not in subjects_sent


# ---------------------------------------------------------------------------
# 13. Event no-show branch
# ---------------------------------------------------------------------------

def test_event_no_show_branch_only_fires_for_absentees_after_the_event(fake, senders, no_customers, monkeypatch):
    """Prevents: telling someone who actually attended that they missed it,
    and firing the replay/recovery pitch before the webinar has even ended."""
    campaign = base_campaign(fake, schedule_mode="event", event_at=EVENT_AT.isoformat())
    step_live = add_step(fake, campaign, index=1, offset_minutes=0, subject="We're live")
    step_recover = add_step(
        fake, campaign, index=2, offset_minutes=15, audience_filter="no_show", subject="You missed it"
    )

    attendee = add_contact(fake, email="attendee@example.com")
    noshow = add_contact(fake, email="noshow@example.com")

    for contact, attended in ((attendee, True), (noshow, False)):
        fake.seed(
            "marketing_enrollments",
            [
                {
                    "campaign_id": campaign["id"],
                    "contact_id": contact["id"],
                    "status": "active",
                    "step_cursor": step_live["step_index"],
                    "registered_at": (EVENT_AT - timedelta(hours=2)).isoformat(),
                    "next_due_at": (EVENT_AT - timedelta(minutes=5)).isoformat(),
                    "attended_at": mdb.utc_now_iso() if attended else None,
                },
            ],
        )
        enrollment_id = enrollment_for(fake, campaign["id"], contact["id"])["id"]
        fake.seed(
            "marketing_sends",
            [
                {
                    "campaign_id": campaign["id"],
                    "step_id": step_live["id"],
                    "enrollment_id": enrollment_id,
                    "contact_id": contact["id"],
                    "channel": "email",
                    "recipient": contact["email"],
                    "status": "sent",
                }
            ],
        )

    # Before the event even ends, nobody has "failed to attend" yet.
    before = EVENT_AT - timedelta(minutes=5)
    monkeypatch.setattr(mdb, "utc_now", lambda: before)
    monkeypatch.setattr(mdb, "utc_now_iso", lambda: before.isoformat())
    summary_before = engine.run_campaign_tick(campaign)
    assert summary_before["sent"] == 0
    assert len(senders.email) == 0

    # After the event, only the enrollment with no attended_at gets it.
    after = EVENT_AT + timedelta(minutes=20)
    monkeypatch.setattr(mdb, "utc_now", lambda: after)
    monkeypatch.setattr(mdb, "utc_now_iso", lambda: after.isoformat())
    summary_after = engine.run_campaign_tick(campaign)
    assert summary_after["sent"] == 1
    assert len(senders.email) == 1
    assert senders.email[0]["to"] == "noshow@example.com"


# ---------------------------------------------------------------------------
# 14. send_test: allowlist-gated, never touches the real slot
# ---------------------------------------------------------------------------

def test_send_test_is_allowlist_gated_and_never_touches_the_real_slot(fake, clock, senders, no_customers):
    """Prevents: `send_test` becoming an unmetered way to message any address
    on earth (it bypasses suppression on purpose), and a QA test send
    silently consuming the real send's idempotency slot or cursor position."""
    campaign = base_campaign(fake)
    step = add_step(fake, campaign, index=1, subject="Real send", delay_days=0)
    contact = add_contact(fake, email="jane@example.com")
    engine.enroll_contacts(campaign, [contact["id"]])
    enrollment_before = enrollment_for(fake, campaign["id"], contact["id"])

    with pytest.raises(ValueError, match="test-recipient allowlist"):
        engine.send_test(campaign_id=campaign["id"], step_id=step["id"], to_email="stranger@example.com")
    assert len(senders.email) == 0

    fake.seed("marketing_test_recipients", [{"label": "QA", "email": "qa@example.com"}])
    result = engine.send_test(campaign_id=campaign["id"], step_id=step["id"], to_email="qa@example.com")
    assert result["sent"] is True
    assert len(senders.email) == 1

    enrollment_after = enrollment_for(fake, campaign["id"], contact["id"])
    assert enrollment_after["step_cursor"] == enrollment_before["step_cursor"]
    assert enrollment_after["next_due_at"] == enrollment_before["next_due_at"]

    # The real tick still has its own, unclaimed slot to send into.
    summary = engine.run_campaign_tick(campaign)
    assert summary["sent"] == 1
    assert len(senders.email) == 2

    test_sends = [r for r in fake.rows("marketing_sends") if r.get("is_test")]
    real_sends = [r for r in fake.rows("marketing_sends") if not r.get("is_test")]
    assert len(test_sends) == 1
    assert len(real_sends) == 1


# ---------------------------------------------------------------------------
# 15. unsubscribe_by_token stops every campaign, not just one
# ---------------------------------------------------------------------------

def test_unsubscribe_by_token_stops_every_active_enrollment_for_the_contact(fake, clock, senders, no_customers):
    """Prevents: someone who says "stop" on one coach's campaign continuing
    to hear from every other campaign they happen to be enrolled in."""
    campaign_a = base_campaign(fake, key="multi-a")
    add_step(fake, campaign_a, index=1)
    campaign_b = base_campaign(fake, key="multi-b")
    add_step(fake, campaign_b, index=1)

    contact = add_contact(fake, email="multi@example.com")
    engine.enroll_contacts(campaign_a, [contact["id"]])
    engine.enroll_contacts(campaign_b, [contact["id"]])

    enrollment_a = enrollment_for(fake, campaign_a["id"], contact["id"])
    token = enrollment_a["unsubscribe_token"]

    result = engine.unsubscribe_by_token(str(token))
    assert result["ok"] is True

    statuses = {r["campaign_id"]: r["status"] for r in fake.rows("marketing_enrollments")}
    assert statuses[campaign_a["id"]] == "unsubscribed"
    assert statuses[campaign_b["id"]] == "unsubscribed"

    updated_contact = next(r for r in fake.rows("marketing_contacts") if r["id"] == contact["id"])
    assert updated_contact["email_status"] == "unsubscribed"
