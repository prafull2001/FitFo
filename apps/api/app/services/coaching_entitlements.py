"""Shared entitlement gating for the client-facing Coach Hub.

``coaching_entitlements.access_active`` is the single source of truth for whether
a FitFo profile has paid coaching access. Every member endpoint (check-ins, live
sessions, chat, hub) gates on it through the helpers here.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional

from app.services.coaching_db import get_coaching_supabase

_ENT_COLS = (
    "id, coach_id, offer_id, client_id, profile_id, access_active, status, email, "
    "stripe_subscription_id, current_period_end, cancel_at_period_end, "
    "granted_at, claimed_at, created_at"
)


def _coach_public(coach_id: Optional[str]) -> Optional[Dict[str, Any]]:
    if not coach_id:
        return None
    res = (
        get_coaching_supabase()
        .table("coaching_coaches")
        .select("id, name, handle, brand_name, photo_url, bio")
        .eq("id", coach_id)
        .limit(1)
        .execute()
    )
    rows = res.data or []
    return rows[0] if rows else None


def _offer_public(offer_id: Optional[str]) -> Optional[Dict[str, Any]]:
    if not offer_id:
        return None
    res = (
        get_coaching_supabase()
        .table("coaching_offers")
        .select("id, name")
        .eq("id", offer_id)
        .limit(1)
        .execute()
    )
    rows = res.data or []
    return rows[0] if rows else None


def get_active_entitlements(profile_id: str) -> List[Dict[str, Any]]:
    """Active entitlements for a profile, enriched with coach + offer.

    Rows whose coach can't be resolved are dropped (defensive — a coaching
    surface with no coach is meaningless to the member).
    """
    res = (
        get_coaching_supabase()
        .table("coaching_entitlements")
        .select(_ENT_COLS)
        .eq("profile_id", profile_id)
        .eq("access_active", True)
        .execute()
    )
    out: List[Dict[str, Any]] = []
    for ent in res.data or []:
        coach = _coach_public(ent.get("coach_id"))
        if not coach:
            continue
        enriched = dict(ent)
        enriched["coach"] = coach
        enriched["offer"] = _offer_public(ent.get("offer_id"))
        out.append(enriched)
    return out


def require_entitlement(profile_id: str, coach_id: str) -> Dict[str, Any]:
    """Return the caller's active entitlement for ``coach_id`` or raise.

    Raises PermissionError (routers map this to HTTP 403) when the profile has
    no active entitlement for that coach.
    """
    res = (
        get_coaching_supabase()
        .table("coaching_entitlements")
        .select(_ENT_COLS)
        .eq("profile_id", profile_id)
        .eq("coach_id", coach_id)
        .eq("access_active", True)
        .limit(1)
        .execute()
    )
    rows = res.data or []
    if not rows:
        raise PermissionError("no_entitlement")
    return rows[0]
