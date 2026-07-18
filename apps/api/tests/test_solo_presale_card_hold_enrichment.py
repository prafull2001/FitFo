"""Solo Growth roster: On hold only when entitlement has a hold sub (PM)."""

from unittest.mock import MagicMock, patch

from app.services import coaching_cohort


def test_enrich_solo_presale_requires_subscription_for_card_hold() -> None:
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
            "id": "lead-hold",
            "kind": "presale",
            "email": "hold@test.com",
            "phone": "+15550002222",
            "source": "storefront_reserve",
            "card_saved_at": None,
            "stripe_customer_id": None,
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
            "email": "paid@test.com",
            "status": "active",
            "granted_at": "2026-07-03T00:00:00+00:00",
            "created_at": "2026-07-02T00:00:00+00:00",
            "stripe_customer_id": "cus_paid",
            "stripe_subscription_id": "sub_paid",
            "buyer_phone": "+15550003333",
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

    no_pm, hold, paid, orphan = leads
    assert no_pm["card_saved_at"] is None
    assert hold["card_saved_at"] == "2026-07-02T00:00:00+00:00"
    assert hold["launch_subscription_id"] == "sub_hold"
    assert paid["launch_paid_at"] == "2026-07-03T00:00:00+00:00"
    assert paid["card_saved_at"] == "2026-07-03T00:00:00+00:00"
    assert orphan["card_saved_at"] is None
