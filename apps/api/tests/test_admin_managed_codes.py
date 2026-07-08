from datetime import datetime, timedelta, timezone
from unittest.mock import MagicMock, patch

from app.services import creator_codes, creator_pass
from app.services.admin_managed_codes import (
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
