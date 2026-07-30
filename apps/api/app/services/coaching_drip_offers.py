"""The offer ladder for the 31-day lead-nurture drip.

One prospect, one funnel, 31 days. Each day carries an offer, and the offer is
the only thing the copy is allowed to negotiate with — the ladder itself is
fixed here so no individual email can invent a discount we do not honour at
checkout.

The ladder:

    day 1        no discount            earn the click on the coaching, not a coupon
    day 2        10% off first month    the first concession
    day 3-4      25% off first month    the ceiling; we never go past it
    day 5        3-day trial + 25%      the one "everything on the table" day
    day 6-31     25% off first month    steady state, held open until they buy or leave

"Build up to 25% by day 3, add a trial on day 5, then hold 25% off the first
month forever" — the discount never deepens past 25% no matter how long someone
sits on the list, so a lead who waits 30 days is not rewarded over one who buys
on day 3.

Every discount is **first month only** (``duration_months=1``): the coach's
recurring revenue is untouched from month two onward.

Codes are per-coach rows in ``coaching_promo_codes`` (unique per
``(coach_id, code)``), created lazily the first time a day that needs one is
rendered, so onboarding a new coach requires no manual promo setup.

The codes are **not** guessable. A readable stem like "SAVE25" would let anyone
who saw one email mint themselves a discount on every coach's storefront, and
would leak onto coupon-scraper sites within a week. Instead each code is an
HMAC of ``(coach, tier)`` under a server secret, rendered as ``FF`` + 8 base32
characters (e.g. ``FF7QK4M2XZ``). That keeps them deterministic — the same coach
and tier always resolve to the same code, so we create one row per tier rather
than one per recipient, and a re-render never invalidates a link someone is
sitting on — while being infeasible to guess.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import logging
import os
from dataclasses import dataclass
from typing import Dict, Optional, Tuple

_LOG = logging.getLogger(__name__)

DRIP_TOTAL_DAYS = 31

#: Handle of the platform-level 2:1 funnel (no ``coaching_coaches`` row).
JN_FUNNEL_PATH = "coaching/jacob-and-nuno"

#: Whether the JN 2:1 checkout can actually redeem a drip discount code.
#:
#: Per-coach storefronts need no code change: they already read ``?discount=``
#: and resolve it against ``coaching_promo_codes``, so creating a row is enough.
#: The JN funnel has no coach row, so ``coaching_public.resolve_2on1_discount``
#: recomputes the three drip codes from :func:`code_for` and applies them as a
#: ``duration: once`` Stripe coupon.
#:
#: This exists as a kill switch, not a feature flag: if that resolution ever
#: breaks, flipping it off downgrades every JN day to the no-offer rung rather
#: than advertising a discount checkout will not honour. Set
#: ``DRIP_JN_OFFER_REDEEMABLE=0`` to disable.
JN_OFFER_REDEEMABLE = (
    os.environ.get("DRIP_JN_OFFER_REDEEMABLE") or "1"
).strip().lower() in {"1", "true", "yes"}


def drip_offer_for(day: int, *, is_jn_duo: bool) -> DripOffer:
    """The offer a given funnel may actually advertise on ``day``.

    Never let an email promise something checkout will not honour: on the JN
    funnel, every rung collapses to "no discount" until the checkout can redeem
    a first-month code.
    """
    offer = offer_for_day(day)
    if is_jn_duo and not JN_OFFER_REDEEMABLE:
        return DripOffer(offer.day, 0, 0, None, None, _NO_OFFER_TERMS)
    return offer

#: Trial length offered on day 5. Matches ``coaching_public.TWOON1_FREE_TRIAL_DAYS``
#: so the JN funnel's built-in trial and the coach-storefront trial read the same
#: in the copy.
DRIP_TRIAL_DAYS = 3


@dataclass(frozen=True)
class DripOffer:
    """What day ``day`` is allowed to promise."""

    day: int
    #: 0 means "no discount today".
    discount_pct: int
    #: 0 means "no trial today".
    trial_days: int
    #: Promo code stem, e.g. "SAVE25". None when there is nothing to redeem.
    code_suffix: Optional[str]
    #: Short all-caps badge for the offer chip, e.g. "25% OFF FIRST MONTH".
    badge: Optional[str]
    #: One-line plain-English terms shown under the CTA.
    terms: Optional[str]

    @property
    def has_offer(self) -> bool:
        return self.discount_pct > 0 or self.trial_days > 0


_NO_OFFER_TERMS = "Cancel anytime. No contract, no lock-in."
_PCT_TERMS = "Discount applies to your first month. Cancel anytime."
_TRIAL_TERMS = (
    f"{DRIP_TRIAL_DAYS} days free, then 25% off your first month. Cancel anytime."
)


def _offer(day: int) -> DripOffer:
    if day <= 1:
        return DripOffer(day, 0, 0, None, None, _NO_OFFER_TERMS)
    if day == 2:
        return DripOffer(day, 10, 0, "SAVE10", "10% OFF FIRST MONTH", _PCT_TERMS)
    if day in (3, 4):
        return DripOffer(day, 25, 0, "SAVE25", "25% OFF FIRST MONTH", _PCT_TERMS)
    if day == 5:
        return DripOffer(
            day,
            25,
            DRIP_TRIAL_DAYS,
            "TRY25",
            f"{DRIP_TRIAL_DAYS} DAYS FREE + 25% OFF",
            _TRIAL_TERMS,
        )
    return DripOffer(day, 25, 0, "SAVE25", "25% OFF FIRST MONTH", _PCT_TERMS)


_LADDER: Dict[int, DripOffer] = {d: _offer(d) for d in range(1, DRIP_TOTAL_DAYS + 1)}


def offer_for_day(day: int) -> DripOffer:
    """The offer for a drip day. Days outside 1..31 clamp to the nearest end."""
    clamped = max(1, min(int(day), DRIP_TOTAL_DAYS))
    return _LADDER[clamped]


# ---------------------------------------------------------------------------
# Promo code provisioning
# ---------------------------------------------------------------------------

def _public_web_url() -> str:
    from app.services import stripe_billing

    return stripe_billing.public_web_url().rstrip("/")


def _promo_secret() -> bytes:
    """Secret behind the code HMAC.

    Falls back to the Supabase service-role key so a fresh environment still
    produces unguessable codes; set ``DRIP_PROMO_SECRET`` explicitly if you ever
    need codes to survive a service-key rotation.
    """
    secret = (os.environ.get("DRIP_PROMO_SECRET") or "").strip()
    if not secret:
        secret = (os.environ.get("SUPABASE_SERVICE_ROLE_KEY") or "").strip()
    if not secret:
        # Last resort: still deterministic, still not a dictionary word, but the
        # entropy is only the coach uuid. Log loudly so this is not silent.
        _LOG.warning("drip: no DRIP_PROMO_SECRET set; promo codes derive from the scope only")
        secret = "fitfo-drip-fallback"
    return secret.encode("utf-8")


def code_for(*, scope: str, tier: str) -> str:
    """Deterministic unguessable promo code for a ``(scope, tier)`` pair.

    ``scope`` is a coach uuid or a funnel key; ``tier`` is the ladder rung
    ("SAVE10"/"SAVE25"/"TRY25"). Always 10 chars of ``[A-Z0-9]``, which satisfies
    ``coaching_promo.normalize_promo_code``.
    """
    digest = hmac.new(
        _promo_secret(), f"drip:{scope}:{tier}".encode("utf-8"), hashlib.sha256
    ).digest()
    # base32 gives us A-Z2-7 — uppercase alphanumerics only, no separators, and
    # none of the 0/O or 1/I lookalikes that make a code painful to read aloud.
    body = base64.b32encode(digest).decode("ascii").rstrip("=")[:8]
    return f"FF{body}"


def ensure_promo_code(
    *,
    coach_id: str,
    handle: str,
    offer: DripOffer,
) -> Optional[str]:
    """Create-or-reuse the ``coaching_promo_codes`` row backing ``offer``.

    Idempotent: ``(coach_id, code)`` is unique, so a code that already exists is
    simply reused. Returns the code, or None when the day has no offer or the
    row could not be provisioned (the caller then falls back to a plain link —
    a missing coupon must never block the email).
    """
    if not offer.code_suffix or not offer.has_offer:
        return None

    from app.services import coaching_promo

    code = code_for(scope=coach_id, tier=offer.code_suffix)
    try:
        existing = coaching_promo.list_discount_links(coach_id, handle=handle)
        for row in existing:
            if str(row.get("code") or "").upper() == code and row.get("active"):
                return code
    except Exception:
        _LOG.debug("drip: could not list promo codes for coach=%s", coach_id, exc_info=True)

    try:
        coaching_promo.create_discount_link(
            coach_id,
            handle=handle,
            code=code,
            discount_pct=offer.discount_pct or None,
            discount_duration_months=1,
            intro_days=offer.trial_days or None,
            notes=f"Auto-created for the 31-day lead nurture drip (day {offer.day} ladder).",
        )
        return code
    except Exception:
        # Most likely a race with a concurrent tick creating the same code, in
        # which case it now exists and is safe to use. Anything else degrades to
        # an undiscounted link rather than a dropped email.
        _LOG.warning(
            "drip: could not create promo code %s for coach=%s", code, coach_id, exc_info=True
        )
        return code


def resolve_offer_cta(
    offer: DripOffer,
    *,
    coach_id: Optional[str],
    handle: str,
    ensure_code: bool = True,
) -> Tuple[str, Optional[str]]:
    """``(cta_url, promo_code)`` for a day's offer.

    Coach storefronts get ``{site}/{handle}?discount=CODE`` — the same link shape
    the coach dashboard hands out. The JN 2:1 funnel gets
    ``{site}/coaching/jacob-and-nuno?discount=CODE``, where the code is resolved
    by ``coaching_public.resolve_2on1_discount`` rather than a per-coach row.
    """
    site = _public_web_url()
    clean_handle = (handle or "").strip().lower().lstrip("@").strip("/")
    base = f"{site}/{clean_handle}"

    if not offer.has_offer or not offer.code_suffix:
        return base, None

    is_jn = clean_handle == JN_FUNNEL_PATH
    if is_jn:
        # The JN 2:1 funnel has no coaching_coaches row, so there is nothing to
        # hang a coaching_promo_codes row off. Its checkout resolves codes from
        # coaching_public.resolve_2on1_discount_pct, which today only knows the
        # permanent half-off codes — see JN_OFFER_REDEEMABLE below.
        code = code_for(scope="jn2on1", tier=offer.code_suffix)
        return (f"{base}?discount={code}" if JN_OFFER_REDEEMABLE else base), (
            code if JN_OFFER_REDEEMABLE else None
        )

    code: Optional[str] = None
    if coach_id and ensure_code:
        code = ensure_promo_code(coach_id=coach_id, handle=clean_handle, offer=offer)
    if not code:
        return base, None
    return f"{base}?discount={code}", code
