"""Solo Growth roster: On hold needs hold sub AND card_saved_at."""

from unittest.mock import MagicMock, patch

from app.services import coaching_cohort


def test_enrich_solo_presale_requires_subscription_and_card() -> None:
    leads = [
        {
            "id": "lead-no-pm",
            "kind": "presale",
            "email": "tudor@test.com",
            "phone": "+15550001111",
            "source": "storefront_reserve",
            "card_saved_at": "2026-07-01T00:00:00+00:00",
            "stripe_customer_id": "cus_tudor",
        },
        {
            # Sub without card stamp — not On hold (must check both).
            "id": "lead-sub-only",
            "kind": "presale",
            "email": "hold@test.com",
            "phone": "+15550002222",
            "source": "storefront_reserve",
            "card_saved_at": None,
            "stripe_customer_id": None,
        },
        {
            # Sub + card stamp — On hold ready.
            "id": "lead-hold",
            "kind": "presale",
            "email": "both@test.com",
            "phone": "+15550005555",
            "source": "storefront_reserve",
            "card_saved_at": "2026-07-02T12:00:00+00:00",
            "stripe_customer_id": "cus_both",
        },
        {
            "id": "lead-paid",
            "kind": "presale",
            "email": "paid@test.com",
            "phone": "+15550003333",
            "source": "storefront_reserve",
            "card_saved_at": None,
            "stripe_customer_id": None,
        },
        {
            # Webinar RSVP who later paid — must get Paid stamps too.
            "id": "lead-webinar-paid",
            "kind": "live_rsvp",
            "email": "webinar@test.com",
            "phone": "+15550006666",
            "source": "webinar",
            "card_saved_at": None,
            "stripe_customer_id": None,
        },
        {
            # Stale stamp, no matching entitlement — must not stay On hold.
            "id": "lead-orphan-stamp",
            "kind": "presale",
            "email": "orphan@test.com",
            "phone": "+15550004444",
            "source": "storefront_reserve",
            "card_saved_at": "2026-07-01T00:00:00+00:00",
            "stripe_customer_id": "cus_orphan",
        },
    ]
    ents = [
        {
            "email": "tudor@test.com",
            "status": "reserved",
            "granted_at": None,
            "created_at": "2026-07-01T00:00:00+00:00",
            "stripe_customer_id": "cus_tudor",
            "stripe_subscription_id": None,
            "buyer_phone": "+15550001111",
        },
        {
            "email": "hold@test.com",
            "status": "reserved",
            "granted_at": None,
            "created_at": "2026-07-02T00:00:00+00:00",
            "stripe_customer_id": "cus_hold",
            "stripe_subscription_id": "sub_hold",
            "buyer_phone": "+15550002222",
        },
        {
            "email": "both@test.com",
            "status": "reserved",
            "granted_at": None,
            "created_at": "2026-07-02T00:00:00+00:00",
            "stripe_customer_id": "cus_both",
            "stripe_subscription_id": "sub_both",
            "buyer_phone": "+15550005555",
        },
        {
            "email": "paid@test.com",
            "status": "active",
            "granted_at": "2026-07-03T00:00:00+00:00",
            "created_at": "2026-07-02T00:00:00+00:00",
            "stripe_customer_id": "cus_paid",
            "stripe_subscription_id": "sub_paid",
            "buyer_phone": "+15550003333",
        },
        {
            "email": "webinar@test.com",
            "status": "active",
            "granted_at": "2026-07-04T00:00:00+00:00",
            "created_at": "2026-07-04T00:00:00+00:00",
            "stripe_customer_id": "cus_webinar",
            "stripe_subscription_id": "sub_webinar",
            "buyer_phone": "+15550006666",
        },
    ]

    fake = MagicMock()
    fake.table.return_value.select.return_value.in_.return_value.in_.return_value.execute.return_value.data = (
        ents
    )

    with patch.object(coaching_cohort, "get_coaching_supabase", return_value=fake), patch(
        "app.services.coaching_public.community_member_coach_ids",
        return_value=["coach-1"],
    ):
        coaching_cohort._enrich_solo_presale_card_holds("coach-1", leads)

    no_pm, sub_only, hold, paid, webinar_paid, orphan = leads
    assert no_pm["card_saved_at"] is None
    assert sub_only["launch_subscription_id"] == "sub_hold"
    assert sub_only["card_saved_at"] is None
    assert hold["launch_subscription_id"] == "sub_both"
    assert hold["card_saved_at"] == "2026-07-02T12:00:00+00:00"
    assert paid["launch_paid_at"] == "2026-07-03T00:00:00+00:00"
    assert paid["card_saved_at"] == "2026-07-03T00:00:00+00:00"
    assert webinar_paid["launch_paid_at"] == "2026-07-04T00:00:00+00:00"
    assert webinar_paid["card_saved_at"] == "2026-07-04T00:00:00+00:00"
    assert orphan["card_saved_at"] is None


def test_enrich_paid_buyer_not_overwritten_by_stale_hold() -> None:
    """Same phone: paid entitlement must win over an old reserved hold."""
    leads = [
        {
            "id": "lead-arjun",
            "kind": "presale",
            "email": "arjun@test.com",
            "phone": "+15550009999",
            "source": "storefront",
            "card_saved_at": "2026-06-01T00:00:00+00:00",
            "stripe_customer_id": "cus_old",
        },
    ]
    ents = [
        {
            "email": "arjun@test.com",
            "status": "active",
            "granted_at": "2026-07-10T00:00:00+00:00",
            "created_at": "2026-07-10T00:00:00+00:00",
            "stripe_customer_id": "cus_new",
            "stripe_subscription_id": "sub_paid",
            "buyer_phone": "+15550009999",
        },
        {
            "email": "arjun@test.com",
            "status": "reserved",
            "granted_at": None,
            "created_at": "2026-06-01T00:00:00+00:00",
            "stripe_customer_id": "cus_old",
            "stripe_subscription_id": "sub_old_hold",
            "buyer_phone": "+15550009999",
        },
    ]
    fake = MagicMock()
    fake.table.return_value.select.return_value.in_.return_value.in_.return_value.execute.return_value.data = (
        ents
    )
    with patch.object(coaching_cohort, "get_coaching_supabase", return_value=fake), patch(
        "app.services.coaching_public.community_member_coach_ids",
        return_value=["coach-1"],
    ):
        coaching_cohort._enrich_solo_presale_card_holds("coach-1", leads)

    assert leads[0]["launch_paid_at"] == "2026-07-10T00:00:00+00:00"
    assert leads[0]["launch_subscription_id"] == "sub_paid"
