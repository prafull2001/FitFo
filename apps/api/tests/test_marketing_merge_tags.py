"""The three merge tags added to migrate the coach-photo hero and the price
card off the old hardcoded coaching drip: ``{{coach_photo}}``, ``{{price}}``,
and ``{{discounted_price}}``.

Covers the two failure modes that matter for a migrated email: a tag that
resolves to the literal string "None" (worse than blank — it reads as a bug
rather than an absence), and a discounted price that disagrees with the
step's own promo code because it was computed from a different discount.
No network — Supabase is a :class:`~tests.marketing_fakes.FakeSupabase`.
"""

from __future__ import annotations

import pytest

from app.services import coaching_lead_drip
from app.services import marketing_blocks as blocks
from app.services import marketing_engine as engine

from tests.marketing_fakes import FakeSupabase, patch_supabase

COACH_PHOTO = "https://cdn.fitfo.app/coaches/jesse.jpg"


def _seed_coach(fake: FakeSupabase, **overrides: object) -> None:
    row = {
        "id": "coach-1",
        "name": "Jesse Wilson",
        "brand_name": "Jesse Wilson Coaching",
        "handle": "jesse",
        "photo_url": COACH_PHOTO,
        "founder_price_cents": 12499,
    }
    row.update(overrides)
    fake.seed("coaching_coaches", [row])


def _offer(*, discount_percent: int) -> dict:
    return {
        "code": "SAVE25" if discount_percent else None,
        "discount_percent": discount_percent,
        "trial_days": 0,
        "url": "https://fitfo.app/jesse",
    }


# ---------------------------------------------------------------------------
# build_context: coach-scoped campaign
# ---------------------------------------------------------------------------


def test_coach_scoped_campaign_resolves_photo_and_price_tags(monkeypatch) -> None:
    fake = FakeSupabase()
    patch_supabase(monkeypatch, fake)
    _seed_coach(fake)

    campaign = {"id": "camp-1", "coach_id": "coach-1", "name": "Jesse Drip", "settings": {}}
    context = engine.build_context(
        campaign=campaign,
        step={"step_index": 1},
        contact={},
        offer=_offer(discount_percent=25),
        unsubscribe_token=None,
    )

    assert context["coach_photo"] == COACH_PHOTO
    assert context["price"] == "$124.99"
    # 25% off $124.99, matching the exact rounding coaching_drip_shell.offer_card
    # uses (round(price_cents * (100 - pct) / 100)) so the two never disagree.
    assert context["discounted_price"] == "$93.74"


def test_discounted_price_tracks_the_steps_own_discount_and_equals_price_at_zero(
    monkeypatch,
) -> None:
    fake = FakeSupabase()
    patch_supabase(monkeypatch, fake)
    _seed_coach(fake, id="coach-2", founder_price_cents=12499)

    campaign = {"id": "camp-2", "coach_id": "coach-2", "name": "Alex Drip", "settings": {}}

    discounted = engine.build_context(
        campaign=campaign,
        step={"step_index": 3},
        contact={},
        offer=_offer(discount_percent=25),
        unsubscribe_token=None,
    )
    assert discounted["discounted_price"] == "$93.74"
    assert discounted["discounted_price"] != discounted["price"]

    no_offer = engine.build_context(
        campaign=campaign,
        step={"step_index": 1},
        contact={},
        offer=_offer(discount_percent=0),
        unsubscribe_token=None,
    )
    assert no_offer["discounted_price"] == no_offer["price"] == "$124.99"


# ---------------------------------------------------------------------------
# build_context: no coach at all (the Jacob & Nuno 2:1 funnel)
# ---------------------------------------------------------------------------


def test_campaign_with_no_coach_degrades_every_new_tag_safely(monkeypatch) -> None:
    fake = FakeSupabase()
    patch_supabase(monkeypatch, fake)

    campaign = {"id": "camp-jn", "name": "Jacob & Nuno 2:1", "settings": {}}
    context = engine.build_context(
        campaign=campaign,
        step={"step_index": 1},
        contact={},
        offer=_offer(discount_percent=0),
        unsubscribe_token=None,
    )

    assert context["coach_photo"] == ""
    # Falls back to the same constant coaching_lead_drip uses for this exact
    # funnel, imported rather than duplicated so the two can never drift.
    expected_price = f"${coaching_lead_drip._DEFAULT_PRICE_CENTS / 100:,.2f}"
    assert context["price"] == expected_price
    assert context["discounted_price"] == expected_price

    for key in ("coach_photo", "price", "discounted_price"):
        assert "None" not in str(context[key])


def test_missing_new_tags_never_render_the_literal_none() -> None:
    rendered = blocks.apply_merge_tags(
        "photo=[{{coach_photo}}] price=[{{price}}] off=[{{discounted_price}}]",
        {"attributes": {}},
    )
    assert rendered == "photo=[] price=[] off=[]"
    assert "None" not in rendered


# ---------------------------------------------------------------------------
# Image block bound to {{coach_photo}}
# ---------------------------------------------------------------------------


def test_image_block_bound_to_coach_photo_renders_when_a_photo_exists() -> None:
    html = blocks.render_html(
        [{"type": "image", "url": "{{coach_photo}}", "alt": "Coach"}],
        context={"coach_photo": COACH_PHOTO, "attributes": {}},
    )
    assert f'<img src="{COACH_PHOTO}"' in html


def test_image_block_bound_to_coach_photo_renders_nothing_without_one() -> None:
    html = blocks.render_html(
        [
            {"type": "image", "url": "{{coach_photo}}", "alt": "Coach"},
            {"type": "text", "text": "still here"},
        ],
        context={"coach_photo": "", "attributes": {}},
    )
    assert "<img" not in html
    assert "still here" in html


def test_image_block_bound_to_coach_photo_renders_nothing_when_tag_is_unset() -> None:
    # No "coach_photo" key in context at all — e.g. a preview built before
    # this feature existed. Must degrade the same way as an explicit "".
    html = blocks.render_html(
        [{"type": "image", "url": "{{coach_photo}}", "alt": "Coach"}],
        context={"attributes": {}},
    )
    assert "<img" not in html
    assert "None" not in html


# ---------------------------------------------------------------------------
# Promo block price line
# ---------------------------------------------------------------------------

_PRICE_CONTEXT = {"price": "$124.99", "discounted_price": "$93.74", "attributes": {}}


def _promo_block(**overrides: object) -> dict:
    block = {
        "type": "promo",
        "headline": "Special offer",
        "code": "SAVE25",
        "price": "{{price}}",
        "discounted_price": "{{discounted_price}}",
    }
    block.update(overrides)
    return block


def test_promo_price_line_is_absent_by_default() -> None:
    html = blocks.render_html([_promo_block()], context=_PRICE_CONTEXT)
    assert "$124.99" not in html
    assert "$93.74" not in html
    assert "text-decoration:line-through" not in html
    # The rest of the card is unaffected.
    assert "Special offer" in html
    assert "SAVE25" in html


def test_promo_price_line_appears_when_enabled() -> None:
    html = blocks.render_html([_promo_block(show_price=True)], context=_PRICE_CONTEXT)
    assert "$124.99" in html
    assert "$93.74" in html
    assert "text-decoration:line-through" in html


def test_promo_price_line_skips_the_strikethrough_when_there_is_no_discount() -> None:
    context = {"price": "$124.99", "discounted_price": "$124.99", "attributes": {}}
    html = blocks.render_html([_promo_block(show_price=True)], context=context)
    assert "$124.99" in html
    assert "text-decoration:line-through" not in html


def test_promo_block_with_show_price_but_no_price_data_renders_no_price_line() -> None:
    # show_price is on but the step carries no price fields (e.g. authored
    # before this feature, or price merge tags left blank) — must not crash
    # and must not print an empty/half comparison.
    html = blocks.render_html(
        [{"type": "promo", "headline": "Special offer", "code": "SAVE25", "show_price": True}],
        context=_PRICE_CONTEXT,
    )
    assert "text-decoration:line-through" not in html
    assert "Special offer" in html


# ---------------------------------------------------------------------------
# Editor advertising: the new tags show up where the insert menu reads from
# ---------------------------------------------------------------------------


def test_new_tags_are_registered_with_empty_fallbacks() -> None:
    by_tag = {t["tag"]: t for t in blocks.MERGE_TAGS}
    for tag in ("coach_photo", "price", "discounted_price"):
        assert tag in by_tag, f"{tag} is missing from MERGE_TAGS"
        assert by_tag[tag]["fallback"] == ""
