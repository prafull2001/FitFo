"""Pure-logic tests for the campaigns-workspace backend (migration 238).

Covers §6-G2 (cross-campaign reporting), §6-G3 (contact filters and saved
segments), and §6-G4 (the template library) from the campaigns UX spec — the
parts of each that run without a database: the rate maths that back the
Reports screen, the filter-matching logic behind ``list_contacts`` and saved
segments, and the payload shape a template applies onto a step.

Anything that has to round-trip through Supabase (create/update/delete calls
that need a real row, ``reports_overview``'s own campaign listing) is left to
integration testing — there is no fake Supabase client in this test suite
yet, and duplicating the real one here would just be a second thing that can
drift from it. Where a function's only DB dependency is a single lookup
(``get_segment``, ``get_template``, ``marketing_campaigns.get_step``),
monkeypatching that one lookup exercises the real not-found/validation logic
without needing a database.
"""

from __future__ import annotations

from typing import Any, Dict

import pytest

from app.services import marketing_analytics as analytics
from app.services import marketing_campaigns
from app.services import marketing_contacts as contacts
from app.services import marketing_segments as segments
from app.services import marketing_template_library as templates


# ---------------------------------------------------------------------------
# G2 — reports_overview: rate maths, given synthetic send/event rows
# ---------------------------------------------------------------------------

CAMPAIGN_A = {"id": "camp-a", "key": "a", "name": "Campaign A", "channel": "email",
              "schedule_mode": "sequence", "coach_id": "coach-1", "status": "active"}
CAMPAIGN_B = {"id": "camp-b", "key": "b", "name": "Campaign B", "channel": "sms",
              "schedule_mode": "evergreen", "coach_id": "coach-1", "status": "active"}
CAMPAIGN_PLATFORM = {"id": "camp-c", "key": "c", "name": "Platform blast", "channel": "email",
                      "schedule_mode": "sequence", "coach_id": None, "status": "paused"}


def _send(id_: str, status: str, *, opens: int = 0, clicks: int = 0, cost: float = 0.01) -> Dict[str, Any]:
    return {"id": id_, "status": status, "open_count": opens, "click_count": clicks, "cost_usd": cost}


def test_campaign_report_row_matches_campaign_overview_denominators() -> None:
    """delivered_basis is len(delivered) directly once anything is actually
    marked 'delivered' — the sent-minus-bounced fallback only kicks in when
    no row has a delivery receipt at all. Same rule as campaign_overview()."""
    sends = [
        _send("s1", "delivered", opens=1, clicks=1),
        _send("s2", "delivered", opens=1),
        _send("s3", "bounced"),
    ]
    events = [
        {"send_id": "s1", "type": "open", "is_proxy": False},
        {"send_id": "s1", "type": "click", "is_proxy": False},
        {"type": "unsubscribe"},
    ]
    row = analytics._campaign_report_row(CAMPAIGN_A, sends, events)

    assert row["campaign_id"] == "camp-a"
    assert row["coach_id"] == "coach-1"
    assert row["schedule_mode"] == "sequence"
    assert row["delivered"] == 2  # only the 'delivered' rows, not the bounce
    assert row["opens"] == 2  # s1 and s2 both have open_count > 0
    assert row["open_pct"] == analytics._rate(2, 2)
    assert row["human_open_pct"] == analytics._rate(1, 2)  # only s1 has a non-proxy open event
    assert row["click_pct"] == analytics._rate(1, 2)
    assert row["unsubscribe_pct"] == analytics._rate(1, 2)
    assert row["cost_usd"] == round(0.01 * 3, 2)


def test_campaign_report_row_falls_back_when_nothing_marked_delivered() -> None:
    """No row carries a 'delivered' receipt, so the basis falls back to
    sent-minus-bounced: 2 sent-ish rows, 1 of them bounced, leaves 1."""
    sends = [_send("s1", "sent"), _send("s2", "sent"), _send("s3", "bounced")]
    row = analytics._campaign_report_row(CAMPAIGN_B, sends, [])
    assert row["delivered"] == 1
    assert row["open_pct"] == 0.0


def test_campaign_report_row_zero_denominator_does_not_divide_by_zero() -> None:
    row = analytics._campaign_report_row(CAMPAIGN_PLATFORM, [], [])
    assert row["sent"] == 0
    assert row["delivered"] == 0
    assert row["open_pct"] == 0.0
    assert row["human_open_pct"] == 0.0
    assert row["click_pct"] == 0.0
    assert row["unsubscribe_pct"] == 0.0
    assert row["cost_usd"] == 0.0


def test_rollup_by_creator_groups_and_recomputes_rates_at_group_level() -> None:
    rows = [
        analytics._campaign_report_row(
            CAMPAIGN_A,
            [_send("s1", "delivered", opens=1), _send("s2", "delivered")],
            [],
        ),
        analytics._campaign_report_row(
            CAMPAIGN_B,
            [_send("s3", "delivered", opens=1, clicks=1), _send("s4", "delivered", opens=1)],
            [],
        ),
        analytics._campaign_report_row(CAMPAIGN_PLATFORM, [_send("s5", "delivered")], []),
    ]
    by_creator = analytics._rollup_by_creator(rows)
    by_id = {b["coach_id"]: b for b in by_creator}

    assert set(by_id) == {"coach-1", None}
    coach1 = by_id["coach-1"]
    assert coach1["campaigns"] == 2
    assert coach1["delivered"] == 4  # 2 + 2
    assert coach1["opens"] == 3  # 1 + 2
    # Group rate is opens-over-delivered on the *summed* totals, not an
    # average of each campaign's own open_pct — 3/4, not (50%+100%)/2.
    assert coach1["open_pct"] == analytics._rate(3, 4)

    platform = by_id[None]
    assert platform["campaigns"] == 1
    assert platform["delivered"] == 1


def test_rollup_by_creator_sorts_by_sent_descending() -> None:
    small = analytics._campaign_report_row(CAMPAIGN_PLATFORM, [_send("s1", "delivered")], [])
    big = analytics._campaign_report_row(
        CAMPAIGN_A, [_send(f"s{i}", "delivered") for i in range(5)], []
    )
    by_creator = analytics._rollup_by_creator([small, big])
    assert by_creator[0]["coach_id"] == "coach-1"  # the 5-send group leads


# ---------------------------------------------------------------------------
# G3 — filter construction in list_contacts / saved segments
# ---------------------------------------------------------------------------

def test_normalize_tags_trims_and_drops_blanks() -> None:
    assert contacts._normalize_tags([" vip ", "", "  ", "lead"]) == ["vip", "lead"]
    assert contacts._normalize_tags(None) == []


def test_normalize_attributes_drops_blank_keys_and_values() -> None:
    assert contacts._normalize_attributes({"plan": "annual", "empty": "", "": "x", "none": None}) == {
        "plan": "annual"
    }
    assert contacts._normalize_attributes(None) == {}


CONTACT_ROW = {
    "id": "c1",
    "email": "jane@example.com",
    "phone": "+19175550134",
    "full_name": "Jane Doe",
    "tags": ["vip", "webinar"],
    "country": "us",
    "source": "coaching_presale_leads",
    "coach_id": "coach-1",
    "attributes": {"plan": "annual"},
    "email_status": "subscribed",
    "sms_status": "unknown",
}


def test_matches_contact_filters_with_no_filters_matches_everything() -> None:
    assert contacts._matches_contact_filters(CONTACT_ROW) is True


def test_matches_contact_filters_tags_is_match_any() -> None:
    assert contacts._matches_contact_filters(CONTACT_ROW, tags=["vip"]) is True
    assert contacts._matches_contact_filters(CONTACT_ROW, tags=["cold"]) is False
    assert contacts._matches_contact_filters(CONTACT_ROW, tags=["cold", "webinar"]) is True


def test_matches_contact_filters_country_is_case_insensitive() -> None:
    assert contacts._matches_contact_filters(CONTACT_ROW, country="US") is True
    assert contacts._matches_contact_filters(CONTACT_ROW, country="us") is True
    assert contacts._matches_contact_filters(CONTACT_ROW, country="CA") is False


def test_matches_contact_filters_source_and_coach_id() -> None:
    assert contacts._matches_contact_filters(CONTACT_ROW, source="coaching_presale_leads") is True
    assert contacts._matches_contact_filters(CONTACT_ROW, source="manual") is False
    assert contacts._matches_contact_filters(CONTACT_ROW, coach_id="coach-1") is True
    assert contacts._matches_contact_filters(CONTACT_ROW, coach_id="coach-2") is False


def test_matches_contact_filters_attributes_is_exact_match() -> None:
    assert contacts._matches_contact_filters(CONTACT_ROW, attributes={"plan": "annual"}) is True
    assert contacts._matches_contact_filters(CONTACT_ROW, attributes={"plan": "monthly"}) is False
    # A key the contact does not have at all also fails to match.
    assert contacts._matches_contact_filters(CONTACT_ROW, attributes={"missing": "x"}) is False


def test_matches_contact_filters_search_checks_email_phone_and_name() -> None:
    assert contacts._matches_contact_filters(CONTACT_ROW, search="jane") is True
    assert contacts._matches_contact_filters(CONTACT_ROW, search="9175550134") is True
    assert contacts._matches_contact_filters(CONTACT_ROW, search="doe") is True
    assert contacts._matches_contact_filters(CONTACT_ROW, search="nobody") is False


def test_matches_contact_filters_email_and_sms_status() -> None:
    assert contacts._matches_contact_filters(CONTACT_ROW, email_status="subscribed") is True
    assert contacts._matches_contact_filters(CONTACT_ROW, email_status="unsubscribed") is False
    assert contacts._matches_contact_filters(CONTACT_ROW, sms_status="unknown") is True
    assert contacts._matches_contact_filters(CONTACT_ROW, sms_status="subscribed") is False


def test_clean_filters_keeps_only_known_keys_and_drops_blanks() -> None:
    cleaned = segments._clean_filters(
        {
            "tags": ["vip"],
            "search": "",
            "coach_id": "coach-1",
            "not_a_real_filter": "x",
            "email_status": None,
        }
    )
    assert cleaned == {"tags": ["vip"], "coach_id": "coach-1"}


def test_clean_filters_empty_input() -> None:
    assert segments._clean_filters(None) == {}
    assert segments._clean_filters({}) == {}


# ---------------------------------------------------------------------------
# G3 — saved segments: ValueError paths
# ---------------------------------------------------------------------------

def test_create_segment_requires_a_name() -> None:
    with pytest.raises(ValueError, match="needs a name"):
        segments.create_segment(name="   ", filters={})


def test_create_segment_rejects_bad_key_format() -> None:
    with pytest.raises(ValueError, match="Key must be"):
        segments.create_segment(name="VIPs", key="Not A Valid Key!")


def test_require_segment_raises_when_missing(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(segments, "get_segment", lambda segment_id: None)
    with pytest.raises(ValueError, match="not found"):
        segments.require_segment("missing-id")


def test_update_segment_raises_when_nothing_to_update(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        segments, "get_segment", lambda segment_id: {"id": segment_id, "name": "VIPs", "filters": {}}
    )
    with pytest.raises(ValueError, match="Nothing to update"):
        segments.update_segment("seg-1", {"not_a_field": "x"})


def test_update_segment_rejects_blank_name(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        segments, "get_segment", lambda segment_id: {"id": segment_id, "name": "VIPs", "filters": {}}
    )
    with pytest.raises(ValueError, match="needs a name"):
        segments.update_segment("seg-1", {"name": "   "})


# ---------------------------------------------------------------------------
# G4 — template library: apply payload shape and ValueError paths
# ---------------------------------------------------------------------------

def test_template_patch_includes_only_nonblank_appliable_fields() -> None:
    template = {
        "channel": "email",
        "blocks": [{"type": "text", "text": "hi"}],
        "subject": "Hello",
        "preheader": "",
        "sms_body": None,
        "name": "Winback",  # not appliable — should never leak onto a step
    }
    patch = templates._template_patch(template)
    assert patch == {"blocks": [{"type": "text", "text": "hi"}], "subject": "Hello"}
    assert "name" not in patch
    assert "preheader" not in patch
    assert "sms_body" not in patch


def test_template_patch_empty_for_a_content_free_template() -> None:
    assert templates._template_patch({"channel": "sms", "sms_body": None}) == {}


def test_require_patch_raises_when_template_has_no_content() -> None:
    with pytest.raises(ValueError, match="no content to apply"):
        templates._require_patch({})


def test_require_patch_passes_through_a_nonempty_patch() -> None:
    patch = {"sms_body": "Reply STOP to opt out."}
    assert templates._require_patch(patch) is patch


def test_assert_deletable_blocks_builtin_templates() -> None:
    with pytest.raises(ValueError, match="Built-in templates cannot be deleted"):
        templates._assert_deletable({"source": "builtin"})


def test_assert_deletable_allows_custom_templates() -> None:
    templates._assert_deletable({"source": "custom"})  # must not raise


def test_create_template_requires_a_name() -> None:
    with pytest.raises(ValueError, match="needs a name"):
        templates.create_template(name="  ")


def test_create_template_rejects_bad_channel() -> None:
    with pytest.raises(ValueError, match="channel must be one of"):
        templates.create_template(name="Winback", channel="carrier_pigeon")


def test_create_template_rejects_bad_source() -> None:
    with pytest.raises(ValueError, match="source must be one of"):
        templates.create_template(name="Winback", source="stolen")


def test_create_template_rejects_bad_key_format() -> None:
    with pytest.raises(ValueError, match="Key must be"):
        templates.create_template(name="Winback", key="Not Valid!!")


def test_require_template_raises_when_missing(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(templates, "get_template", lambda template_id: None)
    with pytest.raises(ValueError, match="not found"):
        templates.require_template("missing-id")


def test_update_template_raises_when_nothing_to_update(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        templates,
        "get_template",
        lambda template_id: {"id": template_id, "name": "Winback", "channel": "email"},
    )
    with pytest.raises(ValueError, match="Nothing to update"):
        templates.update_template("tpl-1", {"not_a_field": "x"})


def test_update_template_rejects_bad_channel(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        templates,
        "get_template",
        lambda template_id: {"id": template_id, "name": "Winback", "channel": "email"},
    )
    with pytest.raises(ValueError, match="channel must be one of"):
        templates.update_template("tpl-1", {"channel": "fax"})


def test_save_step_as_template_raises_when_step_missing(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(marketing_campaigns, "get_step", lambda step_id: None)
    with pytest.raises(ValueError, match="Step not found"):
        templates.save_step_as_template("missing-step", "New template")


def test_apply_to_step_raises_when_template_has_no_content(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        templates,
        "get_template",
        lambda template_id: {"id": template_id, "channel": "sms", "sms_body": None},
    )
    with pytest.raises(ValueError, match="no content to apply"):
        templates.apply_to_step("tpl-1", "step-1")
