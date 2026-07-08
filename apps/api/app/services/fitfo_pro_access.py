"""
Server-side Fitfo Pro bypass (team accounts, founders) independent of RevenueCat.

Configure via env (comma-, newline-, or semicolon-separated lists). Example:
  FITFO_PRO_BYPASS_USER_IDS=uuid1,uuid2
  FITFO_PRO_BYPASS_EMAILS=you@company.com,other@company.com
  FITFO_PRO_BYPASS_PHONES=+15551234567

There are NO hardcoded allowlists — all bypass identities must be supplied via
environment so production can grant or revoke Pro access without a code deploy.
With no env vars set, every account goes through the normal RevenueCat paywall.
"""

from __future__ import annotations

import os
from datetime import datetime, timezone
from typing import Any, Mapping

from app.services import subscription_state


def _env_csv(name: str) -> set[str]:
    raw = (os.environ.get(name) or "").strip()
    if not raw:
        return set()
    # Allow multi-account lists pasted from spreadsheets or secrets managers.
    normalized = raw.replace("\n", ",").replace("\r", ",").replace(";", ",")
    return {part.strip() for part in normalized.split(",") if part.strip()}


def _phone_variants(value: Any) -> set[str]:
    digits = "".join(ch for ch in str(value or "") if ch.isdigit())
    if not digits:
        return set()
    variants = {digits}
    if len(digits) == 10:
        variants.add(f"1{digits}")
    if len(digits) == 11 and digits.startswith("1"):
        variants.add(digits[1:])
    return variants


def _parse_utc_datetime(value: Any) -> datetime | None:
    raw = str(value or "").strip()
    if not raw:
        return None
    if raw.endswith("Z"):
        raw = f"{raw[:-1]}+00:00"
    try:
        parsed = datetime.fromisoformat(raw)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def profile_has_active_creator_code_trial(profile: Mapping[str, Any]) -> bool:
    expires_at = _parse_utc_datetime(profile.get("creator_code_trial_expires_at"))
    if expires_at is None:
        return False
    return datetime.now(timezone.utc) < expires_at


def profile_has_active_pro_bonus(profile: Mapping[str, Any]) -> bool:
    """True while a referral (or other server-granted) Pro bonus window is live."""
    expires_at = _parse_utc_datetime(profile.get("pro_bonus_expires_at"))
    if expires_at is None:
        return False
    return datetime.now(timezone.utc) < expires_at


def _coaching_entitlement_grants_pro(row: Mapping[str, Any]) -> bool:
    """Whether a single coaching entitlement row should grant Fitfo Pro.

    Pro is granted while the entitlement is active, plus a grace window: a member
    who cancels keeps Pro through the billing period they already paid for
    ("finish the month"). The grace is scoped to ``cancel_at_period_end`` so that
    refund/immediate revokes and failed payments (``past_due``) drop Pro right
    away instead of coasting on a period that was never paid for.
    """
    if row.get("access_active"):
        return True
    if not row.get("cancel_at_period_end"):
        return False
    period_end = _parse_utc_datetime(row.get("current_period_end"))
    return period_end is not None and datetime.now(timezone.utc) < period_end


def profile_has_active_coaching_entitlement(profile: Mapping[str, Any]) -> bool:
    """True when this profile holds a Pro-granting coaching entitlement.

    Members who join a coach's community — whether they redeemed an access code
    or paid via Stripe — get Fitfo Pro for as long as that entitlement grants it,
    so coached clients unlock Pro features without a separate purchase. A
    cancelled member keeps Pro until the end of the paid period (see
    :func:`_coaching_entitlement_grants_pro`); once the period ends the webhook
    flips ``access_active`` off and Pro is no longer granted by this path.

    The lookup is best-effort: any error resolves to ``False`` so auth/profile
    responses never fail if the coaching store is unavailable.
    """
    profile_id = str(profile.get("id") or "").strip()
    if not profile_id:
        return False
    try:
        from app.services.coaching_db import get_coaching_supabase

        rows = (
            get_coaching_supabase()
            .table("coaching_entitlements")
            .select("access_active, cancel_at_period_end, current_period_end")
            .eq("profile_id", profile_id)
            .limit(50)
            .execute()
            .data
            or []
        )
        return any(_coaching_entitlement_grants_pro(row) for row in rows)
    except Exception:
        return False


def profile_has_fitfo_pro_bypass(profile: Mapping[str, Any]) -> bool:
    """True when this account should be treated as Pro on the backend."""
    if profile.get("creator_pass_redeemed_at"):
        return True

    if profile_has_active_creator_code_trial(profile):
        return True

    if profile_has_active_pro_bonus(profile):
        return True

    user_id = str(profile.get("id") or "").strip()
    if user_id and user_id in _env_csv("FITFO_PRO_BYPASS_USER_IDS"):
        return True

    email = str(profile.get("email") or "").strip().lower()
    if email:
        env_emails = {e.strip().lower() for e in _env_csv("FITFO_PRO_BYPASS_EMAILS")}
        if email in env_emails:
            return True

    phone_variants = _phone_variants(profile.get("phone"))
    if phone_variants:
        env_phone_variants = set()
        for phone in _env_csv("FITFO_PRO_BYPASS_PHONES"):
            env_phone_variants.update(_phone_variants(phone))
        if phone_variants & env_phone_variants:
            return True

    # Coached members get Pro for the life of their coaching entitlement. Checked
    # last so the cheap in-memory checks above short-circuit before any DB I/O.
    if profile_has_active_coaching_entitlement(profile):
        return True

    return False


def embed_fitfo_pro_bypass(profile: Mapping[str, Any]) -> dict[str, Any]:
    """Shallow copy with computed Pro flags for API responses."""
    out = dict(profile)
    out["fitfo_pro_bypass"] = profile_has_fitfo_pro_bypass(profile)
    out["has_fitfo_pro_access"] = profile_has_fitfo_pro_access(profile)
    return out


def profile_has_fitfo_pro_access(profile: Mapping[str, Any]) -> bool:
    """True when this profile should bypass Free-tier limits on the API."""
    if profile_has_fitfo_pro_bypass(profile):
        return True
    user_id = str(profile.get("id") or "").strip()
    if not user_id:
        return False
    try:
        return subscription_state.user_has_active_pro(user_id)
    except Exception:
        return False
