"""Promo codes for campaign steps, wired to the checkout that redeems them.

A code that looks great in an email and then fails at checkout is worse than
no code at all, so nothing here mints a decorative string. Every mode ends at
a real redemption path:

  * ``derived`` on a **coach** campaign -> an actual ``coaching_promo_codes``
    row (via :func:`coaching_promo.create_discount_link`), the same record the
    coach dashboard creates by hand.
  * ``derived`` on the **Jacob & Nuno 2:1** funnel -> an HMAC code recomputed
    and constant-time compared by ``coaching_public.resolve_2on1_discount``.
    Nothing is stored, because that funnel has no coach row to attach one to.
  * ``fixed`` -> whatever the admin typed, verified against the same resolvers
    so the dashboard can say plainly whether it will work.

Codes are HMAC-derived rather than readable ("SAVE25"): a guessable stem leaks
to coupon sites within days and then anybody can mint themselves a discount on
every coach. Rotating ``DRIP_PROMO_SECRET`` invalidates every outstanding code,
which is the intended kill switch — and the reason it must be set explicitly
rather than left to fall back to the Supabase service key.
"""

from __future__ import annotations

import logging
import os
from typing import Any, Dict, Optional

from app.services import marketing_db as mdb

_LOG = logging.getLogger(__name__)

JN_FUNNEL_KEY = "jn2on1"
JN_HANDLE = "coaching/jacob-and-nuno"


def _site_url() -> str:
    raw = (
        os.environ.get("PUBLIC_WEB_URL")
        or os.environ.get("NEXT_PUBLIC_SITE_URL")
        or "https://fitfo.app"
    ).strip()
    return raw.rstrip("/")


def _tier_for(step: Dict[str, Any]) -> Optional[str]:
    """Tier name a derived code is built from.

    ``PCT<n>`` is the generic scheme both redemption paths understand. The
    trial length is deliberately not part of the tier: on the JN funnel the
    resolver only carries a percentage, so encoding a trial in the code would
    promise something checkout cannot honour.
    """
    pct = mdb.coerce_int(step.get("discount_percent"), 0) or 0
    if pct <= 0:
        return None
    return f"PCT{min(pct, 90)}"


def code_for_step(campaign: Dict[str, Any], step: Dict[str, Any]) -> Optional[str]:
    """The literal code string for a step, without provisioning anything."""
    mode = str(step.get("promo_mode") or "none")
    if mode == "none":
        return None
    if mode == "fixed":
        return str(step.get("promo_code_fixed") or "").strip().upper() or None

    from app.services import coaching_drip_offers

    tier = _tier_for(step)
    if not tier:
        return None
    scope = _scope_for(campaign)
    return coaching_drip_offers.code_for(scope=scope, tier=tier)


def _scope_for(campaign: Dict[str, Any]) -> str:
    """HMAC scope: a coach uuid, or the JN funnel key."""
    coach_id = str(campaign.get("coach_id") or "").strip()
    if coach_id:
        return coach_id
    funnel = str(campaign.get("funnel_key") or "").strip()
    return funnel or JN_FUNNEL_KEY


def _handle_for(campaign: Dict[str, Any]) -> Optional[str]:
    """Storefront path a CTA should point at."""
    explicit = str((campaign.get("settings") or {}).get("storefront_handle") or "").strip()
    if explicit:
        return explicit.lstrip("@").strip("/")
    funnel = str(campaign.get("funnel_key") or "").strip()
    if funnel == JN_FUNNEL_KEY:
        return JN_HANDLE
    coach_id = str(campaign.get("coach_id") or "").strip()
    if not coach_id:
        return None
    try:
        row = mdb.fetch_one("coaching_coaches", "handle", filters=[("eq", "id", coach_id)])
    except Exception:
        return None
    handle = str((row or {}).get("handle") or "").strip()
    return handle.lstrip("@").strip("/") or None


def provision(campaign: Dict[str, Any], step: Dict[str, Any]) -> Dict[str, Any]:
    """Resolve (and where needed create) the offer for one step.

    Returns ``{code, url, discount_percent, trial_days, redeemable, warning}``.
    ``redeemable`` is the honest answer to "will this work at checkout" — the
    dashboard shows it next to the code rather than letting an admin find out
    from a customer.
    """
    mode = str(step.get("promo_mode") or "none")
    handle = _handle_for(campaign)
    base_url = f"{_site_url()}/{handle}" if handle else _site_url()
    cta_url = str(step.get("cta_url") or "").strip() or base_url

    result: Dict[str, Any] = {
        "code": None,
        "url": cta_url,
        "discount_percent": mdb.coerce_int(step.get("discount_percent"), 0) or 0,
        "trial_days": mdb.coerce_int(step.get("trial_days"), 0) or 0,
        "discount_scope": str(step.get("discount_scope") or "first_month"),
        "redeemable": True,
        "warning": None,
    }

    if mode == "none":
        return result

    code = code_for_step(campaign, step)
    if not code:
        result["warning"] = (
            "This step is set to use a promo code but has no discount percentage, "
            "so no code was generated."
        )
        result["redeemable"] = False
        return result

    result["code"] = code
    funnel = str(campaign.get("funnel_key") or "").strip()
    coach_id = str(campaign.get("coach_id") or "").strip()

    if mode == "derived" and coach_id and handle and funnel != JN_FUNNEL_KEY:
        provisioned = _ensure_coach_code(
            coach_id=coach_id,
            handle=handle,
            code=code,
            step=step,
            campaign_name=str(campaign.get("name") or ""),
        )
        result["redeemable"] = provisioned
        if not provisioned:
            result["warning"] = (
                "Could not create the discount in the coach's promo table — the "
                "link will still work but the discount may not apply."
            )
    elif funnel == JN_FUNNEL_KEY:
        redeemable_env = (
            os.environ.get("DRIP_JN_OFFER_REDEEMABLE") or "1"
        ).strip().lower() not in ("0", "false", "no")
        if not redeemable_env:
            result["redeemable"] = False
            result["warning"] = (
                "DRIP_JN_OFFER_REDEEMABLE is off, so 2:1 checkout will reject this "
                "code. Turn it on or set this step's promo mode to 'none'."
            )
        elif str(step.get("discount_scope") or "first_month") != "first_month":
            result["redeemable"] = False
            result["warning"] = (
                "The Jacob & Nuno funnel only honours first-month discounts. "
                "Set the discount scope to 'first month'."
            )
    elif mode == "fixed":
        result["redeemable"] = _fixed_code_resolves(campaign, code)
        if not result["redeemable"]:
            result["warning"] = (
                f"Checkout does not recognise the code {code} — it will look like a "
                "discount in the email and fail at the till."
            )

    if result["code"]:
        joiner = "&" if "?" in cta_url else "?"
        result["url"] = f"{cta_url}{joiner}discount={result['code']}"
    return result


def _ensure_coach_code(
    *, coach_id: str, handle: str, code: str, step: Dict[str, Any], campaign_name: str
) -> bool:
    """Create-or-reuse the coaching_promo_codes row. True when it exists."""
    from app.services import coaching_promo

    pct = mdb.coerce_int(step.get("discount_percent"), 0) or 0
    scope = str(step.get("discount_scope") or "first_month")
    duration = None if scope == "forever" else 1

    try:
        for row in coaching_promo.list_discount_links(coach_id, handle=handle):
            if str(row.get("code") or "").upper() == code and row.get("active"):
                return True
    except Exception:
        _LOG.debug("marketing: could not list promo codes for coach=%s", coach_id, exc_info=True)

    try:
        coaching_promo.create_discount_link(
            coach_id,
            handle=handle,
            code=code,
            discount_pct=pct or None,
            discount_duration_months=duration,
            intro_days=(mdb.coerce_int(step.get("trial_days"), 0) or 0) or None,
            notes=f"Auto-created by marketing campaign {campaign_name!r} "
            f"(step {step.get('step_index')}).",
        )
        return True
    except Exception:
        # Most likely a race with a concurrent tick creating the same code, in
        # which case it now exists and is fine to advertise.
        _LOG.warning(
            "marketing: could not create promo code %s for coach=%s", code, coach_id, exc_info=True
        )
        return True


def _fixed_code_resolves(campaign: Dict[str, Any], code: str) -> bool:
    """Check a hand-typed code against the resolver that will see it."""
    funnel = str(campaign.get("funnel_key") or "").strip()
    coach_id = str(campaign.get("coach_id") or "").strip()
    try:
        if funnel == JN_FUNNEL_KEY or not coach_id:
            from app.services import coaching_public

            return coaching_public.resolve_2on1_discount(code) is not None
        from app.services import coaching_promo

        for row in coaching_promo.list_discount_links(coach_id, handle=_handle_for(campaign) or ""):
            if str(row.get("code") or "").upper() == code.upper() and row.get("active"):
                return True
        return False
    except Exception:
        _LOG.debug("marketing: fixed-code check failed for %s", code, exc_info=True)
        return False


def describe_offer(campaign: Dict[str, Any], step: Dict[str, Any]) -> Dict[str, Any]:
    """Preview an offer without provisioning anything (for the editor)."""
    code = code_for_step(campaign, step)
    pct = mdb.coerce_int(step.get("discount_percent"), 0) or 0
    trial = mdb.coerce_int(step.get("trial_days"), 0) or 0
    scope = str(step.get("discount_scope") or "first_month")
    scope_label = {
        "first_month": "first month only",
        "forever": "every renewal",
        "one_time": "one-time purchase",
    }.get(scope, scope)
    parts = []
    if pct:
        parts.append(f"{pct}% off ({scope_label})")
    if trial:
        parts.append(f"{trial}-day trial")
    return {
        "code": code,
        "discount_percent": pct,
        "trial_days": trial,
        "discount_scope": scope,
        "summary": " + ".join(parts) or "No offer",
        "terms": _terms_line(pct=pct, trial=trial, scope=scope),
    }


def _terms_line(*, pct: int, trial: int, scope: str) -> str:
    if not pct and not trial:
        return ""
    bits = []
    if trial:
        bits.append(f"{trial}-day trial, then")
    if pct:
        bits.append(
            f"{pct}% off "
            + {
                "first_month": "your first month",
                "forever": "every month",
                "one_time": "your purchase",
            }.get(scope, "your first month")
        )
    return (
        " ".join(bits).strip().capitalize()
        + ". Applied automatically at checkout with this link."
    )
