"""Public coaching reads — ports of the `me-coach-public` and `legal-docs`
Supabase Edge Functions, preserving their exact JSON response contracts.

Sources:
  apps/coaching/app/supabase/functions/me-coach-public/index.ts
  apps/coaching/app/supabase/functions/legal-docs/index.ts
"""

from __future__ import annotations

import re
from typing import Any, Dict, Optional

from app.services import stripe_billing
from app.services.coaching_db import get_coaching_supabase

# Mirrors apps/coaching/app/supabase/functions/_shared/feature_flags.ts
MULTI_TIER_ENABLED = True

_HANDLE_RE = re.compile(r"^[a-z0-9_-]{1,40}$")

# Full vs. core column sets, matching the edge function's resilient select: a
# fresh tenant may not have the per-tier Payment Link columns yet.
_COACH_FULL_COLS = (
    "id, brand_name, name, handle, stripe_group_checkout_url, manychat_link, "
    "stripe_group_url, stripe_app_url, stripe_app_calls_url, stripe_solo_url, "
    "stripe_solo_calls_url"
)
_COACH_CORE_COLS = (
    "id, brand_name, name, handle, stripe_group_checkout_url, manychat_link, "
    "stripe_group_url"
)


def empty_coach_response() -> Dict[str, Any]:
    return {
        "coach_id": None,
        "brand_name": "Coach Lab",
        "stripe_group_checkout_url": None,
        "manychat_link": None,
        "ig_handle": None,
        "stripe_group_url": None,
        "stripe_app_url": None,
        "stripe_app_calls_url": None,
        "stripe_solo_url": None,
        "stripe_solo_calls_url": None,
        "multi_tier_enabled": MULTI_TIER_ENABLED,
    }


def _select_coach_resilient(apply):
    """Run a coaching_coaches query with the full column set; on any error,
    retry with the guaranteed core columns. ``apply`` takes the partial query
    (after ``.select(cols)``) and finishes it (filters + maybeSingle/limit)."""
    supa = get_coaching_supabase()
    try:
        return apply(supa.table("coaching_coaches").select(_COACH_FULL_COLS))
    except Exception:
        return apply(supa.table("coaching_coaches").select(_COACH_CORE_COLS))


def _first_row(result) -> Optional[Dict[str, Any]]:
    data = getattr(result, "data", None)
    if not data:
        return None
    if isinstance(data, list):
        return data[0] if data else None
    return data


def get_public_coach(handle: Optional[str] = None) -> Dict[str, Any]:
    """Public shop-front for the live coach. Resolves an explicit handle first
    (header/query in the SPA), else the first active non-demo coach."""
    try:
        coach: Optional[Dict[str, Any]] = None

        explicit = (handle or "").strip().lower()
        if explicit and _HANDLE_RE.match(explicit):
            try:
                res = _select_coach_resilient(
                    lambda q: q.eq("handle", explicit).eq("active", True).limit(1).execute()
                )
                coach = _first_row(res)
            except Exception:
                coach = None

        if coach is None:
            res = _select_coach_resilient(
                lambda q: q.eq("active", True)
                .neq("handle", "demo")
                .order("created_at", desc=False)
                .limit(1)
                .execute()
            )
            coach = _first_row(res)

        if coach is None:
            return empty_coach_response()

        base: Dict[str, Any] = {
            "coach_id": coach.get("id"),
            "brand_name": coach.get("brand_name") or coach.get("name") or "Coach Lab",
            "stripe_group_checkout_url": coach.get("stripe_group_checkout_url"),
            "manychat_link": coach.get("manychat_link"),
            "ig_handle": None,  # legacy field, not stored on coaches
            "stripe_group_url": coach.get("stripe_group_url")
            or coach.get("stripe_group_checkout_url"),
            "stripe_app_url": coach.get("stripe_app_url"),
            "stripe_app_calls_url": coach.get("stripe_app_calls_url"),
            "stripe_solo_url": coach.get("stripe_solo_url"),
            "stripe_solo_calls_url": coach.get("stripe_solo_calls_url"),
            "multi_tier_enabled": MULTI_TIER_ENABLED,
        }

        if MULTI_TIER_ENABLED and coach.get("id"):
            # Best-effort: tier_* tables land with the billing slice. Until then
            # (as in the edge fn's fresh-tenant fallback) return empty arrays.
            configs, assignments, features = _safe_tier_query(coach["id"])
            base["tier_configs"] = configs
            base["tier_feature_assignments"] = assignments
            base["tier_features"] = features

        return base
    except Exception:
        return empty_coach_response()


def _safe_tier_query(coach_id: str):
    supa = get_coaching_supabase()
    try:
        configs = (
            supa.table("coaching_tier_configs")
            .select("*")
            .eq("coach_id", coach_id)
            .eq("is_visible", True)
            .order("display_order", desc=False)
            .execute()
            .data
            or []
        )
        assignments = (
            supa.table("coaching_tier_feature_assignments")
            .select("tier_slug, feature_key, included")
            .eq("coach_id", coach_id)
            .eq("included", True)
            .execute()
            .data
            or []
        )
        features = (
            supa.table("coaching_tier_features")
            .select("feature_key, customer_label, category, sort_order")
            .execute()
            .data
            or []
        )
        return configs, assignments, features
    except Exception:
        return [], [], []


def get_coach_storefront(handle: str) -> Optional[Dict[str, Any]]:
    """Public sales-page payload for fitfo.app/<handle> (the link-in-bio page).

    Joins the coach row + their public onboarding profile (brand, promise,
    testimonials, photo) + the BILLABLE published offers (coaching_offers).
    Returns None when no active coach matches the handle, so the route 404s.
    """
    explicit = (handle or "").strip().lower()
    if not explicit or not _HANDLE_RE.match(explicit):
        return None

    supa = get_coaching_supabase()

    coach = _first_row(
        supa.table("coaching_coaches")
        .select(
            "id, name, handle, brand_name, timezone, active, "
            "stripe_account_status, stripe_charges_enabled"
        )
        .eq("handle", explicit)
        .eq("active", True)
        .limit(1)
        .execute()
    )
    if coach is None:
        return None

    coach_id = coach["id"]

    # Public profile (hero copy, photo, testimonials) from the onboarding builder.
    public_profile: Dict[str, Any] = {}
    try:
        ob = _first_row(
            supa.table("coaching_coach_onboarding")
            .select("coach_public_profile")
            .eq("coach_id", coach_id)
            .limit(1)
            .execute()
        )
        if ob and isinstance(ob.get("coach_public_profile"), dict):
            public_profile = ob["coach_public_profile"]
    except Exception:
        public_profile = {}

    # Billable, published offers (the CTAs that go to Stripe checkout).
    offers: list[Dict[str, Any]] = []
    try:
        rows = (
            supa.table("coaching_offers")
            .select(
                "id, slug, name, description, offer_type, amount_cents, currency, "
                "billing_interval, installment_count, requires_application, capacity, "
                "stripe_price_id, sort_order"
            )
            .eq("coach_id", coach_id)
            .eq("active", True)
            .order("sort_order", desc=False)
            .execute()
            .data
            or []
        )
        # Surface offers that can be transacted (have a price), or that gate on
        # an application (no upfront price needed to apply).
        offers = [
            r
            for r in rows
            if (r.get("amount_cents") or 0) > 0 or r.get("offer_type") == "application"
        ]
    except Exception:
        offers = []

    # Charges run on the FitFo platform account, so Buy is enabled whenever
    # platform billing is configured — coaches don't need to connect Stripe.
    checkout_enabled = stripe_billing.is_configured()

    return {
        "coach_id": coach_id,
        "handle": coach.get("handle"),
        "brand_name": coach.get("brand_name") or coach.get("name") or "Coaching",
        "name": coach.get("name"),
        "public_profile": public_profile,
        "offers": offers,
        "checkout_enabled": checkout_enabled,
    }


def get_legal_doc(slug: str) -> Optional[Dict[str, Any]]:
    """One current legal document WITH body (the in-app viewer)."""
    supa = get_coaching_supabase()
    res = (
        supa.table("coaching_legal_documents")
        .select("slug, title, version, effective_date, body")
        .eq("slug", slug)
        .eq("is_current", True)
        .limit(1)
        .execute()
    )
    return _first_row(res)


def list_legal_docs() -> Dict[str, Any]:
    """Current legal docs (metadata only) + which slugs are required where."""
    supa = get_coaching_supabase()
    res = (
        supa.table("coaching_legal_documents")
        .select(
            "slug, title, version, effective_date, required_at_signup, "
            "required_at_intake, sort_order"
        )
        .eq("is_current", True)
        .order("sort_order", desc=False)
        .execute()
    )
    docs = res.data or []
    return {
        "docs": docs,
        "required_at_signup": [
            {"slug": d["slug"], "version": d["version"]}
            for d in docs
            if d.get("required_at_signup")
        ],
        "required_at_intake": [
            {"slug": d["slug"], "version": d["version"]}
            for d in docs
            if d.get("required_at_intake")
        ],
    }
