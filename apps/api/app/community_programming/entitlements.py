from __future__ import annotations

from typing import Any

from app.services import coaching_entitlements

from .contracts import EntitlementMismatchError


COMMUNITY_TIER = "low_tier"
FULL_COACHING_TIER = "high_tier"


def _resolved_tier(entitlement: dict[str, Any]) -> str:
    direct = str(entitlement.get("tier") or "").strip().lower()
    if direct:
        return direct
    offer = entitlement.get("offer")
    if isinstance(offer, dict):
        return str(offer.get("tier") or "").strip().lower()
    return ""


def require_community_programming_entitlement(profile_id: str) -> dict[str, Any]:
    """Require the exact self-serve tier and stop when full coaching takes over."""

    entitlements = coaching_entitlements.get_active_entitlements(profile_id)
    resolved = [(entitlement, _resolved_tier(entitlement)) for entitlement in entitlements]

    # An upgrade hands programming back to the existing full-coaching path even
    # if a stale low-tier grant has not been revoked yet.
    if any(tier == FULL_COACHING_TIER for _, tier in resolved):
        raise EntitlementMismatchError("community_programming_replaced_by_full_coaching")

    for entitlement, tier in resolved:
        if tier == COMMUNITY_TIER:
            return entitlement

    raise EntitlementMismatchError("community_30_entitlement_required")

