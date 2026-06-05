from __future__ import annotations

import os
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Literal, Optional

CreatorCodeReason = Literal["expired", "unknown", "not_configured"]


@dataclass(frozen=True)
class CreatorCodeValidation:
    valid: bool
    code: str
    offering_id: Optional[str] = None
    expires_at: Optional[str] = None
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
    offering_id = (os.environ.get("CREATOR_CODE_OFFERING_ID") or "").strip()
    expires_at = _parse_expiry(os.environ.get("CREATOR_CODE_EXPIRES_AT") or "")

    if normalized not in configured_codes:
        return CreatorCodeValidation(
            valid=False,
            code=normalized,
            reason="unknown",
        )

    if not offering_id or expires_at is None:
        return CreatorCodeValidation(
            valid=False,
            code=normalized,
            reason="not_configured",
        )

    current = now or datetime.now(timezone.utc)
    if current.tzinfo is None:
        current = current.replace(tzinfo=timezone.utc)
    current = current.astimezone(timezone.utc)

    expires_at_iso = expires_at.isoformat().replace("+00:00", "Z")
    if current >= expires_at:
        return CreatorCodeValidation(
            valid=False,
            code=normalized,
            expires_at=expires_at_iso,
            reason="expired",
        )

    return CreatorCodeValidation(
        valid=True,
        code=normalized,
        offering_id=offering_id,
        expires_at=expires_at_iso,
    )
