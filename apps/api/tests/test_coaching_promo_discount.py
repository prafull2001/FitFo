from __future__ import annotations

from unittest.mock import MagicMock, patch

import pytest


def test_normalize_promo_code():
    from app.services.coaching_promo import normalize_promo_code

    assert normalize_promo_code(" summer20 ") == "SUMMER20"
    assert normalize_promo_code("ab") is None
    assert normalize_promo_code("bad-code") is None


def test_resolve_discount_for_checkout_happy_path():
    row = {
        "id": "promo-1",
        "coach_id": "coach-1",
        "code": "SAVE20",
        "kind": "discount",
        "discount_pct": 20,
        "discount_duration_months": 1,
        "max_uses": 10,
        "used_count": 2,
        "active": True,
        "expires_at": None,
        "stripe_coupon_id": "fitfo_coach_pct20_once",
    }

    fake_result = MagicMock()
    fake_result.data = [row]
    query = MagicMock()
    query.select.return_value = query
    query.eq.return_value = query
    query.limit.return_value = query
    query.execute.return_value = fake_result

    supa = MagicMock()
    supa.table.return_value = query

    with patch(
        "app.services.coaching_promo.get_coaching_supabase", return_value=supa
    ):
        from app.services.coaching_promo import resolve_discount_for_checkout

        resolved = resolve_discount_for_checkout("coach-1", "save20")

    assert resolved is not None
    assert resolved["code"] == "SAVE20"
    assert resolved["discount_pct"] == 20
    assert resolved["stripe_coupon_id"] == "fitfo_coach_pct20_once"


def test_preview_discount_for_landing_skips_stripe():
    row = {
        "id": "promo-1",
        "coach_id": "coach-1",
        "code": "JESSE20",
        "kind": "discount",
        "discount_pct": 20,
        "discount_duration_months": 1,
        "max_uses": None,
        "used_count": 0,
        "active": True,
        "expires_at": None,
        "stripe_coupon_id": None,
    }
    fake_result = MagicMock()
    fake_result.data = [row]
    query = MagicMock()
    query.select.return_value = query
    query.eq.return_value = query
    query.limit.return_value = query
    query.execute.return_value = fake_result
    supa = MagicMock()
    supa.table.return_value = query

    with (
        patch("app.services.coaching_promo.get_coaching_supabase", return_value=supa),
        patch("app.services.coaching_promo.stripe_billing") as stripe,
    ):
        from app.services.coaching_promo import preview_discount_for_landing

        preview = preview_discount_for_landing("coach-1", "jesse20")

    assert preview == {
        "code": "JESSE20",
        "discount_pct": 20,
        "discount_duration_months": 1,
    }
    stripe.ensure_coach_discount_coupon.assert_not_called()


def test_resolve_discount_inactive():
    row = {
        "id": "promo-1",
        "coach_id": "coach-1",
        "code": "SAVE20",
        "kind": "discount",
        "discount_pct": 20,
        "discount_duration_months": 1,
        "max_uses": None,
        "used_count": 0,
        "active": False,
        "expires_at": None,
        "stripe_coupon_id": "fitfo_coach_pct20_once",
    }
    fake_result = MagicMock()
    fake_result.data = [row]
    query = MagicMock()
    query.select.return_value = query
    query.eq.return_value = query
    query.limit.return_value = query
    query.execute.return_value = fake_result
    supa = MagicMock()
    supa.table.return_value = query

    with patch(
        "app.services.coaching_promo.get_coaching_supabase", return_value=supa
    ):
        from app.services.coaching_promo import resolve_discount_for_checkout

        with pytest.raises(ValueError, match="discount_inactive"):
            resolve_discount_for_checkout("coach-1", "SAVE20")


def test_ensure_coach_discount_coupon_ids():
    with patch("app.services.stripe_billing._stripe") as stripe_factory:
        stripe = MagicMock()
        stripe.Coupon.retrieve.side_effect = Exception("missing")
        stripe.Coupon.create.return_value = MagicMock()
        stripe_factory.return_value = stripe

        from app.services.stripe_billing import ensure_coach_discount_coupon

        once = ensure_coach_discount_coupon(percent_off=25, duration_months=1)
        forever = ensure_coach_discount_coupon(percent_off=15, duration_months=None)
        repeating = ensure_coach_discount_coupon(percent_off=30, duration_months=3)

    assert once == "fitfo_coach_pct25_once"
    assert forever == "fitfo_coach_pct15_forever"
    assert repeating == "fitfo_coach_pct30_m3"
