"""Pure-logic tests for the marketing engine.

Covers the parts that decide what gets sent and what it costs, all of which run
without a database: block rendering, the HTML sanitizer, SMS segment maths, and
the scheduler's due-time computation (including quiet hours, allowed weekdays,
and a daylight-saving boundary).

These are the failure modes that are expensive rather than merely annoying — a
message that silently becomes two segments doubles the bill for the life of a
campaign, and a due time computed in the wrong zone texts somebody at 3am.
"""

from __future__ import annotations

import re
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import pytest

from app.services import marketing_blocks as blocks
from app.services import marketing_engine as engine
from app.services import marketing_pricing as pricing
from app.services import marketing_templates as templates

TZ = ZoneInfo("America/New_York")

CAMPAIGN = {
    "timezone": "America/New_York",
    "send_hour_local": 14,
    "send_minute_local": 0,
    "quiet_start_hour": 8,
    "quiet_end_hour": 21,
    "send_weekdays": [1, 2, 3, 4, 5, 6, 7],
    "default_delay_days": 1,
    "send_anchor": "local_time",
}

CONTEXT = {
    "first_name": "Sam",
    "coach_name": "Jesse",
    "brand_name": "Jesse Wilson Coaching",
    "discount": "25%",
    "promo_code": "FFABC12345",
    "cta_url": "https://fitfo.app/jesse?discount=FFABC12345",
    "unsubscribe_url": "https://api.fitfo.app/m/u/token",
    "attributes": {},
}

# The longest link this system actually produces: the Jacob & Nuno storefront
# path plus a 10-character promo code. SMS copy has to fit inside one segment
# with this substituted in, not with the short "{{cta_url}}" placeholder.
LONGEST_CTA = "https://fitfo.app/coaching/jacob-and-nuno?discount=FFABC12345"


# ---------------------------------------------------------------------------
# Block rendering
# ---------------------------------------------------------------------------

def test_render_resolves_every_merge_tag() -> None:
    document = templates.build_email_blocks(templates.EMAIL_ARC[1], include_offer=True)
    html = blocks.render_html(document, context=CONTEXT)
    assert "{{" not in html
    assert "FFABC12345" in html
    assert "25%" in html


def test_missing_merge_value_uses_its_documented_fallback() -> None:
    html = blocks.render_html(
        [{"type": "text", "text": "Hey {{first_name}}, welcome."}], context={"attributes": {}}
    )
    assert "Hey there, welcome." in html


def test_sanitizer_drops_scripts_and_unsafe_hrefs() -> None:
    html = blocks.render_html(
        [
            {
                "type": "text",
                "html": '<script>alert(1)</script><b>bold</b>'
                '<a href="javascript:alert(1)">bad</a>'
                '<a href="https://fitfo.app">good</a>',
            }
        ],
        context={"attributes": {}},
    )
    assert "<script" not in html
    assert "javascript:" not in html
    assert "<b>bold</b>" in html
    assert 'href="https://fitfo.app"' in html


def test_columns_render_both_sides() -> None:
    html = blocks.render_html(
        [
            {
                "type": "columns",
                "columns": [[{"type": "text", "text": "left"}], [{"type": "text", "text": "right"}]],
            }
        ],
        context={"attributes": {}},
    )
    assert "left" in html and "right" in html


def test_unknown_block_type_is_skipped_not_fatal() -> None:
    html = blocks.render_html(
        [{"type": "not_a_real_block"}, {"type": "text", "text": "still here"}],
        context={"attributes": {}},
    )
    assert "still here" in html


def test_link_extraction_and_rewrite_round_trip() -> None:
    html = blocks.render_html(
        [{"type": "button", "label": "Go", "url": "https://fitfo.app/jesse"}],
        context={"attributes": {}},
    )
    found = blocks.extract_links(html)
    assert found == ["https://fitfo.app/jesse"]

    tracked = blocks.rewrite_links(html, {found[0]: "https://api.fitfo.app/m/c/send/link"})
    assert "m/c/send/link" in tracked
    # Already-tracked links must not be rewritten a second time into a loop.
    assert blocks.extract_links(tracked) == []


def test_open_pixel_lands_inside_the_document() -> None:
    html = blocks.render_html([{"type": "text", "text": "hi"}], context={"attributes": {}})
    with_pixel = blocks.inject_open_pixel(html, "https://api.fitfo.app/m/o/abc.gif")
    assert "m/o/abc.gif" in with_pixel
    assert with_pixel.rstrip().endswith("</html>")


def test_plain_text_alternative_carries_the_offer() -> None:
    document = templates.build_email_blocks(templates.EMAIL_ARC[2], include_offer=True)
    text = blocks.render_text(document, context=CONTEXT)
    assert "FFABC12345" in text
    assert "{{" not in text


def test_validate_blocks_rejects_unknown_types() -> None:
    with pytest.raises(ValueError):
        blocks.validate_blocks([{"type": "definitely_not_a_block"}])


# ---------------------------------------------------------------------------
# Segment maths
# ---------------------------------------------------------------------------

@pytest.mark.parametrize(
    ("body", "expected"),
    [
        ("", 0),
        ("a" * 160, 1),
        ("a" * 161, 2),
        ("a" * 306, 2),
        ("a" * 307, 3),
    ],
)
def test_gsm_segment_boundaries(body: str, expected: int) -> None:
    assert pricing.estimate_segments(body) == expected


def test_one_smart_quote_halves_the_segment_budget() -> None:
    assert pricing.estimate_segments("a" * 100) == 1
    assert pricing.estimate_segments("a" * 99 + "’") == 2


def test_us_and_canada_are_told_apart_despite_sharing_plus_one() -> None:
    # Both sit on +1, so prefix matching alone would price one as the other —
    # and the all-in US rate is ~50% higher than Canada's.
    # The seeded map is passed explicitly so this never reaches for a database.
    rates = pricing.seeded_rate_map()
    assert pricing.country_for_phone("+19145551234", rates) == "US"   # 914 = New York
    assert pricing.country_for_phone("+14165551234", rates) == "CA"   # 416 = Toronto
    assert pricing.country_for_phone("+16045551234", rates) == "CA"   # 604 = Vancouver
    assert pricing.country_for_phone("+447700900000", rates) == "GB"
    assert pricing.country_for_phone("not a phone number", rates) is None


def test_us_rate_includes_the_carrier_pass_through() -> None:
    rates = pricing.seeded_rate_map()
    us = pricing.rate_for("US", rates=rates)
    ca = pricing.rate_for("CA", rates=rates)
    # ~$0.008-0.009 all-in is the figure the SMS guide quotes.
    assert 0.007 <= us <= 0.010
    assert ca < us
    # An unknown destination must never look cheap.
    assert pricing.rate_for("ZZ", rates=rates) >= us


def test_describe_message_names_the_offending_characters() -> None:
    described = pricing.describe_message("FitFo: hello ’ world")
    assert described["encoding"].startswith("UCS-2")
    assert "’" in described["non_gsm_characters"]
    assert described["chars_per_segment"] == 70


# ---------------------------------------------------------------------------
# Seeded templates
# ---------------------------------------------------------------------------

def test_seeded_email_arc_is_complete_and_renderable() -> None:
    steps = templates.email_steps()
    assert len(steps) == 31
    assert [s["step_index"] for s in steps] == list(range(1, 32))
    for step in steps:
        assert step["subject"]
        html = blocks.render_html(step["blocks"], context=CONTEXT)
        assert "{{" not in html, f"day {step['step_index']} left a merge tag unresolved"


def test_seeded_sms_arc_fits_one_segment_after_expansion() -> None:
    context = {**CONTEXT, "coach_name": "Jacob and Nuno", "cta_url": LONGEST_CTA}
    for step in templates.sms_steps():
        body = blocks.apply_merge_tags(step["sms_body"], context)
        assert pricing.estimate_segments(body) == 1, (
            f"day {step['step_index']} is {len(body)} characters and would bill as "
            f"{pricing.estimate_segments(body)} segments"
        )


def test_offer_ladder_matches_the_drip_it_replaces() -> None:
    assert templates.offer_for_day(1) == (0, 0)
    assert templates.offer_for_day(2) == (10, 0)
    assert templates.offer_for_day(3) == (25, 0)
    assert templates.offer_for_day(5) == (25, 3)
    assert templates.offer_for_day(31) == (25, 0)


# ---------------------------------------------------------------------------
# Scheduling
# ---------------------------------------------------------------------------

def test_local_time_anchor_snaps_to_the_campaign_hour() -> None:
    # 3am UTC is 11pm the previous evening in New York.
    anchor = datetime(2026, 8, 3, 3, 0, tzinfo=timezone.utc)
    due = engine.compute_due_at(campaign=CAMPAIGN, step={"delay_days": 1}, anchor=anchor, tz=TZ)
    assert due is not None
    assert due.astimezone(TZ).hour == 14


def test_enrollment_anchor_still_respects_quiet_hours() -> None:
    campaign = {**CAMPAIGN, "send_anchor": "enrollment"}
    # Signed up at 00:30 local — the next day's send must not land at 00:30.
    anchor = datetime(2026, 8, 3, 4, 30, tzinfo=timezone.utc)
    due = engine.compute_due_at(campaign=campaign, step={"delay_days": 1}, anchor=anchor, tz=TZ)
    assert due is not None
    assert 8 <= due.astimezone(TZ).hour < 21


def test_disallowed_weekday_pushes_to_the_next_allowed_day() -> None:
    campaign = {**CAMPAIGN, "send_weekdays": [1, 2, 3, 4, 5]}
    friday = datetime(2026, 8, 7, 18, 0, tzinfo=timezone.utc)
    due = engine.compute_due_at(campaign=campaign, step={"delay_days": 1}, anchor=friday, tz=TZ)
    assert due is not None
    assert due.astimezone(TZ).isoweekday() == 1


def test_due_time_survives_a_daylight_saving_change() -> None:
    # US clocks go back on 2026-11-01; the local send hour must not drift.
    anchor = datetime(2026, 10, 31, 18, 0, tzinfo=timezone.utc)
    due = engine.compute_due_at(campaign=CAMPAIGN, step={"delay_days": 1}, anchor=anchor, tz=TZ)
    assert due is not None
    assert due.astimezone(TZ).hour == 14


def test_send_window_gates_on_hour_and_weekday() -> None:
    weekdays_only = {**CAMPAIGN, "send_weekdays": [1, 2, 3, 4, 5]}
    assert not engine.within_send_window(datetime(2026, 8, 4, 9, 0, tzinfo=timezone.utc), CAMPAIGN, TZ)
    assert engine.within_send_window(datetime(2026, 8, 4, 18, 0, tzinfo=timezone.utc), CAMPAIGN, TZ)
    assert not engine.within_send_window(
        datetime(2026, 8, 9, 18, 0, tzinfo=timezone.utc), weekdays_only, TZ
    )


def test_disabled_steps_are_skipped_without_renumbering() -> None:
    steps = [
        {"id": "a", "step_index": 1, "status": "enabled"},
        {"id": "b", "step_index": 2, "status": "disabled"},
        {"id": "c", "step_index": 3, "status": "enabled"},
    ]
    assert engine.next_step_for(steps, 0)["id"] == "a"
    # Cursor 1 means "day 1 was sent"; day 2 is off, so day 3 is next and the
    # cursor semantics for everybody mid-sequence are unchanged.
    assert engine.next_step_for(steps, 1)["id"] == "c"
    assert engine.next_step_for(steps, 3) is None


# ---------------------------------------------------------------------------
# Event mode (webinar funnel)
# ---------------------------------------------------------------------------

EVENT_AT = datetime(2026, 8, 12, 18, 0, tzinfo=timezone.utc)  # 2pm ET

EVENT_CAMPAIGN = {
    **CAMPAIGN,
    "id": "campaign-event",
    "schedule_mode": "event",
    "event_at": EVENT_AT.isoformat(),
}


def _event_step(step_id, offset, audience="all", index=1):
    return {
        "id": step_id,
        "step_index": index,
        "status": "enabled",
        "channel": "email",
        "offset_minutes": offset,
        "audience_filter": audience,
    }


EVENT_STEPS = [
    # NULL offset = "on registration", not "at the event".
    _event_step("s-confirm", None, index=1),
    _event_step("s-24h", -1440, index=2),
    _event_step("s-1h", -60, index=3),
    _event_step("s-15m", -15, index=4),
    _event_step("s-live", 0, index=5),
    _event_step("s-recover", 15, audience="no_show", index=6),
    _event_step("s-replay", 1440, audience="no_show", index=7),
]


def _select_event(now, sent=None, attended=False):
    return engine.select_next_step(
        campaign=EVENT_CAMPAIGN,
        steps=EVENT_STEPS,
        enrollment={
            "id": "e1",
            "attended_at": "2026-08-12T18:05:00Z" if attended else None,
            "registered_at": (now - timedelta(minutes=1)).isoformat(),
        },
        contact={"id": "c1", "converted_at": None},
        sent_step_ids=sent or set(),
        history={},
        now=now,
    )


def test_event_offsets_resolve_relative_to_the_event() -> None:
    assert engine.event_due_at(EVENT_CAMPAIGN, EVENT_STEPS[1]) == EVENT_AT - timedelta(minutes=1440)
    assert engine.event_due_at(EVENT_CAMPAIGN, EVENT_STEPS[5]) == EVENT_AT + timedelta(minutes=15)


def test_event_reminders_fire_in_order() -> None:
    # The registration confirmation is due the moment they sign up, so it goes
    # out before any event-relative reminder.
    first = _select_event(EVENT_AT - timedelta(minutes=1439))
    assert first is not None and first["id"] == "s-confirm"

    at_24h = _select_event(EVENT_AT - timedelta(minutes=1439), sent={"s-confirm"})
    assert at_24h is not None and at_24h["id"] == "s-24h"

    at_1h = _select_event(EVENT_AT - timedelta(minutes=59), sent={"s-24h", "s-confirm"})
    assert at_1h is not None and at_1h["id"] == "s-1h"


def test_a_late_registrant_gets_the_confirmation_not_the_backlog() -> None:
    # Registers 20 minutes before the webinar. The 24-hour and 1-hour reminders
    # are long past their usefulness and must never fire, but the confirmation
    # is anchored to registration rather than the event, so it still does.
    chosen = _select_event(EVENT_AT - timedelta(minutes=20))
    assert chosen is not None and chosen["id"] == "s-confirm"
    assert chosen["id"] not in {"s-24h", "s-1h"}


def test_no_show_branch_does_not_fire_before_the_event() -> None:
    # Nobody has failed to attend a webinar that has not started.
    step = engine._next_event_step(
        campaign=EVENT_CAMPAIGN,
        steps=[EVENT_STEPS[5]],
        enrollment={"attended_at": None},
        contact={},
        sent_step_ids=set(),
        now=EVENT_AT - timedelta(minutes=5),
    )
    assert step is None


def test_no_show_branch_fires_after_the_event_for_absentees_only() -> None:
    after = EVENT_AT + timedelta(minutes=16)
    already = {"s-confirm", "s-live", "s-15m", "s-1h", "s-24h"}
    absentee = _select_event(after, sent=already)
    assert absentee is not None and absentee["id"] == "s-recover"
    assert _select_event(after, sent=already, attended=True) is None


def test_event_tolerance_is_tight_near_the_event_and_loose_far_from_it() -> None:
    assert engine.event_tolerance_minutes({"offset_minutes": -15}) == 20
    assert engine.event_tolerance_minutes({"offset_minutes": -360}) == 90
    assert engine.event_tolerance_minutes({"offset_minutes": -1440}) == 12 * 60


# ---------------------------------------------------------------------------
# Evergreen mode
# ---------------------------------------------------------------------------

EVERGREEN_CAMPAIGN = {
    **CAMPAIGN,
    "id": "campaign-evergreen",
    "schedule_mode": "evergreen",
    "email_gap_hours": 24,
    "sms_gap_hours": 60,
}


def _pool_step(step_id, channel="email", weight=1, index=1):
    return {
        "id": step_id,
        "step_index": index,
        "status": "enabled",
        "channel": channel,
        "weight": weight,
        "cooldown_days": 45,
        "audience_filter": "not_converted",
    }


def _select_evergreen(steps, enrollment, history, now, converted=None):
    return engine.select_next_step(
        campaign=EVERGREEN_CAMPAIGN,
        steps=steps,
        enrollment=enrollment,
        contact={"converted_at": converted},
        sent_step_ids=set(),
        history=history,
        now=now,
    )


def test_evergreen_rotates_to_the_least_seen_message() -> None:
    now = datetime(2026, 8, 12, 18, 0, tzinfo=timezone.utc)
    steps = [_pool_step("a", index=1), _pool_step("b", index=2), _pool_step("c", index=3)]
    history = {"a": [now - timedelta(days=200)], "b": [now - timedelta(days=200)] * 2}
    chosen = _select_evergreen(steps, {"id": "e1", "last_email_at": None, "last_sms_at": None}, history, now)
    # 'c' has never been sent, so it wins over the two that have.
    assert chosen is not None and chosen["id"] == "c"


def test_evergreen_respects_the_per_message_cooldown() -> None:
    now = datetime(2026, 8, 12, 18, 0, tzinfo=timezone.utc)
    history = {"a": [now - timedelta(days=5)]}
    assert _select_evergreen(
        [_pool_step("a", index=1)], {"id": "e1", "last_email_at": None, "last_sms_at": None}, history, now
    ) is None


def test_evergreen_channel_gaps_are_independent() -> None:
    now = datetime(2026, 8, 12, 18, 0, tzinfo=timezone.utc)
    steps = [_pool_step("mail", channel="email", index=1), _pool_step("text", channel="sms", index=2)]
    # Emailed an hour ago, never texted: only the SMS is eligible.
    enrollment = {
        "id": "e1",
        "last_email_at": (now - timedelta(hours=1)).isoformat(),
        "last_sms_at": None,
    }
    chosen = _select_evergreen(steps, enrollment, {}, now)
    assert chosen is not None and chosen["channel"] == "sms"


def test_evergreen_skips_a_contact_who_has_converted() -> None:
    now = datetime(2026, 8, 12, 18, 0, tzinfo=timezone.utc)
    assert _select_evergreen(
        [_pool_step("a", index=1)],
        {"id": "e1", "last_email_at": None, "last_sms_at": None},
        {},
        now,
        converted="2026-08-01T00:00:00Z",
    ) is None


def test_evergreen_next_due_is_the_earlier_of_the_two_channel_gaps() -> None:
    now = datetime(2026, 8, 12, 18, 0, tzinfo=timezone.utc)
    enrollment = {
        "last_email_at": (now - timedelta(hours=20)).isoformat(),   # ~4h until ready
        "last_sms_at": (now - timedelta(hours=10)).isoformat(),     # ~50h until ready
    }
    due = engine._evergreen_next_due(EVERGREEN_CAMPAIGN, enrollment, TZ, now)
    assert now < due <= now + timedelta(hours=24)


def test_zero_weight_removes_a_message_from_the_rotation() -> None:
    now = datetime(2026, 8, 12, 18, 0, tzinfo=timezone.utc)
    assert _select_evergreen(
        [_pool_step("a", weight=0, index=1)],
        {"id": "e1", "last_email_at": None, "last_sms_at": None},
        {},
        now,
    ) is None


# ---------------------------------------------------------------------------
# Seeded webinar + evergreen content
# ---------------------------------------------------------------------------

def test_webinar_funnel_has_the_full_shape() -> None:
    steps = templates.webinar_steps()
    offsets = {s["offset_minutes"] for s in steps}
    # None = "on registration" — the instant double-touch.
    assert None in offsets, "no registration confirmation"
    for expected in (0, -1440, -360, -60, -15, 15, 1440):
        assert expected in offsets, f"missing the {expected}-minute touch"
    assert any(s["audience_filter"] == "no_show" for s in steps), "no replay branch"
    # Reminders must not sell; only the replay sequence carries an offer.
    for step in steps:
        if (step["offset_minutes"] or 0) < 1440:
            assert step["promo_mode"] == "none", f"{step['name']} pitches before the event"


def test_webinar_and_evergreen_sms_fit_one_segment() -> None:
    context = {**CONTEXT, "coach_name": "Jacob and Nuno", "cta_url": LONGEST_CTA}
    for step in templates.webinar_steps() + templates.evergreen_steps():
        if step["channel"] != "sms":
            continue
        body = blocks.apply_merge_tags(step["sms_body"], context)
        assert pricing.estimate_segments(body) == 1, f"{step['name']} is {len(body)} chars"


def test_evergreen_pool_is_varied_enough_to_rotate() -> None:
    steps = templates.evergreen_steps()
    angles = {s["angle"] for s in steps}
    # A pool that argues the same thing eight ways is a pool of one.
    assert len(angles) >= 6, angles
    assert len({s["name"] for s in steps}) == len(steps), "duplicate keys in the pool"
    assert all(s["audience_filter"] == "not_converted" for s in steps)


# ---------------------------------------------------------------------------
# Campaign chaining (drip -> evergreen hand-off)
# ---------------------------------------------------------------------------

def test_chain_statuses_default_to_completed_only() -> None:
    from app.services import marketing_campaigns as campaigns

    clean = campaigns._validate_campaign_patch({"chain_on_statuses": []})
    assert clean["chain_on_statuses"] == ["completed"]

    # Junk is dropped rather than stored; an unknown status would silently
    # never match and the hand-off would look broken with no error anywhere.
    clean = campaigns._validate_campaign_patch(
        {"chain_on_statuses": ["completed", "nonsense", "converted"]}
    )
    assert clean["chain_on_statuses"] == ["completed", "converted"]


def test_chaining_is_a_no_op_without_a_target() -> None:
    assert engine.run_chaining({"id": "c1", "key": "x"}) == {"chained": 0}


def test_seeded_drips_are_wired_to_the_evergreen_rotation() -> None:
    import inspect

    from app.services import marketing_seed

    source = inspect.getsource(marketing_seed._wire_chain_to_evergreen)
    # Somebody who bought or opted out must never be handed into a nurture
    # rotation; only a clean completion chains.
    assert '"chain_on_statuses": ["completed"]' in source
    assert "on_complete_campaign_id" in source


# ---------------------------------------------------------------------------
# App lifecycle campaigns (welcome, activation rescue, win-back, trial ending)
# ---------------------------------------------------------------------------
#
# These are FitFo-the-product campaigns, not per-creator nurture, so the
# context below carries no coach_name — the copy itself never uses it. A
# trial_days value is added on top of the shared CONTEXT because the
# trial-ending arc is the one place in the whole engine that tag appears.

LIFECYCLE_CONTEXT = {**CONTEXT, "trial_days": 7}

_LIFECYCLE_STEP_FNS = {
    "welcome": (templates.welcome_steps, 5),
    "activation_rescue": (templates.activation_rescue_steps, 4),
    "winback": (templates.winback_steps, 4),
    "trial_ending": (templates.trial_ending_steps, 3),
}

_MERGE_TAG_RE = re.compile(r"\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}")
_KNOWN_MERGE_TAGS = {tag["tag"] for tag in blocks.MERGE_TAGS}


def _merge_tags_in(value: object) -> set:
    """Every ``{{tag}}`` referenced anywhere inside a (possibly nested) value."""
    found: set = set()
    if isinstance(value, str):
        found.update(_MERGE_TAG_RE.findall(value))
    elif isinstance(value, list):
        for item in value:
            found |= _merge_tags_in(item)
    elif isinstance(value, dict):
        for item in value.values():
            found |= _merge_tags_in(item)
    return found


@pytest.mark.parametrize("name", sorted(_LIFECYCLE_STEP_FNS))
def test_lifecycle_campaign_has_the_expected_step_count_and_order(name: str) -> None:
    builder, expected_count = _LIFECYCLE_STEP_FNS[name]
    steps = builder()
    assert len(steps) == expected_count
    assert [s["step_index"] for s in steps] == list(range(1, expected_count + 1))


@pytest.mark.parametrize("name", sorted(_LIFECYCLE_STEP_FNS))
def test_lifecycle_email_steps_render_with_no_unresolved_merge_tag(name: str) -> None:
    builder, _ = _LIFECYCLE_STEP_FNS[name]
    for step in builder():
        if step["channel"] != "email":
            continue
        assert step.get("subject"), f"{name} step {step['step_index']} has no subject"
        html = blocks.render_html(step["blocks"], context=LIFECYCLE_CONTEXT)
        assert "{{" not in html, f"{name} step {step['step_index']} left a merge tag unresolved"


@pytest.mark.parametrize("name", sorted(_LIFECYCLE_STEP_FNS))
def test_lifecycle_sms_step_fits_one_segment_after_expansion(name: str) -> None:
    builder, _ = _LIFECYCLE_STEP_FNS[name]
    context = {**LIFECYCLE_CONTEXT, "cta_url": LONGEST_CTA}
    for step in builder():
        if step["channel"] != "sms":
            continue
        body = blocks.apply_merge_tags(step["sms_body"], context)
        assert pricing.estimate_segments(body) == 1, (
            f"{name} step {step['step_index']} is {len(body)} characters and would bill "
            f"as {pricing.estimate_segments(body)} segments"
        )


@pytest.mark.parametrize("name", sorted(_LIFECYCLE_STEP_FNS))
def test_lifecycle_steps_use_only_known_merge_tags(name: str) -> None:
    builder, _ = _LIFECYCLE_STEP_FNS[name]
    for step in builder():
        used = _merge_tags_in(step.get("blocks")) | _merge_tags_in(step.get("sms_body"))
        used |= _merge_tags_in(step.get("subject")) | _merge_tags_in(step.get("preheader"))
        # contact.<key> is a free-form namespace onto contact attributes, not a
        # tag that appears in MERGE_TAGS itself.
        unknown = {t for t in used if t not in _KNOWN_MERGE_TAGS and not t.startswith("contact.")}
        assert not unknown, f"{name} step {step['step_index']} uses unknown merge tag(s): {unknown}"


def test_onboarding_never_carries_a_discount() -> None:
    # Onboarding is explicitly "no discount anywhere" — a pitch is not the
    # point of a welcome sequence.
    for step in templates.welcome_steps():
        assert step["promo_mode"] == "none"
        assert not step.get("discount_percent")


def test_activation_rescue_and_winback_offer_only_the_last_step() -> None:
    # "One offer only" — everywhere else in these two arcs is about removing a
    # blocker or rebuilding the relationship, not pitching a price.
    for builder in (templates.activation_rescue_steps, templates.winback_steps):
        steps = builder()
        offering = [s["step_index"] for s in steps if s["promo_mode"] != "none"]
        assert offering == [steps[-1]["step_index"]]
        assert all(s.get("discount_percent") for s in steps if s["promo_mode"] != "none")


def test_trial_ending_sms_is_the_only_sms_in_the_lifecycle_set() -> None:
    # SMS is expensive and rationed (471 of ~21,598 reachable users have SMS
    # consent) so it should show up exactly once, on the final trial-ending
    # reminder, and nowhere else in the lifecycle set.
    steps = templates.trial_ending_steps()
    sms_steps = [s for s in steps if s["channel"] == "sms"]
    assert len(sms_steps) == 1
    assert sms_steps[0]["step_index"] == steps[-1]["step_index"]
    for builder in (templates.welcome_steps, templates.activation_rescue_steps, templates.winback_steps):
        assert all(s["channel"] == "email" for s in builder())


def test_lifecycle_campaigns_are_wired_as_fitfo_not_a_coach() -> None:
    from app.services import marketing_seed

    assert len(marketing_seed.LIFECYCLE_CAMPAIGNS) == 4
    for config in marketing_seed.LIFECYCLE_CAMPAIGNS:
        assert config["channel"] in ("email", "sms", "multi")
        # These speak as the product; nothing here should read as a coach's
        # own nurture sequence.
        assert "coach_id" not in config
        assert "fitfo" in config["description"].lower()
        assert "coach" not in config["name"].lower()


def test_seed_all_default_signature_keeps_lifecycle_opt_in() -> None:
    import inspect

    from app.services import marketing_seed

    signature = inspect.signature(marketing_seed.seed_all)
    assert signature.parameters["include_lifecycle"].default is False


def test_plan_lists_lifecycle_campaigns_under_their_own_key() -> None:
    import inspect

    from app.services import marketing_seed

    source = inspect.getsource(marketing_seed.plan)
    # Kept out of `communities` deliberately — these are FitFo-the-product
    # campaigns, not per-creator nurture, and should read as an optional extra.
    assert "app_lifecycle" in source


# ---------------------------------------------------------------------------
# Seed resync — the escape hatch for campaigns created from an older arc
# ---------------------------------------------------------------------------
def test_resync_email_steps_replaces_stale_copy_but_keeps_scheduling(monkeypatch):
    """Re-push template copy onto an already-seeded campaign.

    /seed is skip-if-exists, so a campaign created before the template changed
    keeps its old emails and a re-seed just says "already exists". Resync is the
    only way to pull the current copy through, and it must not clobber the
    operational fields (delay, send hour, enabled/disabled) while doing it.
    """
    from app.services import marketing_campaigns as campaigns
    from app.services import marketing_seed

    campaign = {"id": "camp-1", "key": "nurture-jesse"}
    # Step 1 is stale, step 2 already matches the template, step 3 is missing.
    template = marketing_seed.marketing_templates.email_steps()
    stale = {
        "id": "step-1",
        "step_index": 1,
        "subject": "an older subject",
        "preheader": "old",
        "blocks": [{"type": "text", "text": "old copy"}],
        "cta_label": "Old CTA",
        "promo_mode": "none",
        "discount_percent": None,
        "trial_days": None,
        "discount_scope": "first_month",
        "name": "Day 1",
        "delay_days": 4,
        "status": "disabled",
    }
    fresh = {"id": "step-2", **{k: template[1].get(k) for k in (
        "step_index", "subject", "preheader", "blocks", "cta_label", "promo_mode",
        "discount_percent", "trial_days", "discount_scope", "name")}}

    patches: list = []
    created: list = []
    monkeypatch.setattr(campaigns, "get_campaign_by_key", lambda key: campaign)
    monkeypatch.setattr(campaigns, "list_steps", lambda cid: [stale, fresh])
    monkeypatch.setattr(
        campaigns, "update_step",
        lambda sid, patch, actor=None: patches.append((sid, patch)) or {"id": sid},
    )
    monkeypatch.setattr(
        campaigns, "create_step",
        lambda cid, step, actor=None: created.append(step["step_index"]) or {"id": "new"},
    )

    result = marketing_seed.resync_email_steps(campaign_keys=["nurture-jesse"], actor="test")

    row = result["campaigns"][0]
    assert row["status"] == "resynced"
    assert row["steps_updated"] == 1, "the stale step should be rewritten"
    assert row["steps_unchanged"] == 1, "a step already matching must not be touched"
    assert row["steps_created"] == len(template) - 2, "missing steps get created"

    # The one update carried the template copy, and left scheduling alone.
    step_id, patch = patches[0]
    assert step_id == "step-1"
    assert patch["subject"] == template[0]["subject"]
    assert "delay_days" not in patch, "scheduling is an operational choice, not copy"
    assert "status" not in patch, "a disabled step must stay disabled"


def test_resync_reports_missing_campaigns_instead_of_raising(monkeypatch):
    from app.services import marketing_campaigns as campaigns
    from app.services import marketing_seed

    monkeypatch.setattr(campaigns, "get_campaign_by_key", lambda key: None)
    result = marketing_seed.resync_email_steps(campaign_keys=["nope"])
    assert result["campaigns"] == [{"campaign_key": "nope", "status": "missing"}]


def test_create_list_does_not_use_on_conflict_against_an_expression_index(monkeypatch):
    """marketing_lists uniqueness is a functional index, so upsert cannot work.

    235_marketing_engine.sql declares `unique index ... on marketing_lists
    (lower(key))`. Postgres cannot infer an expression index from
    `ON CONFLICT (key)`, so the old upsert raised 42P10 and every seed run
    failed with zero campaigns created. This pins the read-then-write path.
    """
    from app.services import marketing_contacts

    calls = {"insert": 0, "update": 0, "upsert": 0}

    class _Q:
        def __init__(self, store):
            self.store = store

        def upsert(self, *a, **k):
            calls["upsert"] += 1
            raise AssertionError("create_list must not use upsert on marketing_lists")

        def insert(self, row):
            calls["insert"] += 1
            self.store.append(dict(row, id="list-1"))
            return self

        def update(self, patch):
            calls["update"] += 1
            self.patch = patch
            return self

        def eq(self, *a, **k):
            return self

        def execute(self):
            return type("R", (), {"data": list(self.store)})()

    store: list = []
    monkeypatch.setattr(marketing_contacts, "get_supabase", lambda: type("S", (), {"table": staticmethod(lambda _n: _Q(store))})())
    monkeypatch.setattr(marketing_contacts, "get_list_by_key", lambda key: None)
    monkeypatch.setattr(marketing_contacts.mdb, "record_audit", lambda **k: None)

    result = marketing_contacts.create_list(key="Leads-Jesse", name="Jesse leads", actor="test")

    assert calls["upsert"] == 0
    assert calls["insert"] == 1
    assert result["key"] == "leads-jesse", "keys are normalised to lowercase"


def test_create_list_updates_an_existing_key_instead_of_duplicating(monkeypatch):
    from app.services import marketing_contacts

    seen = {}

    class _Q:
        def update(self, patch):
            seen["patch"] = patch
            return self

        def eq(self, *a, **k):
            return self

        def execute(self):
            return type("R", (), {"data": [{"id": "list-1", "key": "leads-jesse"}]})()

        def insert(self, row):
            raise AssertionError("must not insert when the key already exists")

    monkeypatch.setattr(marketing_contacts, "get_supabase", lambda: type("S", (), {"table": staticmethod(lambda _n: _Q())})())
    monkeypatch.setattr(marketing_contacts, "get_list_by_key", lambda key: {"id": "list-1", "key": key})
    monkeypatch.setattr(marketing_contacts.mdb, "record_audit", lambda **k: None)

    result = marketing_contacts.create_list(key="leads-jesse", name="Renamed", actor="test")

    assert result["id"] == "list-1"
    assert seen["patch"]["name"] == "Renamed"
    assert "key" not in seen["patch"], "the key itself is the identity and must not be rewritten"
