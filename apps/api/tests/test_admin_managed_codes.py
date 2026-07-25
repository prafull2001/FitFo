from datetime import datetime, timedelta, timezone
from unittest.mock import MagicMock, patch

from app.services import creator_codes, creator_pass
from app.services.admin_managed_codes import (
    mint_coaching_claim_code,
    normalize_code,
    pro_trial_redemption_for_code,
)


def test_normalize_code_uppercases():
    assert normalize_code(" striker ") == "STRIKER"


def test_pro_trial_redemption_uses_row_trial_days():
    now = datetime(2026, 7, 7, 12, 0, 0, tzinfo=timezone.utc)
    row = {
        "id": "code-1",
        "code": "PARKER",
        "trial_days": 5,
        "expires_at": None,
        "offering_id": "creator_code",
    }
    with patch(
        "app.services.admin_managed_codes.get_active_pro_trial_row",
        return_value=row,
    ):
        result = pro_trial_redemption_for_code("parker", now=now)
    assert result is not None
    assert result["code"] == "PARKER"
    assert result["trial_expires_at"].startswith("2026-07-12")


def test_creator_codes_validate_accepts_db_managed_code():
    now = datetime(2026, 7, 7, 12, 0, 0, tzinfo=timezone.utc)
    with patch(
        "app.services.admin_managed_codes.pro_trial_redemption_for_code",
        return_value={
            "code": "PARKER",
            "trial_expires_at": "2026-07-10T12:00:00Z",
            "code_expires_at": None,
            "offering_id": None,
            "managed_code_id": "x",
        },
    ):
        result = creator_codes.validate_creator_code("PARKER", now=now)
    assert result.valid is True
    assert result.code == "PARKER"


def test_creator_pass_accepts_db_managed_code():
    with patch(
        "app.services.admin_managed_codes.get_active_pro_pass_row",
        return_value={"id": "1", "code": "VIP2026"},
    ):
        assert creator_pass.is_creator_pass_code("vip2026") is True
        ok, code, reason = creator_pass.validate_creator_pass_redeem("VIP2026")
    assert ok is True
    assert code == "VIP2026"
    assert reason is None


def test_mint_coaching_claim_code_requires_active_community():
    with patch(
        "app.services.coaching_community.get_active_community_by_id",
        return_value=None,
    ):
        try:
            mint_coaching_claim_code(community_id="community-1")
        except LookupError as exc:
            assert "Community not found" in str(exc)
        else:
            raise AssertionError("expected LookupError")


def test_mint_coaching_claim_code_uses_community_coach():
    community = {
        "id": "community-1",
        "name": "Nuno's Community",
        "coach_id": "coach-1",
        "offer_id": None,
        "status": "active",
    }
    coach_row = {"id": "coach-1", "name": "Nuno", "brand_name": "Nuno", "handle": "nuno"}
    inserted = [{"id": "ent-1", "claim_code": "ABCD1234"}]

    mock_supa = MagicMock()
    mock_supa.table.return_value.select.return_value.eq.return_value.limit.return_value.execute.return_value.data = [
        coach_row
    ]
    mock_supa.table.return_value.insert.return_value.execute.return_value.data = inserted

    with patch(
        "app.services.coaching_community.get_active_community_by_id",
        return_value=community,
    ), patch(
        "app.services.admin_managed_codes.get_coaching_supabase",
        return_value=mock_supa,
    ), patch(
        "app.services.admin_managed_codes._unique_claim_code",
        return_value="ABCD1234",
    ), patch(
        "app.services.coaching_client_migration._resolve_offer_id",
        return_value=None,
    ):
        result = mint_coaching_claim_code(community_id="community-1")

    assert result["claim_code"] == "ABCD1234"
    assert result["community"]["name"] == "Nuno's Community"
    assert result["coach"]["handle"] == "nuno"
    assert result["tier"] is None
    insert_payload = mock_supa.table.return_value.insert.call_args[0][0]
    assert insert_payload["community_id"] == "community-1"
    assert insert_payload["coach_id"] == "coach-1"
    assert "tier" not in insert_payload


def test_mint_coaching_claim_code_resolves_tier_and_offer():
    community = {
        "id": "community-1",
        "name": "Jacob & Nuno",
        "coach_id": "coach-1",
        "offer_id": "community-default-offer",
        "status": "active",
    }
    coach_row = {
        "id": "coach-1",
        "name": "Nuno",
        "brand_name": "Nuno",
        "handle": "nuno",
    }
    inserted = [{"id": "ent-2", "claim_code": "LOWTIER01"}]

    mock_supa = MagicMock()
    mock_supa.table.return_value.select.return_value.eq.return_value.limit.return_value.execute.return_value.data = [
        coach_row
    ]
    mock_supa.table.return_value.insert.return_value.execute.return_value.data = inserted

    with patch(
        "app.services.coaching_community.get_active_community_by_id",
        return_value=community,
    ), patch(
        "app.services.admin_managed_codes.get_coaching_supabase",
        return_value=mock_supa,
    ), patch(
        "app.services.admin_managed_codes._unique_claim_code",
        return_value="LOWTIER01",
    ), patch(
        "app.services.coaching_client_migration._resolve_offer_id",
        return_value="offer-community-30",
    ) as resolve_offer:
        result = mint_coaching_claim_code(
            community_id="community-1",
            tier="low_tier",
        )

    resolve_offer.assert_called_once_with(
        "coach-1", offer_id=None, tier="low_tier"
    )
    assert result["tier"] == "low_tier"
    assert result["offer_id"] == "offer-community-30"
    insert_payload = mock_supa.table.return_value.insert.call_args[0][0]
    assert insert_payload["tier"] == "low_tier"
    assert insert_payload["offer_id"] == "offer-community-30"
