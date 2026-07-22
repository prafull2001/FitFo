from __future__ import annotations

from unittest.mock import MagicMock, patch

from app.routers import coaching_billing, coaching_coach
from app.services import coaching_public


class _Result:
    def __init__(self, data):
        self.data = data


class _OnboardingQuery:
    def __init__(self, rows):
        self.rows = rows
        self.member_ids: list[str] = []
        self.payload = None
        self.operation = "select"

    def select(self, *_args, **_kwargs):
        self.operation = "select"
        return self

    def in_(self, _column, values):
        self.member_ids = [str(value) for value in values]
        return self

    def upsert(self, payload, **_kwargs):
        self.operation = "upsert"
        self.payload = dict(payload)
        return self

    def execute(self):
        if self.operation == "upsert":
            coach_id = str(self.payload["coach_id"])
            row = next(
                (row for row in self.rows if str(row.get("coach_id")) == coach_id),
                None,
            )
            if row is None:
                row = {"coach_id": coach_id}
                self.rows.append(row)
            row.update(self.payload)
            return _Result([row])
        return _Result(
            [row for row in self.rows if str(row.get("coach_id")) in self.member_ids]
        )


class _OnboardingSupa:
    def __init__(self, rows):
        self.rows = rows

    def table(self, name):
        assert name == "coaching_coach_onboarding"
        return _OnboardingQuery(self.rows)


def _offer(name: str, cents: int) -> dict:
    return {
        "id": name.lower().replace(" ", "_"),
        "name": name,
        "price_cents": cents,
        "pricing_model": "monthly",
        "publish_status": "published",
    }


def test_latest_community_pricing_recovers_newer_partner_bundles() -> None:
    owner = {
        "coach_id": "nuno",
        "offers": [_offer("Monthly", 10_000)],
        "updated_at": "2026-07-20T12:00:00+00:00",
    }
    partner = {
        "coach_id": "jacob",
        "coach_public_profile": {"bio": "Jacob only"},
        "offers": [
            _offer("Programming and Nutrition", 3_000),
            _offer("8-Week Muscle Builder", 10_000),
            _offer("24-Week Muscle Builder", 24_900),
        ],
        "updated_at": "2026-07-21T12:00:00+00:00",
    }
    supa = _OnboardingSupa([owner, partner])

    with patch.object(
        coaching_public,
        "community_member_coach_ids",
        return_value=["nuno", "jacob"],
    ):
        result = coaching_public.latest_community_pricing_onboarding(
            "nuno",
            supa=supa,
            fallback=owner,
        )

    assert result["coach_id"] == "jacob"
    assert [offer["name"] for offer in result["offers"]] == [
        "Programming and Nutrition",
        "8-Week Muscle Builder",
        "24-Week Muscle Builder",
    ]


def test_legacy_recovery_synchronizes_owner_draft() -> None:
    owner = {
        "coach_id": "nuno",
        "offers": [_offer("Monthly", 10_000)],
        "updated_at": "2026-07-20T12:00:00+00:00",
    }
    partner = {
        "coach_id": "jacob",
        "offers": [_offer("Bundle", 24_900)],
        "updated_at": "2026-07-21T12:00:00+00:00",
    }
    rows = [owner, partner]

    with patch.object(
        coaching_public,
        "community_member_coach_ids",
        return_value=["nuno", "jacob"],
    ):
        coaching_public.latest_community_pricing_onboarding(
            "nuno",
            supa=_OnboardingSupa(rows),
            fallback=owner,
            synchronize=True,
        )

    assert owner["offers"] == partner["offers"]
    assert owner["updated_at"] == partner["updated_at"]


def test_shared_pricing_merge_keeps_personal_profile_separate() -> None:
    merged = coaching_public.merge_shared_pricing_onboarding(
        {
            "coach_id": "jacob",
            "coach_public_profile": {"bio": "Jacob profile"},
            "offers": [_offer("Old", 10_000)],
        },
        {
            "coach_id": "nuno",
            "coach_public_profile": {"bio": "Nuno profile"},
            "offers": [_offer("Shared", 24_900)],
        },
    )

    assert merged["coach_id"] == "jacob"
    assert merged["coach_public_profile"] == {"bio": "Jacob profile"}
    assert merged["offers"] == [_offer("Shared", 24_900)]


def test_partner_save_publishes_to_community_catalog_owner() -> None:
    body = coaching_coach.CoachOnboardingRequest(
        offers=[_offer("Shared plan", 24_900)]
    )
    published = [_offer("Shared plan", 24_900)]

    with patch.object(
        coaching_public,
        "catalog_coach_id_for",
        return_value="nuno-owner",
    ), patch.object(
        coaching_coach,
        "_coach_is_live",
        return_value=True,
    ), patch.object(
        coaching_coach,
        "_coach_has_committed_offers",
        return_value=True,
    ), patch.object(
        coaching_coach,
        "_onboarding_offers_snapshot",
        return_value={"offers": [_offer("Old", 10_000)]},
    ), patch(
        "app.services.coaching_publish.publish_coach_offers",
        return_value=published,
    ) as publish_offers, patch(
        "app.services.coaching_community.ensure_default_community"
    ) as ensure_community:
        count = coaching_coach._maybe_publish_offers("jacob-partner", body, MagicMock())

    assert count == 1
    publish_offers.assert_called_once()
    assert publish_offers.call_args.kwargs["coach_id"] == "nuno-owner"
    assert publish_offers.call_args.kwargs["onboarding"]["offers"] == body.offers
    ensure_community.assert_called_once_with("nuno-owner")


def test_force_publish_uses_latest_shared_draft_and_owner_catalog() -> None:
    supa = MagicMock()
    query = (
        supa.table.return_value.select.return_value.eq.return_value.limit.return_value
    )
    query.execute.return_value = _Result([{"offers": [_offer("Old", 10_000)]}])
    latest = {"offers": [_offer("Shared", 24_900)]}

    with patch.object(
        coaching_billing,
        "get_coaching_supabase",
        return_value=supa,
    ), patch.object(
        coaching_public,
        "catalog_coach_id_for",
        return_value="nuno-owner",
    ), patch.object(
        coaching_public,
        "latest_community_pricing_onboarding",
        return_value=latest,
    ), patch.object(
        coaching_billing.coaching_publish,
        "publish_coach_offers",
        return_value=[{"id": "offer-1"}],
    ) as publish_offers:
        result = coaching_billing.publish_my_offers({"id": "jacob-partner"})

    assert result["count"] == 1
    publish_offers.assert_called_once_with(
        coach_id="nuno-owner",
        onboarding=latest,
    )
