"""SMS opt-in consent for FitFo athlete profiles (TCPA / 10DLC audit trail)."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Dict, Optional

from app.services import sms_marketing
from app.services.supabase_db import get_supabase, normalize_phone_number

# Keep aligned with mobile `SMS_PHONE_NUMBER_DISCLAIMER_TEXT` / `smsConsentCopy.ts`.
SMS_MARKETING_CONSENT_TEXT = (
    "By providing your phone number, you agree to receive SMS authentication codes, "
    "account notifications, and promotional updates from FitFo. Message frequency may "
    "vary. Standard Message and Data Rates may apply. Reply STOP to opt out. Reply HELP "
    "for help. We will not share mobile information with third parties for promotional "
    "or marketing purposes."
)


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def record_profile_sms_opt_in(
    profile_id: str,
    *,
    phone: str,
    source: str,
) -> None:
    """Persist opt-in on the profile and clear any global STOP suppression."""
    normalized = normalize_phone_number(phone)
    supa = get_supabase()
    supa.table("profiles").update(
        {
            "sms_opt_in_at": _utc_now_iso(),
            "sms_opt_in_source": source,
        }
    ).eq("id", profile_id).execute()
    sms_marketing.clear_opt_out(normalized)


def profile_has_sms_opt_in(profile: Dict[str, Any]) -> bool:
    return bool(profile.get("sms_opt_in_at"))


def require_sms_marketing_consent(
    *,
    consent: Optional[bool],
    action: str,
) -> None:
    from fastapi import HTTPException

    if consent is not True:
        raise HTTPException(
            status_code=400,
            detail=(
                "SMS consent is required before we can text you. "
                f"Check the box: {SMS_MARKETING_CONSENT_TEXT}"
            ),
        )
