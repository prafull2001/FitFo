"""Checkout-side redemption of the 31-day lead-nurture drip's offer ladder.

Covers two integration points:

  1. The JN 2:1 funnel (``coaching_public.start_2on1_presale_checkout``) must
     recognize the drip's per-funnel "first month off" codes
     (``coaching_drip_offers.code_for(scope="jn2on1", tier=...)``) and apply
     them as a duration="once" Stripe coupon, WITHOUT touching amount_cents —
     unlike the legacy permanent ``HALFOFF``-style codes, which still halve
     amount_cents forever.
  2. Coach storefronts (``coaching_promo.resolve_discount_for_checkout`` /
     ``create_discount_link``) must support a row that combines a free trial
     (``intro_days``) with a first-month percent coupon (``discount_pct`` +
     ``discount_duration_months``), returning BOTH a ``stripe_coupon_id`` and
     an ``intro_days`` so the checkout router can set Stripe's
     ``trial_period_days`` alongside the coupon.

No network calls: Stripe and Supabase are monkeypatched throughout.
"""

from __future__ import annotations

from unittest.mock import MagicMock, patch

import pytest


# ---------------------------------------------------------------------------
# Part A — JN 2:1 funnel first-month codes
# ---------------------------------------------------------------------------


def _patch_2on1_stripe(**overrides):
    """Common monkeypatches for a Stripe-provider 2:1 presale checkout."""
    defaults = dict(
        is_configured=True,
        publishable_key="pk_test_123",
        key_mode_mismatch=None,
        public_web_url="https://fitfo.app",
        create_checkout_session={"id": "cs_test_1", "client_secret": "secret_1"},
    )
    defaults.update(overrides)
    return (
        patch("app.services.coaching_public.upsert_2on1_apply_progress"),
        patch("app.services.payment_provider.is_commas", return_value=False),
        patch("app.services.stripe_billing.is_configured", return_value=defaults["is_configured"]),
        patch(
            "app.services.stripe_billing.publishable_key",
            return_value=defaults["publishable_key"],
        ),
        patch(
            "app.services.stripe_billing.key_mode_mismatch",
            return_value=defaults["key_mode_mismatch"],
        ),
        patch(
            "app.services.stripe_billing.public_web_url",
            return_value=defaults["public_web_url"],
        ),
        patch(
            "app.services.stripe_billing.create_checkout_session",
            return_value=defaults["create_checkout_session"],
        ),
    )


def test_drip_save25_yields_first_month_coupon_and_unchanged_amount():
    """A drip SAVE25 code on the JN funnel: coupon, full price, trial intact."""
    from app.services.coaching_drip_offers import code_for
    from app.services.coaching_public import (
        TWOON1_FREE_TRIAL_DAYS,
        TWOON1_TIERS,
        DEFAULT_TWOON1_TIER,
    )

    code = code_for(scope="jn2on1", tier="SAVE25")
    full_price = int(TWOON1_TIERS[DEFAULT_TWOON1_TIER]["amount_cents"])

    (
        p_stamp,
        p_commas,
        p_configured,
        p_pk,
        p_mismatch,
        p_url,
        p_session,
    ) = _patch_2on1_stripe()

    with (
        p_stamp,
        p_commas,
        p_configured,
        p_pk,
        p_mismatch,
        p_url,
        patch(
            "app.services.stripe_billing.ensure_coach_discount_coupon",
            return_value="fitfo_coach_pct25_once",
        ) as ensure_coupon,
        p_session as create_session,
    ):
        from app.services.coaching_public import start_2on1_presale_checkout

        result = start_2on1_presale_checkout(
            email="lead@example.com",
            phone="+15551234567",
            discount_code=code,
        )

    assert result["provider"] == "stripe"
    ensure_coupon.assert_called_once_with(percent_off=25, duration_months=1)

    kwargs = create_session.call_args.kwargs
    assert kwargs["offer"]["amount_cents"] == full_price  # NOT halved
    assert kwargs["trial_period_days"] == TWOON1_FREE_TRIAL_DAYS
    assert kwargs["discount_coupon_id"] == "fitfo_coach_pct25_once"
    assert kwargs["metadata"]["discount_code"] == code
    assert kwargs["metadata"]["discount_pct"] == "25"
    assert kwargs["metadata"]["discount_duration_months"] == "1"


def test_halfoff_still_halves_amount_and_creates_no_coupon():
    """Legacy HALFOFF: unchanged behavior — amount_cents halved, no coupon."""
    from app.services.coaching_public import TWOON1_TIERS, DEFAULT_TWOON1_TIER

    full_price = int(TWOON1_TIERS[DEFAULT_TWOON1_TIER]["amount_cents"])
    expected = max(0, round(full_price * 50 / 100))

    (
        p_stamp,
        p_commas,
        p_configured,
        p_pk,
        p_mismatch,
        p_url,
        p_session,
    ) = _patch_2on1_stripe()

    with (
        p_stamp,
        p_commas,
        p_configured,
        p_pk,
        p_mismatch,
        p_url,
        patch("app.services.stripe_billing.ensure_coach_discount_coupon") as ensure_coupon,
        p_session as create_session,
    ):
        from app.services.coaching_public import start_2on1_presale_checkout

        start_2on1_presale_checkout(
            email="lead@example.com",
            phone="+15551234567",
            discount_code="HALFOFF",
        )

    ensure_coupon.assert_not_called()
    kwargs = create_session.call_args.kwargs
    assert kwargs["offer"]["amount_cents"] == expected
    assert kwargs["discount_coupon_id"] is None
    assert kwargs["metadata"]["discount_pct"] == "50"
    assert "discount_duration_months" not in kwargs["metadata"]


def test_unknown_code_discounts_nothing():
    from app.services.coaching_public import TWOON1_TIERS, DEFAULT_TWOON1_TIER

    full_price = int(TWOON1_TIERS[DEFAULT_TWOON1_TIER]["amount_cents"])

    (
        p_stamp,
        p_commas,
        p_configured,
        p_pk,
        p_mismatch,
        p_url,
        p_session,
    ) = _patch_2on1_stripe()

    with (
        p_stamp,
        p_commas,
        p_configured,
        p_pk,
        p_mismatch,
        p_url,
        patch("app.services.stripe_billing.ensure_coach_discount_coupon") as ensure_coupon,
        p_session as create_session,
    ):
        from app.services.coaching_public import start_2on1_presale_checkout

        start_2on1_presale_checkout(
            email="lead@example.com",
            phone="+15551234567",
            discount_code="NOTREAL123",
        )

    ensure_coupon.assert_not_called()
    kwargs = create_session.call_args.kwargs
    assert kwargs["offer"]["amount_cents"] == full_price
    assert kwargs["discount_coupon_id"] is None
    assert "discount_code" not in kwargs["metadata"]
    assert "discount_pct" not in kwargs["metadata"]


def test_env_configured_first_month_codes_are_honoured(monkeypatch):
    from app.services.coaching_public import TWOON1_TIERS, DEFAULT_TWOON1_TIER

    full_price = int(TWOON1_TIERS[DEFAULT_TWOON1_TIER]["amount_cents"])
    monkeypatch.setenv("TWOON1_FIRST_MONTH_CODES", "PODCAST:15,BADENTRY")

    (
        p_stamp,
        p_commas,
        p_configured,
        p_pk,
        p_mismatch,
        p_url,
        p_session,
    ) = _patch_2on1_stripe()

    with (
        p_stamp,
        p_commas,
        p_configured,
        p_pk,
        p_mismatch,
        p_url,
        patch(
            "app.services.stripe_billing.ensure_coach_discount_coupon",
            return_value="fitfo_coach_pct15_once",
        ) as ensure_coupon,
        p_session as create_session,
    ):
        from app.services.coaching_public import start_2on1_presale_checkout

        start_2on1_presale_checkout(
            email="lead@example.com",
            phone="+15551234567",
            discount_code="podcast",  # lowercase — must normalize
        )

    ensure_coupon.assert_called_once_with(percent_off=15, duration_months=1)
    kwargs = create_session.call_args.kwargs
    assert kwargs["offer"]["amount_cents"] == full_price
    assert kwargs["discount_coupon_id"] == "fitfo_coach_pct15_once"
    assert kwargs["metadata"]["discount_pct"] == "15"


def test_resolve_2on1_discount_pct_only_reports_permanent_codes():
    """resolve_2on1_discount_pct must keep its exact prior contract for its
    one existing caller: 50 for a half-off code, 0 for everything else
    (including first-month codes, which are resolved via a coupon, not by
    shrinking amount_cents)."""
    from app.services.coaching_drip_offers import code_for
    from app.services.coaching_public import resolve_2on1_discount_pct

    assert resolve_2on1_discount_pct("HALFOFF") == 50
    assert resolve_2on1_discount_pct("halfoff") == 50
    assert resolve_2on1_discount_pct(code_for(scope="jn2on1", tier="SAVE25")) == 0
    assert resolve_2on1_discount_pct("garbage") == 0
    assert resolve_2on1_discount_pct(None) == 0


# ---------------------------------------------------------------------------
# Part B — coach-storefront trial + first-month-percent combo
# ---------------------------------------------------------------------------


def _fake_promo_query(row):
    fake_result = MagicMock()
    fake_result.data = [row] if row else []
    query = MagicMock()
    query.select.return_value = query
    query.eq.return_value = query
    query.limit.return_value = query
    query.update.return_value = query
    query.execute.return_value = fake_result
    supa = MagicMock()
    supa.table.return_value = query
    return supa


def test_trial_and_percent_combo_returns_coupon_and_trial_days():
    """A row with discount_pct + intro_days (intro_price_cents NULL) is the
    drip's TRY25 shape: 3 days free, then 25% off month one."""
    row = {
        "id": "promo-try25",
        "coach_id": "coach-1",
        "code": "FFTRY25XX",
        "kind": "discount",
        "discount_pct": 25,
        "discount_duration_months": 1,
        "max_uses": None,
        "used_count": 0,
        "active": True,
        "expires_at": None,
        "stripe_coupon_id": None,
        "intro_price_cents": None,
        "intro_days": 3,
    }
    supa = _fake_promo_query(row)

    with (
        patch("app.services.coaching_promo.get_coaching_supabase", return_value=supa),
        patch("app.services.coaching_promo.stripe_billing") as stripe,
    ):
        stripe.ensure_coach_discount_coupon.return_value = "fitfo_coach_pct25_once"
        from app.services.coaching_promo import resolve_discount_for_checkout

        resolved = resolve_discount_for_checkout("coach-1", "fftry25xx", amount_cents=10000)

    assert resolved is not None
    assert resolved["stripe_coupon_id"] == "fitfo_coach_pct25_once"
    assert resolved["intro_days"] == 3
    assert resolved["discount_pct"] == 25
    assert resolved["discount_duration_months"] == 1
    stripe.ensure_coach_discount_coupon.assert_called_once_with(
        percent_off=25, duration_months=1
    )


def test_create_discount_link_accepts_trial_and_percent_combo():
    """create_discount_link must persist intro_days alongside discount_pct
    when intro_price_cents is left NULL (the trial+percent combo), rather
    than silently dropping the trial length."""
    inserted_row = {
        "id": "promo-try25",
        "code": "TRYCOMBO25",
        "kind": "discount",
        "discount_pct": 25,
        "discount_duration_months": 1,
        "max_uses": None,
        "used_count": 0,
        "active": True,
        "expires_at": None,
        "notes": None,
        "created_at": "now",
        "stripe_coupon_id": "fitfo_coach_pct25_once",
        "intro_price_cents": None,
        "intro_days": 3,
    }
    fake_result = MagicMock()
    fake_result.data = [inserted_row]
    query = MagicMock()
    query.insert.return_value = query
    query.execute.return_value = fake_result
    supa = MagicMock()
    supa.table.return_value = query

    with (
        patch("app.services.coaching_promo.get_coaching_supabase", return_value=supa),
        patch(
            "app.services.coaching_promo.stripe_billing.ensure_coach_discount_coupon",
            return_value="fitfo_coach_pct25_once",
        ) as ensure_coupon,
    ):
        from app.services.coaching_promo import create_discount_link

        result = create_discount_link(
            "coach-1",
            handle="coach1",
            code="trycombo25",
            discount_pct=25,
            discount_duration_months=1,
            intro_days=3,
        )

    ensure_coupon.assert_called_once_with(percent_off=25, duration_months=1)
    payload = query.insert.call_args.args[0]
    assert payload["discount_pct"] == 25
    assert payload["intro_price_cents"] is None
    assert payload["intro_days"] == 3
    assert result["intro_days"] == 3
    assert result["discount_pct"] == 25


def test_pure_percent_row_still_coupon_only():
    row = {
        "id": "promo-1",
        "coach_id": "coach-1",
        "code": "SAVE20",
        "kind": "discount",
        "discount_pct": 20,
        "discount_duration_months": 1,
        "max_uses": None,
        "used_count": 0,
        "active": True,
        "expires_at": None,
        "stripe_coupon_id": None,
        "intro_price_cents": None,
        "intro_days": None,
    }
    supa = _fake_promo_query(row)

    with (
        patch("app.services.coaching_promo.get_coaching_supabase", return_value=supa),
        patch("app.services.coaching_promo.stripe_billing") as stripe,
    ):
        stripe.ensure_coach_discount_coupon.return_value = "fitfo_coach_pct20_once"
        from app.services.coaching_promo import resolve_discount_for_checkout

        resolved = resolve_discount_for_checkout("coach-1", "save20", amount_cents=10000)

    assert resolved["stripe_coupon_id"] == "fitfo_coach_pct20_once"
    assert resolved["intro_days"] is None


def test_zero_intro_row_still_trial_only():
    row = {
        "id": "promo-free",
        "coach_id": "coach-1",
        "code": "FREE7",
        "kind": "discount",
        "discount_pct": None,
        "discount_duration_months": None,
        "max_uses": None,
        "used_count": 0,
        "active": True,
        "expires_at": None,
        "stripe_coupon_id": None,
        "intro_price_cents": 0,
        "intro_days": 7,
    }
    supa = _fake_promo_query(row)

    with (
        patch("app.services.coaching_promo.get_coaching_supabase", return_value=supa),
        patch("app.services.coaching_promo.stripe_billing") as stripe,
    ):
        from app.services.coaching_promo import resolve_discount_for_checkout

        resolved = resolve_discount_for_checkout("coach-1", "free7", amount_cents=10000)

    assert resolved["intro_price_cents"] == 0
    assert resolved["intro_days"] == 7
    assert resolved["stripe_coupon_id"] is None
    stripe.ensure_coach_intro_price_coupon.assert_not_called()
    stripe.ensure_coach_discount_coupon.assert_not_called()


@pytest.mark.parametrize(
    "overrides,expected_error",
    [
        ({"expires_at": "2000-01-01T00:00:00Z"}, "discount_expired"),
        ({"active": False}, "discount_inactive"),
        ({"max_uses": 1, "used_count": 1}, "discount_maxed_out"),
    ],
)
def test_expired_inactive_maxed_rows_are_rejected(overrides, expected_error):
    row = {
        "id": "promo-1",
        "coach_id": "coach-1",
        "code": "SAVE20",
        "kind": "discount",
        "discount_pct": 20,
        "discount_duration_months": 1,
        "max_uses": None,
        "used_count": 0,
        "active": True,
        "expires_at": None,
        "stripe_coupon_id": "fitfo_coach_pct20_once",
        "intro_price_cents": None,
        "intro_days": None,
    }
    row.update(overrides)
    supa = _fake_promo_query(row)

    with patch("app.services.coaching_promo.get_coaching_supabase", return_value=supa):
        from app.services.coaching_promo import resolve_discount_for_checkout

        with pytest.raises(ValueError, match=expected_error):
            resolve_discount_for_checkout("coach-1", "SAVE20")


# ---------------------------------------------------------------------------
# Part B (router wiring) — /coaching/checkout/coaching forwards the combo
# ---------------------------------------------------------------------------


def test_checkout_coaching_router_forwards_trial_and_coupon_together():
    """The trial+percent combo must reach create_checkout_session as BOTH
    trial_period_days and discount_coupon_id — not have one clobber the
    other, which is what the old "trial_period_days is None" coupon guard
    in the router did before this fix."""
    coach_row = {
        "id": "coach-1",
        "handle": "testcoach",
        "brand_name": None,
        "name": "Test Coach",
        "active": True,
        "presale_enabled": False,
        "launch_at": None,
        "stripe_account_id": None,
        "stripe_account_status": None,
        "stripe_charges_enabled": None,
        "platform_fee_bps": None,
    }
    fake_result = MagicMock()
    fake_result.data = [coach_row]
    query = MagicMock()
    query.select.return_value = query
    query.eq.return_value = query
    query.limit.return_value = query
    query.execute.return_value = fake_result
    supa = MagicMock()
    supa.table.return_value = query

    combo_discount = {
        "id": "promo-try25",
        "code": "TRYCOMBO25",
        "discount_pct": 25,
        "discount_duration_months": 1,
        "intro_price_cents": None,
        "intro_days": 3,
        "stripe_coupon_id": "fitfo_coach_pct25_once",
    }

    with (
        patch("app.routers.coaching_billing.stripe_billing.is_configured", return_value=True),
        patch(
            "app.routers.coaching_billing.stripe_billing.publishable_key",
            return_value="pk_test_123",
        ),
        patch(
            "app.routers.coaching_billing.stripe_billing.key_mode_mismatch",
            return_value=None,
        ),
        patch(
            "app.routers.coaching_billing.stripe_billing.public_web_url",
            return_value="https://fitfo.app",
        ),
        patch("app.routers.coaching_billing.get_coaching_supabase", return_value=supa),
        patch("app.routers.coaching_billing._catalog_coach_id", side_effect=lambda supa, cid: cid),
        patch(
            "app.routers.coaching_billing._resolve_coaching_amount",
            return_value=(10000, "usd", None, "Coaching", "subscription", "month", 1),
        ),
        patch(
            "app.services.coaching_promo.resolve_discount_for_checkout",
            return_value=combo_discount,
        ),
        patch(
            "app.routers.coaching_billing.stripe_billing.create_checkout_session",
            return_value={"id": "cs_test_1", "client_secret": "secret_1"},
        ) as create_session,
    ):
        from app.routers.coaching_billing import CoachingCheckoutRequest, create_coaching_checkout

        body = CoachingCheckoutRequest(
            handle="testcoach",
            email="lead@example.com",
            discount_code="trycombo25",
        )
        create_coaching_checkout(body)

    kwargs = create_session.call_args.kwargs
    assert kwargs["trial_period_days"] == 3
    assert kwargs["discount_coupon_id"] == "fitfo_coach_pct25_once"
