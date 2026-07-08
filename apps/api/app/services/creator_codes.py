from __future__ import annotations

import os
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Literal, Optional

CreatorCodeReason = Literal["expired", "unknown", "not_configured"]


@dataclass(frozen=True)
class CreatorCodeValidation:
    valid: bool
    code: str
    offering_id: Optional[str] = None
    expires_at: Optional[str] = None
    reason: Optional[CreatorCodeReason] = None


@dataclass(frozen=True)
class CreatorCodeRedemption:
    ok: bool
    code: str
    trial_expires_at: Optional[str] = None
    reason: Optional[CreatorCodeReason] = None


def normalize_creator_code(code: str) -> str:
    return code.strip().upper()


def _configured_codes() -> set[str]:
    raw = os.environ.get("CREATOR_CODE_CODES") or ""
    out: set[str] = set()
    for part in raw.replace("\n", ",").replace(";", ",").split(","):
        normalized = normalize_creator_code(part)
        if normalized:
            out.add(normalized)
    return out


def _parse_expiry(value: str) -> Optional[datetime]:
    raw = value.strip()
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


def validate_creator_code(
    code: str,
    *,
    now: Optional[datetime] = None,
) -> CreatorCodeValidation:
    normalized = normalize_creator_code(code)
    configured_codes = _configured_codes()
    campaign_expires_at = _parse_expiry(os.environ.get("CREATOR_CODE_EXPIRES_AT") or "")

    if normalized in configured_codes:
        if not configured_codes or campaign_expires_at is None:
            return CreatorCodeValidation(
                valid=False,
                code=normalized,
                reason="not_configured",
            )

        current = now or datetime.now(timezone.utc)
        if current.tzinfo is None:
            current = current.replace(tzinfo=timezone.utc)
        current = current.astimezone(timezone.utc)

        campaign_expires_at_iso = campaign_expires_at.isoformat().replace("+00:00", "Z")
        if current >= campaign_expires_at:
            return CreatorCodeValidation(
                valid=False,
                code=normalized,
                expires_at=campaign_expires_at_iso,
                reason="expired",
            )

        offering_id = (os.environ.get("CREATOR_CODE_OFFERING_ID") or "").strip() or None
        return CreatorCodeValidation(
            valid=True,
            code=normalized,
            offering_id=offering_id,
            expires_at=campaign_expires_at_iso,
        )

    try:
        from app.services import admin_managed_codes

        db_redemption = admin_managed_codes.pro_trial_redemption_for_code(
            normalized,
            now=now,
        )
    except Exception:
        db_redemption = None

    if db_redemption:
        row_expires = db_redemption.get("code_expires_at")
        return CreatorCodeValidation(
            valid=True,
            code=normalized,
            offering_id=db_redemption.get("offering_id"),
            expires_at=row_expires,
        )

    return CreatorCodeValidation(
        valid=False,
        code=normalized,
        reason="unknown",
    )


def creator_code_trial_days() -> int:
    raw = (os.environ.get("CREATOR_CODE_TRIAL_DAYS") or "7").strip()
    try:
        days = int(raw)
    except ValueError:
        days = 7
    return max(1, min(days, 90))


def redeem_creator_code_trial(
    code: str,
    *,
    now: Optional[datetime] = None,
) -> CreatorCodeRedemption:
    """Validate a public creator code and compute a timed Pro trial window."""
    validation = validate_creator_code(code, now=now)
    if not validation.valid:
        return CreatorCodeRedemption(
            ok=False,
            code=validation.code,
            reason=validation.reason,
        )

    try:
        from app.services import admin_managed_codes

        db_redemption = admin_managed_codes.pro_trial_redemption_for_code(
            validation.code,
            now=now,
        )
    except Exception:
        db_redemption = None

    if db_redemption:
        return CreatorCodeRedemption(
            ok=True,
            code=validation.code,
            trial_expires_at=db_redemption["trial_expires_at"],
        )

    current = now or datetime.now(timezone.utc)
    if current.tzinfo is None:
        current = current.replace(tzinfo=timezone.utc)
    current = current.astimezone(timezone.utc)
    trial_end = current + timedelta(days=creator_code_trial_days())
    trial_expires_at = trial_end.isoformat().replace("+00:00", "Z")
    return CreatorCodeRedemption(
        ok=True,
        code=validation.code,
        trial_expires_at=trial_expires_at,
    )
