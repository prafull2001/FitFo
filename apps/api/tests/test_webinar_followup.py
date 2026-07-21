"""Unit tests for the webinar follow-up DM feature (service layer).

Uses the in-memory FakeSupabase; the DM send + push + profile lookups are
monkeypatched so tests stay focused on campaign/eligibility/response logic.
"""

import pytest

from app.services import (
    coaching_chat_notifications,
    coaching_chat_store,
    coaching_client_chat,
    coaching_db,
    supabase_db,
    webinar_followup,
)
from tests.coaching_fakes import FakeSupabase

COACH = "coach1"
OTHER_COACH = "coach2"
OFFER = "offer1"
SESSION = "sess1"


def _seed():
    return FakeSupabase(
        {
            "coaching_coaches": [{"id": COACH, "handle": "coachx"}],
            "coaching_offers": [
                {
                    "id": OFFER, "coach_id": COACH, "active": True,
                    "amount_cents": 5000, "offer_type": "subscription",
                    "slug": "pro", "name": "Pro", "sort_order": 0,
                },
                {
                    "id": "other_offer", "coach_id": OTHER_COACH, "active": True,
                    "amount_cents": 5000, "offer_type": "subscription",
                    "slug": "x", "name": "X", "sort_order": 0,
                },
            ],
            "coaching_live_sessions": [
                {"id": SESSION, "coach_id": COACH, "title": "Big Webinar",
                 "status": "ended", "offer_id": None, "ended_at": "2026-07-17T00:00:00Z"},
            ],
            "coaching_live_attendees": [
                {"session_id": SESSION, "user_id": "u1", "role": "audience"},
                {"session_id": SESSION, "user_id": "u2", "role": "audience"},
                {"session_id": SESSION, "user_id": "u2", "role": "audience"},  # dup
                {"session_id": SESSION, "guest_id": "g1", "role": "audience"},  # guest
                {"session_id": SESSION, "user_id": "u_host", "role": "host"},
                {"session_id": SESSION, "user_id": "u_mod", "role": "moderator"},
                {"session_id": SESSION, "user_id": "u_active", "role": "audience"},
            ],
            "coaching_clients": [
                {"id": "c_active", "coach_id": COACH, "profile_id": "u_active",
                 "status": "active", "email": "a@a.com"},
            ],
            "webinar_followup_configs": [
                {"live_session_id": SESSION, "enabled": True,
                 "coaching_offer_id": OFFER, "message_copy": "Hi there"},
            ],
        }
    )


@pytest.fixture
def db(monkeypatch):
    fake = _seed()
    monkeypatch.setattr(coaching_db, "get_coaching_supabase", lambda: fake)
    monkeypatch.setattr(coaching_chat_store, "coach_display_name", lambda cid: "Coach Nuno")
    monkeypatch.setattr(
        coaching_client_chat, "get_or_create_direct_room",
        lambda coach_id, client_id, **kw: {"id": f"room-{client_id}"},
    )
    monkeypatch.setattr(
        supabase_db, "get_profile_by_id",
        lambda pid: {"email": f"{pid}@x.com", "full_name": pid.upper(), "avatar_url": None},
    )
    monkeypatch.setattr(
        coaching_chat_notifications, "notify_new_chat_message", lambda **kw: None
    )
    sent = []

    def _fake_insert(**kw):
        sent.append(kw)
        return {"id": f"msg-{len(sent)}", **kw}

    monkeypatch.setattr(coaching_chat_store, "insert_message", _fake_insert)
    monkeypatch.setattr(webinar_followup, "eligible_no_show_profile_ids", lambda session: [])
    monkeypatch.setenv("WEBINAR_FOLLOWUP_DM_ENABLED", "1")
    fake._sent = sent
    return fake


# ── eligibility ──────────────────────────────────────────────────────────────

def test_eligibility_excludes_guests_staff_dupes_and_active_clients(db):
    session = webinar_followup.get_session(SESSION)
    eligible = webinar_followup.eligible_attendee_profile_ids(session)
    assert eligible == ["u1", "u2"]  # deduped; guest/host/mod/active excluded


# ── campaign creation ────────────────────────────────────────────────────────

def test_process_session_completion_creates_one_campaign_and_sends(db):
    result = webinar_followup.process_session_completion(SESSION)
    assert result["status"] == "completed"
    assert result["sent_count"] == 2
    assert result["eligible_count"] == 2
    campaigns = db.tables["webinar_followup_campaigns"]
    assert len(campaigns) == 1


def test_duplicate_completion_does_not_duplicate_campaign_or_dms(db):
    webinar_followup.process_session_completion(SESSION)
    initial_msgs = len(db._sent)
    webinar_followup.process_session_completion(SESSION)  # replay
    assert len(db.tables["webinar_followup_campaigns"]) == 1
    assert len(db.tables["webinar_followup_recipients"]) == 2
    # No new initial DMs on the replay (send-once).
    assert len(db._sent) == initial_msgs


def test_disabled_config_creates_no_campaign(db):
    db.tables["webinar_followup_configs"][0]["enabled"] = False
    assert webinar_followup.process_session_completion(SESSION) is None
    assert db.tables.get("webinar_followup_campaigns", []) == []


def test_missing_config_auto_enables_with_default_post_call_copy(db):
    """After a live ends with no config row, Outreach still runs with default copy."""
    db.tables["webinar_followup_configs"] = []
    result = webinar_followup.process_session_completion(SESSION)
    assert result is not None
    assert result["sent_count"] == 2
    configs = db.tables["webinar_followup_configs"]
    assert len(configs) == 1
    assert configs[0]["enabled"] is True
    expected = webinar_followup.default_join_message(
        coach_name="Coach Nuno", handle="coachx"
    )
    assert configs[0]["message_copy"] == expected
    campaign = db.tables["webinar_followup_campaigns"][0]
    assert campaign["message_copy"] == expected
    summaries = webinar_followup.campaign_summaries(COACH)
    assert summaries[0]["message_copy"] == expected
    # Sent body personalizes {name} from profile full_name (fake → "U1").
    assert db._sent[0]["content"].startswith("hey U1,")
    assert "only 1 dollar" in db._sent[0]["content"]
    assert "fitfo.app/coachx?discount=WEEK1" in db._sent[0]["content"]
    assert "join Coach's community" in db._sent[0]["content"]


def test_render_message_copy_fills_name():
    assert webinar_followup.render_message_copy(
        "Yo {name} thanks", full_name="Jesse James"
    ) == "Yo Jesse thanks"
    assert webinar_followup.render_message_copy(
        "Yo {name} thanks", full_name=None
    ) == "Yo bro thanks"


def test_render_message_copy_fills_discount_tokens():
    out = webinar_followup.render_message_copy(
        "hey {name} {discount_url} code {code}",
        full_name="Abe Pope",
        discount_url="https://fitfo.app/jesse?discount=WEEK1",
        discount_code="WEEK1",
    )
    assert out == "hey Abe https://fitfo.app/jesse?discount=WEEK1 code WEEK1"


def test_no_show_recipients_get_no_show_copy(db, monkeypatch):
    """RSVP no-shows are tracked separately and get the same $1 join CTA."""
    monkeypatch.setattr(
        webinar_followup, "eligible_no_show_profile_ids", lambda session: ["u_noshow"]
    )
    monkeypatch.setattr(
        supabase_db,
        "get_profile_by_id",
        lambda pid: {
            "id": pid,
            "email": f"{pid}@x.com",
            "full_name": "Alex NoShow" if pid == "u_noshow" else pid.upper(),
            "avatar_url": None,
        },
    )
    result = webinar_followup.process_session_completion(SESSION)
    assert result["sent_count"] == 3  # u1, u2 attended + u_noshow
    campaign = db.tables["webinar_followup_campaigns"][0]
    expected_no_show = webinar_followup.default_join_message(
        coach_name="Coach Nuno", handle="coachx"
    )
    assert campaign["no_show_message_copy"] == expected_no_show
    assert campaign["no_show_count"] == 1
    assert campaign["attended_count"] == 2
    recipients = {r["client_user_id"]: r for r in db.tables["webinar_followup_recipients"]}
    assert recipients["u_noshow"]["audience"] == "no_show"
    assert recipients["u1"]["audience"] == "attended"
    no_show_msgs = [m for m in db._sent if m["content"].startswith("hey Alex,")]
    assert len(no_show_msgs) == 1
    assert "only 1 dollar" in no_show_msgs[0]["content"]
    assert "fitfo.app/coachx?discount=WEEK1" in no_show_msgs[0]["content"]


def test_feature_flag_env_no_longer_gates_campaign(db, monkeypatch):
    """Follow-ups are always on; only per-session config can disable sends."""
    monkeypatch.setenv("WEBINAR_FOLLOWUP_DM_ENABLED", "0")
    result = webinar_followup.process_session_completion(SESSION)
    assert result is not None
    assert len(db.tables["webinar_followup_campaigns"]) == 1


# ── config validation ────────────────────────────────────────────────────────

def test_cannot_enable_without_offer(db):
    with pytest.raises(webinar_followup.WebinarFollowupError) as exc:
        webinar_followup.upsert_config(COACH, SESSION, enabled=True,
                                       coaching_offer_id=None, message_copy="x")
    assert str(exc.value) == "offer_required"


def test_cannot_use_another_coachs_offer(db):
    with pytest.raises(webinar_followup.WebinarFollowupError) as exc:
        webinar_followup.upsert_config(COACH, SESSION, enabled=True,
                                       coaching_offer_id="other_offer", message_copy="x")
    assert str(exc.value) == "invalid_offer"


# ── messaging ────────────────────────────────────────────────────────────────

def test_one_failure_does_not_halt_campaign_and_retry_only_failed(db, monkeypatch):
    # Make u2's thread creation fail once.
    calls = {"n": 0}
    orig = coaching_client_chat.get_or_create_direct_room

    def flaky(coach_id, client_id, **kw):
        calls["n"] += 1
        # Fail for whichever client is second — simulate a transient error.
        if calls["n"] == 2:
            raise RuntimeError("boom")
        return {"id": f"room-{client_id}"}

    monkeypatch.setattr(coaching_client_chat, "get_or_create_direct_room", flaky)
    result = webinar_followup.process_session_completion(SESSION)
    assert result["status"] == "partially_failed"
    assert result["sent_count"] == 1
    assert result["failed_count"] == 1

    # Retry: only the failed recipient is reprocessed; restore healthy send.
    monkeypatch.setattr(coaching_client_chat, "get_or_create_direct_room", orig)
    campaign = db.tables["webinar_followup_campaigns"][0]
    before = len(db._sent)
    retry = webinar_followup.retry_failed_deliveries(COACH, str(campaign["id"]))
    assert retry["failed_count"] == 0
    assert retry["sent_count"] == 2
    assert len(db._sent) == before + 1  # only the one failed recipient re-sent


# ── responses ────────────────────────────────────────────────────────────────

def _first_recipient(db):
    webinar_followup.process_session_completion(SESSION)
    return db.tables["webinar_followup_recipients"][0]


def test_interested_response_records_and_posts_cta(db):
    r = _first_recipient(db)
    before = len(db._sent)
    out = webinar_followup.submit_response(r["client_user_id"], r["id"], "interested")
    assert out["already_responded"] is False
    assert out["recipient"]["response"] == "interested"
    # client response bubble + coach follow-up appended (2 new messages).
    assert len(db._sent) == before + 2
    campaign = db.tables["webinar_followup_campaigns"][0]
    assert campaign["interested_count"] == 1


def test_not_interested_response_records_and_acks(db):
    r = _first_recipient(db)
    before = len(db._sent)
    out = webinar_followup.submit_response(r["client_user_id"], r["id"], "not_interested")
    assert out["recipient"]["response"] == "not_interested"
    assert len(db._sent) == before + 2
    assert db.tables["webinar_followup_campaigns"][0]["not_interested_count"] == 1


def test_response_is_idempotent_first_wins(db):
    r = _first_recipient(db)
    webinar_followup.submit_response(r["client_user_id"], r["id"], "interested")
    # Second, different response must NOT overwrite.
    out = webinar_followup.submit_response(r["client_user_id"], r["id"], "not_interested")
    assert out["already_responded"] is True
    assert out["recipient"]["response"] == "interested"


def test_cannot_respond_for_another_client(db):
    r = _first_recipient(db)
    with pytest.raises(webinar_followup.WebinarFollowupError) as exc:
        webinar_followup.submit_response("someone_else", r["id"], "interested")
    assert str(exc.value) == "forbidden"


def test_free_text_dm_marks_recipient_replied(db):
    r = _first_recipient(db)
    client_id = r["coaching_client_id"]
    assert client_id
    updated = webinar_followup.mark_client_dm_reply(client_id)
    assert updated == 1
    row = db.tables["webinar_followup_recipients"][0]
    assert row["response"] == "replied"
    assert row["responded_at"]
    campaign = db.tables["webinar_followup_campaigns"][0]
    assert campaign["replied_count"] == 1
    summary = webinar_followup.campaign_summaries(COACH)[0]
    assert summary["awaiting_response_count"] == 1  # other recipient still awaiting
    assert summary["replied_count"] == 1


def test_structured_response_can_upgrade_replied(db):
    r = _first_recipient(db)
    webinar_followup.mark_client_dm_reply(r["coaching_client_id"])
    out = webinar_followup.submit_response(r["client_user_id"], r["id"], "interested")
    assert out["already_responded"] is False
    assert out["recipient"]["response"] == "interested"
    campaign = db.tables["webinar_followup_campaigns"][0]
    assert campaign["interested_count"] == 1
    assert campaign.get("replied_count", 0) == 0


# ── offer click + attribution ────────────────────────────────────────────────

def test_offer_click_recorded_and_open_is_not_conversion(db):
    r = _first_recipient(db)
    out = webinar_followup.record_offer_click(r["client_user_id"], r["id"])
    assert out["offer"]["id"] == OFFER
    assert out["attribution"]["campaign_id"] == r["campaign_id"]
    row = db.tables["webinar_followup_recipients"][0]
    assert row["offer_clicked_at"] is not None
    assert row.get("converted_at") is None  # opening the offer != conversion


def test_mark_converted_updates_recipient_and_metrics_idempotently(db):
    r = _first_recipient(db)
    campaign_id = r["campaign_id"]
    assert webinar_followup.mark_converted(
        campaign_id=campaign_id, client_user_id=r["client_user_id"],
        coaching_membership_id="sub_123",
    )
    row = db.tables["webinar_followup_recipients"][0]
    assert row["converted_at"] is not None
    assert row["coaching_membership_id"] == "sub_123"
    assert db.tables["webinar_followup_campaigns"][0]["conversion_count"] == 1
    # Idempotent replay.
    assert webinar_followup.mark_converted(
        campaign_id=campaign_id, client_user_id=r["client_user_id"],
        coaching_membership_id="sub_123",
    )
    assert db.tables["webinar_followup_campaigns"][0]["conversion_count"] == 1


# ── dashboard ────────────────────────────────────────────────────────────────

def test_dashboard_summaries_and_filters(db):
    webinar_followup.process_session_completion(SESSION)
    recipients = db.tables["webinar_followup_recipients"]
    # One interested, one left awaiting.
    webinar_followup.submit_response(recipients[0]["client_user_id"], recipients[0]["id"], "interested")

    summaries = webinar_followup.campaign_summaries(COACH)
    assert len(summaries) == 1
    summary = summaries[0]
    assert summary["sent_count"] == 2
    assert summary["interested_count"] == 1
    assert summary["awaiting_response_count"] == 1

    cid = summary["id"]
    interested = webinar_followup.campaign_recipients(COACH, cid, filter_key="interested")
    assert len(interested["recipients"]) == 1
    awaiting = webinar_followup.campaign_recipients(COACH, cid, filter_key="awaiting_response")
    assert len(awaiting["recipients"]) == 1


def test_coach_cannot_view_another_coachs_campaign(db):
    webinar_followup.process_session_completion(SESSION)
    cid = str(db.tables["webinar_followup_campaigns"][0]["id"])
    with pytest.raises(webinar_followup.WebinarFollowupError) as exc:
        webinar_followup.campaign_recipients(OTHER_COACH, cid, filter_key="all")
    assert str(exc.value) == "forbidden"


# ── attribution derived server-side (unforgeable) ────────────────────────────

def test_attribute_conversion_requires_click_and_offer_match(db):
    r = _first_recipient(db)
    # No click yet → no attribution.
    assert not webinar_followup.attribute_conversion_for_purchase(
        coach_id=COACH, offer_id=OFFER, profile_id=r["client_user_id"], membership_id="ent1"
    )
    assert db.tables["webinar_followup_campaigns"][0]["conversion_count"] == 0

    # Click the CTA, then a purchase for the same coach+offer attributes.
    webinar_followup.record_offer_click(r["client_user_id"], r["id"])
    assert webinar_followup.attribute_conversion_for_purchase(
        coach_id=COACH, offer_id=OFFER, profile_id=r["client_user_id"], membership_id="ent1"
    )
    assert db.tables["webinar_followup_campaigns"][0]["conversion_count"] == 1


def test_attribution_ignores_wrong_coach(db):
    r = _first_recipient(db)
    webinar_followup.record_offer_click(r["client_user_id"], r["id"])
    # A purchase attributed to a different coach must not convert this recipient.
    assert not webinar_followup.attribute_conversion_for_purchase(
        coach_id=OTHER_COACH, offer_id=OFFER, profile_id=r["client_user_id"], membership_id="ent1"
    )
    assert db.tables["webinar_followup_recipients"][0].get("converted_at") is None


# ── manual add by username ───────────────────────────────────────────────────

def test_add_recipient_by_username_sends_dm(db, monkeypatch):
    webinar_followup.process_session_completion(SESSION)
    cid = str(db.tables["webinar_followup_campaigns"][0]["id"])
    before = len(db._sent)

    monkeypatch.setattr(
        supabase_db,
        "get_profile_by_username",
        lambda u: {
            "id": "u_manual",
            "username": u,
            "full_name": "Manual User",
            "email": "manual@x.com",
            "avatar_url": None,
        },
    )
    monkeypatch.setattr(
        supabase_db,
        "get_profile_by_id",
        lambda pid: {
            "id": pid,
            "email": f"{pid}@x.com",
            "full_name": "Manual User" if pid == "u_manual" else pid.upper(),
            "username": "manualuser" if pid == "u_manual" else pid,
            "avatar_url": None,
        },
    )

    result = webinar_followup.add_recipient_by_username(
        COACH, cid, "@ManualUser", audience="attended"
    )
    assert result["already_sent"] is False
    assert result["recipient"]["client_user_id"] == "u_manual"
    assert result["recipient"]["delivery_status"] == "sent"
    assert len(db._sent) == before + 1
    assert db._sent[-1]["content"]


def test_add_recipient_by_username_idempotent(db, monkeypatch):
    webinar_followup.process_session_completion(SESSION)
    cid = str(db.tables["webinar_followup_campaigns"][0]["id"])
    monkeypatch.setattr(
        supabase_db,
        "get_profile_by_username",
        lambda u: {
            "id": "u1",
            "username": u,
            "full_name": "U1",
            "email": "u1@x.com",
            "avatar_url": None,
        },
    )
    first = webinar_followup.add_recipient_by_username(COACH, cid, "u1")
    msgs = len(db._sent)
    second = webinar_followup.add_recipient_by_username(COACH, cid, "u1")
    assert first["already_sent"] is True or first["recipient"]["delivery_status"] == "sent"
    assert second["already_sent"] is True
    assert len(db._sent) == msgs


def test_add_recipient_by_username_not_found(db, monkeypatch):
    webinar_followup.process_session_completion(SESSION)
    cid = str(db.tables["webinar_followup_campaigns"][0]["id"])
    monkeypatch.setattr(supabase_db, "get_profile_by_username", lambda u: None)
    with pytest.raises(webinar_followup.WebinarFollowupError) as exc:
        webinar_followup.add_recipient_by_username(COACH, cid, "ghost")
    assert str(exc.value) == "user_not_found"


def test_blast_followup_message_sends_to_filter(db):
    webinar_followup.process_session_completion(SESSION)
    cid = str(db.tables["webinar_followup_campaigns"][0]["id"])
    before = len(db._sent)
    result = webinar_followup.blast_followup_message(
        COACH,
        cid,
        filter_key="attended",
        message_template="hey {name} — https://fitfo.app/jesse?discount=WEEK1",
    )
    assert result["sent"] == 2
    assert result["failed"] == 0
    assert len(db._sent) == before + 2
    assert "WEEK1" in db._sent[-1]["content"]
    assert db._sent[-1]["metadata"]["kind"] == "coach_blast"
