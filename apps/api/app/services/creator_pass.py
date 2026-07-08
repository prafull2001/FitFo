from __future__ import annotations

import os
from typing import Literal, Optional

CreatorPassReason = Literal["unknown", "not_configured"]


def normalize_creator_pass_code(code: str) -> str:
    return code.strip().upper()


def _configured_pass_codes() -> set[str]:
    raw = os.environ.get("CREATOR_PASS_CODES") or "FREEFORYOU"
    out: set[str] = set()
    for part in raw.replace("\n", ",").replace("\r", ",").replace(";", ",").split(","):
        normalized = normalize_creator_pass_code(part)
        if normalized:
            out.add(normalized)
    return out


def is_creator_pass_code(code: str) -> bool:
    normalized = normalize_creator_pass_code(code)
    if not normalized:
        return False
    configured = _configured_pass_codes()
    if configured and normalized in configured:
        return True
    try:
        from app.services import admin_managed_codes

        return admin_managed_codes.get_active_pro_pass_row(normalized) is not None
    except Exception:
        return False


def validate_creator_pass_redeem(code: str) -> tuple[bool, str, Optional[CreatorPassReason]]:
    normalized = normalize_creator_pass_code(code)
    configured = _configured_pass_codes()
    if configured and normalized in configured:
        return True, normalized, None
    try:
        from app.services import admin_managed_codes

        if admin_managed_codes.get_active_pro_pass_row(normalized):
            return True, normalized, None
    except Exception:
        pass
    if not configured:
        return False, normalized, "not_configured"
    return False, normalized, "unknown"
