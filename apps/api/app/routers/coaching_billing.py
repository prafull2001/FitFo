"""Coaching billing — public checkout for web-side sales.

Powers the Buy CTAs on fitfo.app/<handle>. Creates an embedded Stripe Checkout
Session on FitFo's OWN (platform) Stripe account, so all funds land in the
FitFo balance — never a Connect destination charge (the 8-day escrow in
coaching_payouts requires the coach pool on the platform balance; coaches are
paid via Transfers after the window). Entitlements are granted by the webhook.
"""

from __future__ import annotations

import json
import logging
from datetime import datetime, timezone
from typing import Any, Dict, Mapping, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field

from app.services import coaching_publish, stripe_billing
from app.services.coaching_auth import require_coach
from app.services.coaching_db import SupabaseNotConfiguredError, get_coaching_supabase
from app.services.coaching_webhook_handlers import handle_stripe_event

_LOG = logging.getLogger(__name__)

router = APIRouter(prefix="/coaching", tags=["coaching-billing"])

# Handles that sell coaching as card-down free trial (charge after N days).
# Keep in sync with the Jesse apply modal copy on /jesse.
_CARD_DOWN_TRIAL_HANDLES = frozenset({"jesse"})
_CARD_DOWN_TRIAL_DAYS = 3


class CheckoutRequest(BaseModel):
    offer_id: str = Field(..., min_length=1)
    email: Optional[str] = Field(default=None, max_length=320)
    referral_code: Optional[str] = Field(default=None, max_length=24)
    community_invite_code: Optional[str] = Field(default=None, max_length=24)
    discount_code: Optional[str] = Field(default=None, max_length=24)


class CoachingCheckoutRequest(BaseModel):
    """Simple "Buy coaching" checkout — no offer catalog required. Identify the
    coach by handle (preferred) or coach_id.

    fitfo_username: set when the buyer already has a FitFo account. We resolve it
    to a profile and link the purchase automatically after payment (no claim
    code). Leave empty for new buyers — they get a claim code as before.

    phone / name: required for presale card-reserve so the webhook can create the
    waitlist lead only after the card is saved and queue the launch-day charge.
    """

    handle: Optional[str] = Field(default=None, max_length=64)
    coach_id: Optional[str] = Field(default=None, max_length=64)
    email: Optional[str] = Field(default=None, max_length=320)
    phone: Optional[str] = Field(default=None, max_length=32)
    name: Optional[str] = Field(default=None, max_length=200)
    fitfo_username: Optional[str] = Field(default=None, max_length=40)
    referral_code: Optional[str] = Field(default=None, max_length=24)
    community_invite_code: Optional[str] = Field(default=None, max_length=24)
    discount_code: Optional[str] = Field(default=None, max_length=24)
    audience_quiz: Optional[Dict[str, str]] = None
    # Optional catalog offer — when set, charge that tier instead of cheapest.
    offer_id: Optional[str] = Field(default=None, max_length=64)


def _resolve_checkout_discount(
    coach_id: str,
    raw_code: Optional[str],
    *,
    amount_cents: Optional[int] = None,
    currency: str = "usd",
) -> Optional[Dict[str, Any]]:
    if not raw_code or not str(raw_code).strip():
        return None
    from app.services import coaching_promo

    try:
        return coaching_promo.resolve_discount_for_checkout(
            coach_id,
            raw_code,
            amount_cents=amount_cents,
            currency=currency,
        )
    except ValueError as exc:
        detail = str(exc)
        status = 404 if detail == "discount_not_found" else 409
        raise HTTPException(status_code=status, detail=detail) from exc


def _discount_metadata(discount: Mapping[str, Any]) -> Dict[str, str]:
    meta: Dict[str, str] = {
        "discount_code": str(discount["code"]),
        "promo_code_id": str(discount["id"]),
    }
    coupon = (discount.get("stripe_coupon_id") or "").strip()
    if coupon:
        meta["discount_coupon_id"] = coupon
    if discount.get("discount_pct") is not None:
        meta["discount_pct"] = str(discount["discount_pct"])
    if discount.get("intro_price_cents") is not None:
        meta["intro_price_cents"] = str(discount["intro_price_cents"])
    if discount.get("intro_days") is not None:
        meta["intro_days"] = str(discount["intro_days"])
    return meta


def _first(result) -> Optional[Dict[str, Any]]:
    data = getattr(result, "data", None)
    if isinstance(data, list):
        return data[0] if data else None
    return data


def _presale_trial_end(coach: Dict[str, Any]) -> int:
    """Unix timestamp stored on the $1 deposit session for the monthly sub.

    Prefer ``launch_at`` when set. If missing or already past, return now — the
    webhook clears past ``trial_end`` and bills the $100/mo sub immediately after
    the deposit. Always returns a value so quiz/reserve checkouts (phone present)
    use deposit mode instead of charging the full month in Checkout.
    """
    raw = coach.get("launch_at")
    if raw:
        try:
            launch = datetime.fromisoformat(str(raw).replace("Z", "+00:00"))
            if launch.tzinfo is None:
                launch = launch.replace(tzinfo=timezone.utc)
            return int(launch.timestamp())
        except ValueError:
            _LOG.warning(
                "coach %s has unparseable launch_at: %r", coach.get("id"), raw
            )
    return int(datetime.now(timezone.utc).timestamp())


def _checkout_failure_detail(exc: Exception) -> str:
    """Turn a checkout exception into a debuggable client-facing detail.

    Stripe SDK errors carry an actionable `user_message`/message ("No such
    price", "Invalid API Key", account/capability issues). A missing `stripe`
    package surfaces as ImportError/ModuleNotFoundError. Relaying the reason
    (truncated) makes a 502 diagnosable from the network tab instead of an
    opaque "checkout_failed".
    """
    reason = (
        getattr(exc, "user_message", None)
        or getattr(exc, "_message", None)
        or str(exc)
        or exc.__class__.__name__
    )
    return f"checkout_failed: {reason[:240]}"


def _offer_interval_count(row: Mapping[str, Any]) -> int:
    meta = row.get("metadata") if isinstance(row.get("metadata"), dict) else {}
    raw = meta.get("billing_interval_count") if meta else None
    if raw is None:
        raw = row.get("billing_interval_count")
    try:
        return max(1, min(int(raw or 1), 36))
    except (TypeError, ValueError):
        return 1


def _offer_billing_fields(
    row: Mapping[str, Any],
) -> tuple[str, Optional[str], int]:
    """Map a catalog/draft row to offer_type, billing_interval, interval_count."""
    offer_type = str(row.get("offer_type") or "").strip().lower()
    if not offer_type:
        pricing = str(row.get("pricing_model") or "").lower()
        if pricing in ("one_time", "once", "bundle", "package"):
            offer_type = "one_time"
        else:
            offer_type = "subscription"
    if offer_type in ("one_time", "application"):
        return ("one_time" if offer_type == "one_time" else offer_type), None, 1
    interval = str(row.get("billing_interval") or "").strip().lower() or None
    if not interval:
        pricing = str(row.get("pricing_model") or "").lower()
        interval = "year" if pricing in ("yearly", "year") else "month"
    return "subscription", interval, _offer_interval_count(row)


def _catalog_coach_id(supa, coach_id: str) -> str:
    """Owner of the offer catalog for this storefront coach (community-aware)."""
    try:
        from app.services import coaching_public

        return coaching_public.catalog_coach_id_for(str(coach_id))
    except Exception:
        return str(coach_id)


def _offer_is_priced_active(row: Optional[Mapping[str, Any]]) -> bool:
    if not row:
        return False
    # Treat missing ``active`` as live — some rows predate the column default.
    if row.get("active") is False:
        return False
    try:
        return int(row.get("amount_cents") or 0) > 0
    except (TypeError, ValueError):
        return False


def _fetch_priced_offer_row(
    supa, catalog_coach_id: str, offer_ref: str
) -> Optional[Dict[str, Any]]:
    """Load a priced offer by UUID or slug for the catalog coach.

    Looks up by id globally first so community/mirrored pages still resolve when
    the route coach id and offer.coach_id differ slightly, then falls back to
    slug on the catalog coach.
    """
    cols_with_meta = (
        "id, coach_id, name, amount_cents, currency, active, offer_type, "
        "billing_interval, metadata"
    )
    cols_basic = (
        "id, coach_id, name, amount_cents, currency, active, offer_type, "
        "billing_interval"
    )

    def _select(cols: str, **eq: str) -> Optional[Dict[str, Any]]:
        try:
            q = supa.table("coaching_offers").select(cols)
            for k, v in eq.items():
                q = q.eq(k, v)
            return _first(q.limit(1).execute())
        except Exception:
            return None

    # 1) UUID / id — any coach, then authorize against catalog coach.
    for cols in (cols_with_meta, cols_basic):
        row = _select(cols, id=offer_ref)
        if not _offer_is_priced_active(row):
            continue
        offer_coach = str((row or {}).get("coach_id") or "")
        if not offer_coach or offer_coach == str(catalog_coach_id):
            return dict(row)  # type: ignore[arg-type]
        # Offer owned by community partner / owner of the same catalog.
        if _catalog_coach_id(supa, offer_coach) == str(catalog_coach_id):
            return dict(row)  # type: ignore[arg-type]
        if _catalog_coach_id(supa, catalog_coach_id) == offer_coach:
            return dict(row)  # type: ignore[arg-type]
        break

    # 2) Slug on the catalog coach.
    for cols in (cols_with_meta, cols_basic):
        row = _select(cols, slug=offer_ref, coach_id=str(catalog_coach_id))
        if _offer_is_priced_active(row):
            return dict(row)  # type: ignore[arg-type]

    # 3) Id + catalog coach (legacy path).
    for cols in (cols_with_meta, cols_basic):
        row = _select(cols, id=offer_ref, coach_id=str(catalog_coach_id))
        if _offer_is_priced_active(row):
            return dict(row)  # type: ignore[arg-type]
    return None


def _resolve_coaching_amount(
    supa, coach_id: str, *, offer_id: Optional[str] = None
) -> tuple[int, str, Optional[str], Optional[str], str, Optional[str], int]:
    """Price, currency, offer id, name, offer_type, billing_interval, interval_count.

    When ``offer_id`` is set, use that active offer for this coach's catalog
    (community partners share the owner's catalog). Otherwise prefer the cheapest
    priced offer, then onboarding draft, then platform default.
    """
    catalog_coach_id = _catalog_coach_id(supa, coach_id)
    offer_id_clean = (offer_id or "").strip()
    if offer_id_clean:
        row = _fetch_priced_offer_row(supa, catalog_coach_id, offer_id_clean)
        if row:
            offer_type, interval, interval_count = _offer_billing_fields(row)
            return (
                int(row["amount_cents"]),
                str(row.get("currency") or "usd").lower(),
                str(row["id"]),
                str(row.get("name") or "Coaching"),
                offer_type,
                interval,
                interval_count,
            )
        # Stale client offer ids (republish) must not block checkout — fall through
        # to the catalog default for this coach.
        _LOG.warning(
            "offer_id %s not found for catalog_coach=%s route_coach=%s; "
            "falling back to default priced offer",
            offer_id_clean,
            catalog_coach_id,
            coach_id,
        )

    try:
        rows = (
            supa.table("coaching_offers")
            .select(
                "id, name, amount_cents, currency, offer_type, billing_interval, metadata"
            )
            .eq("coach_id", catalog_coach_id)
            .eq("active", True)
            .gt("amount_cents", 0)
            .order("amount_cents", desc=False)
            .limit(1)
            .execute()
            .data
            or []
        )
        if rows:
            offer_type, interval, interval_count = _offer_billing_fields(rows[0])
            return (
                int(rows[0]["amount_cents"]),
                str(rows[0].get("currency") or "usd").lower(),
                str(rows[0]["id"]),
                str(rows[0].get("name") or "Coaching"),
                offer_type,
                interval,
                interval_count,
            )
    except Exception:
        try:
            rows = (
                supa.table("coaching_offers")
                .select(
                    "id, name, amount_cents, currency, offer_type, billing_interval"
                )
                .eq("coach_id", catalog_coach_id)
                .eq("active", True)
                .gt("amount_cents", 0)
                .order("amount_cents", desc=False)
                .limit(1)
                .execute()
                .data
                or []
            )
            if rows:
                offer_type, interval, interval_count = _offer_billing_fields(rows[0])
                return (
                    int(rows[0]["amount_cents"]),
                    str(rows[0].get("currency") or "usd").lower(),
                    str(rows[0]["id"]),
                    str(rows[0].get("name") or "Coaching"),
                    offer_type,
                    interval,
                    interval_count,
                )
        except Exception:
            pass

    try:
        ob = _first(
            supa.table("coaching_coach_onboarding")
            .select("offers, coach_offer")
            .eq("coach_id", catalog_coach_id)
            .limit(1)
            .execute()
        )
        drafts = []
        if ob:
            if isinstance(ob.get("offers"), list):
                drafts.extend([d for d in ob["offers"] if isinstance(d, dict)])
            if isinstance(ob.get("coach_offer"), dict):
                drafts.append(ob["coach_offer"])
        for d in drafts:
            cents = d.get("price_cents") or d.get("offer_price_cents")
            if cents and int(cents) > 0:
                offer_type, interval, interval_count = _offer_billing_fields(d)
                return (
                    int(cents),
                    str(d.get("currency") or "usd").lower(),
                    None,
                    str(d.get("name") or d.get("offer_name") or "Coaching"),
                    offer_type,
                    interval,
                    interval_count,
                )
    except Exception:
        pass

    return (
        stripe_billing.default_coaching_price_cents(),
        stripe_billing.default_coaching_currency(),
        None,
        None,
        "subscription",
        "month",
        1,
    )


@router.get("/billing/config")
def billing_config() -> Dict[str, Any]:
    """Public Stripe config for the embedded checkout UI."""
    pk = stripe_billing.publishable_key()
    if not stripe_billing.is_configured() or not pk:
        raise HTTPException(status_code=503, detail="billing_unavailable")
    mismatch = stripe_billing.key_mode_mismatch()
    if mismatch:
        raise HTTPException(status_code=503, detail=mismatch)
    return {"publishable_key": pk}


@router.get("/billing/diagnostics")
def billing_diagnostics() -> Dict[str, Any]:
    """Debug helper: reveals (without leaking secrets) what Stripe config the
    RUNNING server actually uses, so live/test and cross-account key mismatches
    are obvious. `account_id` is the account the SECRET key belongs to — the
    publishable key (shown by last4) must come from this SAME account, or
    Stripe.js fails with 'No such checkout.session'."""

    def _mask(key: Optional[str]) -> Optional[str]:
        if not key:
            return None
        return f"…{key[-4:]}"

    from app.services import commas_billing, payment_provider

    sk = stripe_billing.secret_key()
    pk = stripe_billing.publishable_key()
    whsec = stripe_billing.webhook_secret()
    return {
        "payment_provider": payment_provider.active_provider(),
        "commas": {
            "configured": commas_billing.is_configured(),
            "api_key_last4": _mask(commas_billing.api_key()),
            "api_base": commas_billing.api_base(),
            "webhook_secret_configured": bool(commas_billing.webhook_secret()),
            "webhook_secret_last4": _mask(commas_billing.webhook_secret()),
            "webhook_url": "https://api.fitfo.app/coaching/webhooks/commas",
        },
        "configured": stripe_billing.is_configured(),
        "secret_mode": stripe_billing._key_mode(sk),
        "publishable_mode": stripe_billing._key_mode(pk),
        "publishable_last4": _mask(pk),
        "secret_last4": _mask(sk),
        "webhook_secret_configured": bool(whsec),
        "webhook_secret_last4": _mask(whsec),
        "webhook_url": "https://api.fitfo.app/coaching/webhooks/stripe",
        "mode_mismatch": stripe_billing.key_mode_mismatch(),
        "stripe_account_id": stripe_billing.account_id(),
        "api_version": "2025-03-31.basil",
        "managed_payments": stripe_billing.managed_payments_enabled(),
        "managed_payments_tax_code": stripe_billing.managed_payments_tax_code(),
        "public_web_url": stripe_billing.public_web_url(),
    }


@router.post("/checkout")
def create_checkout(body: CheckoutRequest) -> Dict[str, str]:
    """Start embedded Stripe Checkout for a published offer.

    Funds go to the coach's Connect account when charges are enabled; otherwise
    FitFo's platform account. Returns a client_secret for EmbeddedCheckout.
    """
    if not stripe_billing.is_configured():
        raise HTTPException(status_code=503, detail="billing_unavailable")
    pk = stripe_billing.publishable_key()
    if not pk:
        raise HTTPException(status_code=503, detail="billing_unavailable")
    mismatch = stripe_billing.key_mode_mismatch()
    if mismatch:
        raise HTTPException(status_code=503, detail=mismatch)

    try:
        supa = get_coaching_supabase()
        offer = _first(
            supa.table("coaching_offers")
            .select(
                "id, coach_id, name, offer_type, amount_cents, currency, "
                "billing_interval, installment_count, requires_application, active"
            )
            .eq("id", body.offer_id)
            .limit(1)
            .execute()
        )
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    if offer is None or not offer.get("active"):
        raise HTTPException(status_code=404, detail="offer_not_found")

    # Application-gated offers don't go straight to checkout — the buyer applies,
    # the coach approves, and a single-use link is issued.
    if offer.get("offer_type") == "application" or offer.get("requires_application"):
        raise HTTPException(status_code=409, detail="offer_requires_application")

    if not offer.get("amount_cents"):
        raise HTTPException(status_code=409, detail="offer_has_no_price")

    coach_cols = (
        "id, handle, stripe_account_id, stripe_account_status, "
        "stripe_charges_enabled, platform_fee_bps"
    )
    try:
        coach = _first(
            supa.table("coaching_coaches")
            .select(coach_cols)
            .eq("id", offer["coach_id"])
            .limit(1)
            .execute()
        )
    except Exception as exc:  # noqa: BLE001 - Connect cols may be missing pre-migration
        msg = str(exc).lower()
        if "stripe_account" not in msg and "platform_fee" not in msg:
            raise
        coach = _first(
            supa.table("coaching_coaches")
            .select("id, handle")
            .eq("id", offer["coach_id"])
            .limit(1)
            .execute()
        )
    handle = (coach or {}).get("handle") or ""

    base = stripe_billing.public_web_url()
    return_url = f"{base}/{handle}/success?session_id={{CHECKOUT_SESSION_ID}}"
    cancel_url = f"{base}/{handle}?checkout=cancelled"

    discount = _resolve_checkout_discount(
        str(offer["coach_id"]),
        body.discount_code,
        amount_cents=int(offer.get("amount_cents") or 0) or None,
        currency=str(offer.get("currency") or "usd"),
    )
    meta: Dict[str, str] = {
        "coach_id": str(offer["coach_id"]),
        "offer_id": str(offer["id"]),
        "offer_type": str(offer["offer_type"]),
    }
    if body.referral_code and body.referral_code.strip():
        meta["referral_code"] = body.referral_code.strip().upper()
    if body.community_invite_code and body.community_invite_code.strip():
        meta["community_invite_code"] = body.community_invite_code.strip().upper()
    if discount:
        meta.update(_discount_metadata(discount))

    try:
        session = stripe_billing.create_checkout_session(
            offer=offer,
            customer_email=body.email,
            success_url=return_url,
            cancel_url=cancel_url,
            return_url=return_url,
            metadata=meta,
            embedded=True,
            discount_coupon_id=(
                str(discount["stripe_coupon_id"]) if discount else None
            ),
        )
    except stripe_billing.StripeNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except Exception as exc:
        _LOG.exception("checkout session creation failed: %s", exc)
        raise HTTPException(
            status_code=502, detail=_checkout_failure_detail(exc)
        ) from exc

    return {
        "session_id": session["id"],
        "client_secret": session["client_secret"],
        "publishable_key": pk,
    }


@router.post("/checkout/coaching")
def create_coaching_checkout(body: CoachingCheckoutRequest) -> Dict[str, str]:
    """Start embedded Stripe Checkout for the flat "Buy coaching" purchase.

    Recurring monthly subscription. Routes to the coach's Connect account when
    ready; otherwise FitFo platform. Webhook links the buyer / mints a claim
    code and records the subscription for cancel/resume.
    """
    if not stripe_billing.is_configured():
        raise HTTPException(status_code=503, detail="billing_unavailable")
    pk = stripe_billing.publishable_key()
    if not pk:
        raise HTTPException(status_code=503, detail="billing_unavailable")
    mismatch = stripe_billing.key_mode_mismatch()
    if mismatch:
        raise HTTPException(status_code=503, detail=mismatch)
    if not body.handle and not body.coach_id:
        raise HTTPException(status_code=422, detail="coach_required")

    try:
        supa = get_coaching_supabase()
        coach = None
        for cols in (
            "id, handle, brand_name, name, active, presale_enabled, launch_at, "
            "stripe_account_id, stripe_account_status, stripe_charges_enabled, "
            "platform_fee_bps",
            "id, handle, brand_name, name, active, presale_enabled, launch_at",
        ):
            try:
                q = supa.table("coaching_coaches").select(cols)
                if body.coach_id:
                    q = q.eq("id", body.coach_id)
                else:
                    q = q.eq("handle", (body.handle or "").strip().lower())
                coach = _first(q.eq("active", True).limit(1).execute())
                break
            except Exception:
                if "stripe_account" not in cols:
                    raise
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    if coach is None:
        raise HTTPException(status_code=404, detail="coach_not_found")

    cleaned_email = (body.email or "").strip().lower()
    if not cleaned_email or "@" not in cleaned_email:
        raise HTTPException(status_code=422, detail="email_required")

    # Community partners mirror the owner's catalog — bill + attribute under the
    # catalog owner so offer_id from the sales page resolves and leads pool.
    route_coach_id = str(coach["id"])
    route_handle = (body.handle or coach.get("handle") or "").strip().lower()
    billing_coach_id = _catalog_coach_id(supa, route_coach_id)
    if billing_coach_id != route_coach_id:
        try:
            owner_row = _first(
                supa.table("coaching_coaches")
                .select(
                    "id, handle, brand_name, name, active, presale_enabled, launch_at"
                )
                .eq("id", billing_coach_id)
                .eq("active", True)
                .limit(1)
                .execute()
            )
            if owner_row:
                # Keep route handle for success/cancel URLs; bill as the owner.
                coach = {
                    **coach,
                    **owner_row,
                    "id": billing_coach_id,
                    "handle": route_handle or owner_row.get("handle"),
                }
        except Exception:
            pass

    (
        amount_cents,
        currency,
        catalog_offer_id,
        offer_name,
        charge_offer_type,
        billing_interval,
        billing_interval_count,
    ) = _resolve_coaching_amount(supa, billing_coach_id, offer_id=body.offer_id)
    if amount_cents <= 0:
        raise HTTPException(status_code=409, detail="coaching_price_unavailable")

    # If the buyer says they already have a FitFo account, resolve their
    # @username now so we can fail fast (before they pay) and stash the profile
    # id in metadata for the webhook to auto-link the purchase.
    metadata: Dict[str, Any] = {
        "coach_id": billing_coach_id,
        "offer_type": "coaching",
        "buyer_email": cleaned_email,
        "charge_offer_type": charge_offer_type,
    }
    if route_coach_id != billing_coach_id:
        metadata["route_coach_id"] = route_coach_id
        if body.handle:
            metadata["route_handle"] = (body.handle or "").strip().lower()
    if catalog_offer_id:
        metadata["offer_id"] = catalog_offer_id
    if body.referral_code and body.referral_code.strip():
        metadata["referral_code"] = body.referral_code.strip().upper()
    if body.community_invite_code and body.community_invite_code.strip():
        metadata["community_invite_code"] = body.community_invite_code.strip().upper()

    discount = _resolve_checkout_discount(
        str(coach["id"]),
        body.discount_code,
        amount_cents=amount_cents,
        currency=currency,
    )
    if discount:
        metadata.update(_discount_metadata(discount))

    cleaned_phone = (body.phone or "").strip()
    cleaned_name = (body.name or "").strip()
    if cleaned_phone:
        metadata["phone"] = cleaned_phone
    if cleaned_name:
        metadata["name"] = cleaned_name
    if body.audience_quiz:
        # Stripe metadata values must be strings (≤500 chars). Quiz is tiny.
        metadata["audience_quiz"] = json.dumps(
            {str(k): str(v) for k, v in body.audience_quiz.items() if v},
            separators=(",", ":"),
        )[:500]

    # Quiz funnel (name + phone + audience quiz): charge the full monthly
    # subscription today — except handles in `_CARD_DOWN_TRIAL_HANDLES` (Jesse),
    # which collect a card and start a short Stripe free trial first.
    # Intro-week promos ($X first invoice) still use mode=subscription so Stripe
    # always saves a reusable payment_method on the customer. $0 intros use a
    # Stripe free trial (trial_period_days) — card down today, charge after N days.
    trial_end: Optional[int] = None
    deposit_cents = 0
    trial_period_days: Optional[int] = None
    # True only for the trial+percent combo row (coaching_promo.create_discount_link /
    # resolve_discount_for_checkout): a free trial that still needs its coupon
    # applied once the trial ends, unlike the $0-intro case below where the
    # trial IS the whole discount and there is nothing left to apply on top.
    trial_with_coupon = False
    if (
        discount
        and discount.get("intro_price_cents") is not None
        and int(discount["intro_price_cents"]) == 0
    ):
        trial_period_days = int(discount.get("intro_days") or 7)
    elif (
        discount
        and discount.get("intro_price_cents") is None
        and discount.get("intro_days") is not None
        and discount.get("discount_pct") is not None
    ):
        # Trial + first-month-percent combo (drip TRY25 tier and any
        # coach-storefront row shaped the same way): trial_period_days reaches
        # Checkout here, and the discount_coupon_id below is no longer
        # suppressed for this case so the coupon still lands on the first
        # real invoice after the trial ends.
        trial_period_days = int(discount["intro_days"])
        trial_with_coupon = True
    elif route_handle in _CARD_DOWN_TRIAL_HANDLES:
        # Jesse apply / storefront: $0 today, card required, first charge after trial.
        trial_period_days = _CARD_DOWN_TRIAL_DAYS
        metadata["card_down_trial_days"] = str(_CARD_DOWN_TRIAL_DAYS)
    if len(cleaned_phone) >= 7:
        # Prefer the coach handle so admin funnels attribute checkout/trial
        # events to the creator landing (not a generic "storefront" bucket).
        metadata["source"] = (route_handle or "").strip() or "storefront"
        metadata["creator_slug"] = metadata["source"]
        if coach.get("launch_at"):
            metadata["launch_at"] = str(coach.get("launch_at"))

    if body.fitfo_username:
        from app.services.supabase_db import get_profile_by_username

        prof = get_profile_by_username(body.fitfo_username)
        if not prof:
            raise HTTPException(status_code=404, detail="fitfo_username_not_found")
        metadata["fitfo_profile_id"] = str(prof["id"])
        if prof.get("username"):
            metadata["fitfo_username"] = str(prof["username"])

    handle = route_handle or (coach.get("handle") or "")
    # Stripe Checkout line item — plan title only (no coach/brand name).
    from app.services.coaching_publish import sanitize_offer_display_name

    product_name = sanitize_offer_display_name(offer_name)
    base = stripe_billing.public_web_url()
    return_url = f"{base}/{handle}/success?session_id={{CHECKOUT_SESSION_ID}}"
    cancel_url = f"{base}/{handle}?checkout=cancelled"

    try:
        # Bundles (one_time) charge once. Monthly plans create a subscription so
        # the webhook can stamp stripe_subscription_id for cancel/resume.
        session = stripe_billing.create_checkout_session(
            offer={
                "offer_type": charge_offer_type,
                "billing_interval": billing_interval,
                "billing_interval_count": billing_interval_count,
                "amount_cents": amount_cents,
                "currency": currency,
                "name": product_name,
            },
            customer_email=cleaned_email,
            success_url=return_url,
            cancel_url=cancel_url,
            return_url=return_url,
            metadata=metadata,
            embedded=True,
            trial_end=trial_end,
            trial_period_days=trial_period_days,
            deposit_cents=deposit_cents if trial_end is not None else None,
            # Live sale: apply coupon on Checkout. Free trials and presale
            # reserves skip the coupon (trial already $0 / coupon applied
            # later) — EXCEPT the trial+percent combo (trial_with_coupon),
            # which needs both: the trial covers day 0, and the coupon must
            # still land on the first real invoice once the trial ends.
            discount_coupon_id=(
                str(discount["stripe_coupon_id"])
                if (
                    discount
                    and trial_end is None
                    and (trial_period_days is None or trial_with_coupon)
                    and discount.get("stripe_coupon_id")
                )
                else None
            ),
        )
    except stripe_billing.StripeNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except Exception as exc:
        _LOG.exception("coaching checkout session creation failed: %s", exc)
        raise HTTPException(
            status_code=502, detail=_checkout_failure_detail(exc)
        ) from exc

    return {
        "session_id": session["id"],
        "client_secret": session["client_secret"],
        "publishable_key": pk,
    }


def _lookup_entitlement_by_session(session_id: str) -> Optional[Dict[str, Any]]:
    from app.services import coaching_client

    try:
        return coaching_client.get_entitlement_by_session(session_id)
    except SupabaseNotConfiguredError:
        raise
    except Exception as exc:  # noqa: BLE001 - never fail the poll on lookup errors
        _LOG.warning("entitlement lookup failed (%s): %s", session_id, exc)
        return None


def _entitlement_status_response(
    ent: Dict[str, Any],
    session: Optional[Dict[str, Any]],
    meta: Dict[str, Any],
) -> Dict[str, Any]:
    from app.services.coaching_webhook_handlers import ensure_purchase_access_email

    if ent.get("status") == "reserved":
        deposit_raw = meta.get("deposit_cents")
        try:
            deposit_cents = int(deposit_raw) if deposit_raw is not None else 0
        except (TypeError, ValueError):
            deposit_cents = 0
        out: Dict[str, Any] = {
            "ready": True,
            "reserved": True,
            "launch_at": meta.get("launch_at"),
        }
        if deposit_cents > 0:
            out["deposit_cents"] = deposit_cents
        coach_id = str(ent.get("coach_id") or meta.get("coach_id") or "").strip()
        phone = str(meta.get("phone") or ent.get("buyer_phone") or "").strip()
        email = str(ent.get("email") or "").strip()
        if coach_id:
            try:
                from app.services.coaching_presale_access import access_code_for_lead_identity

                code = access_code_for_lead_identity(
                    coach_id=coach_id,
                    phone=phone or None,
                    email=email or None,
                )
                if code:
                    out["community_access_code"] = code
            except Exception:
                _LOG.warning(
                    "checkout status: presale access code lookup failed coach=%s",
                    coach_id,
                    exc_info=True,
                )
        return out

    if ent.get("claim_code"):
        if session is not None:
            try:
                ensure_purchase_access_email(session, ent)
            except Exception as exc:  # noqa: BLE001
                _LOG.warning(
                    "success-page access email failed (%s): %s",
                    session.get("id"),
                    exc,
                )
        return {
            "ready": True,
            "claim_code": ent["claim_code"],
            "claimed": bool(ent.get("claimed_at")),
            "linked": bool(ent.get("profile_id")),
        }
    return {"ready": False}


def _attempt_checkout_fulfillment(
    session_id: str,
    session: Optional[Dict[str, Any]],
) -> Optional[Dict[str, Any]]:
    from app.services.coaching_webhook_handlers import (
        ensure_presale_reserve_subscription,
        fulfill_checkout_session,
    )

    if session is None:
        return _lookup_entitlement_by_session(session_id)
    try:
        fulfill_checkout_session(session)
    except Exception as exc:  # noqa: BLE001
        _LOG.warning(
            "synchronous checkout fulfillment failed (%s): %s", session_id, exc
        )
    ent = _lookup_entitlement_by_session(session_id)
    # Repair: card saved but launch subscription missing → Stripe would never charge.
    meta = (session.get("metadata") or {}) if session else {}
    if (
        str(meta.get("reserve")) == "true"
        and ent is not None
        and not ent.get("stripe_subscription_id")
    ):
        sub_id = ensure_presale_reserve_subscription(session)
        if sub_id:
            try:
                get_coaching_supabase().table("coaching_entitlements").update(
                    {"stripe_subscription_id": sub_id}
                ).eq("id", ent["id"]).execute()
            except Exception as exc:  # noqa: BLE001
                _LOG.warning(
                    "could not stamp launch subscription on entitlement %s: %s",
                    ent.get("id"),
                    exc,
                )
            ent = _lookup_entitlement_by_session(session_id) or ent
    return ent


def _lookup_2on1_access_code_by_phone(phone: str) -> Optional[str]:
    """Best-effort access code lookup after a 2:1 launch checkout settles."""
    from app.services.coaching_2on1_inbound import query_presale_leads_by_phone

    cleaned = (phone or "").strip()
    if len(cleaned) < 7:
        return None
    try:
        rows = query_presale_leads_by_phone(
            cleaned, "community_access_code", limit=1
        )
    except Exception:
        return None
    if not rows:
        return None
    code = (rows[0].get("community_access_code") or "").strip()
    return code or None


def _lookup_2on1_access_code_by_ref(ref: str) -> Optional[str]:
    """Access code for a Commas checkout, keyed by the correlation ref we stamp.

    The Commas webhook fulfillment stores the ref in the provider-neutral
    stripe_checkout_session_id column, so the success page can resolve the
    minted community access code without a Stripe session id.
    """
    cleaned = (ref or "").strip()
    if not cleaned:
        return None
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_2on1_presale_leads")
            .select("community_access_code")
            .eq("stripe_checkout_session_id", cleaned)
            .limit(1)
            .execute()
            .data
            or []
        )
    except Exception:  # noqa: BLE001 - never fail the poll on lookup errors
        return None
    if not rows:
        return None
    code = (rows[0].get("community_access_code") or "").strip()
    return code or None


def _checkout_status_payload(session_id: str) -> Dict[str, Any]:
    """Resolve success-page state. Never raises — callers map errors to HTTP."""
    # Commas (Fanbasis) checkouts carry a `cmref_...` correlation ref instead of
    # a Stripe `cs_...` session id. Fulfillment is webhook-driven; here we just
    # report whether the minted access code has landed yet.
    if session_id.startswith("cmref_"):
        code = _lookup_2on1_access_code_by_ref(session_id)
        if code:
            return {"ready": True, "paid": True, "access_code": code}
        return {"ready": False}

    ent = _lookup_entitlement_by_session(session_id)
    session = stripe_billing.retrieve_checkout_session(session_id)
    meta = stripe_billing.checkout_session_metadata(session)

    # 2:1 live checkout — stamp paid + mint the community access code.
    if session is not None and str(meta.get("2on1_launch")) == "true":
        if stripe_billing.checkout_session_settled(session):
            try:
                from app.services import coaching_public

                coaching_public.fulfill_2on1_launch_paid(session)
            except Exception as exc:  # noqa: BLE001
                _LOG.warning(
                    "2on1 launch fulfill failed (%s): %s", session_id, exc
                )
            phone = (meta.get("phone") or "").strip()
            return {
                "ready": True,
                "paid": True,
                "access_code": _lookup_2on1_access_code_by_phone(phone),
            }
        return {"ready": False}

    # 2:1 presale: cancel the hold subscription and stamp the lead (idempotent).
    if session is not None and str(meta.get("2on1_presale")) == "true":
        if stripe_billing.checkout_session_settled(session):
            try:
                from app.services import coaching_public

                coaching_public.fulfill_2on1_presale_card_saved(session)
            except Exception as exc:  # noqa: BLE001
                _LOG.warning(
                    "2on1 presale fulfill failed (%s): %s", session_id, exc
                )
            return {
                "ready": True,
                "presale": True,
                "launch_at": meta.get("launch_at"),
            }
        return {"ready": False}

    # Fallback fulfillment: record/link the purchase synchronously so the buyer is
    # recorded even if Stripe's webhook is delayed or undelivered. Idempotent with
    # the webhook; also retries a previously-created but unlinked entitlement.
    if session is not None and stripe_billing.checkout_session_settled(session):
        needs_fulfill = (
            ent is None
            or not ent.get("claim_code")
            or (
                not ent.get("profile_id")
                and bool(meta.get("fitfo_profile_id") or meta.get("fitfo_username"))
            )
        )
        if needs_fulfill:
            ent = _attempt_checkout_fulfillment(session_id, session) or ent

    if ent is not None and (ent.get("claim_code") or ent.get("status") == "reserved"):
        return _entitlement_status_response(ent, session, meta)

    # No usable entitlement row yet. For a presale reservation, confirm straight
    # from Stripe so the page resolves even if the DB write is failing — the card
    # is saved and the launch-day charge / webhook will reconcile the row.
    if session is not None and str(meta.get("reserve")) == "true":
        if stripe_billing.checkout_session_settled(session):
            return _entitlement_status_response(
                {"status": "reserved"},
                session,
                meta,
            )

    # Stripe says the buyer paid but entitlement is still missing — one more
    # fulfill + email attempt before we tell the buyer we'll email them.
    if session is not None and stripe_billing.checkout_session_settled(session):
        ent = _attempt_checkout_fulfillment(session_id, session) or ent
        if ent is not None and (ent.get("claim_code") or ent.get("status") == "reserved"):
            return _entitlement_status_response(ent, session, meta)
        return {"ready": True, "paid": True}

    return {"ready": False}


@router.get("/checkout/status")
def checkout_status(session_id: str) -> Dict[str, Any]:
    """Post-checkout poll for the success page.

    Returns a terminal state as soon as the purchase can be confirmed — from the
    recorded entitlement (webhook / synchronous fulfillment) OR, failing that,
    directly from the Stripe Checkout Session, which is the source of truth for
    "card saved / paid". The Stripe-truth fallback means the success page never
    hangs on a delayed/misconfigured webhook or a transient entitlement-write
    failure (e.g. a schema migration still rolling out).

    This endpoint must never 500: the browser success page polls it every second
    and a hard failure surfaces as a CORS error (no ACAO header on 5xx).
    """
    if not (session_id or "").strip():
        return {"ready": False}
    try:
        return _checkout_status_payload(session_id.strip())
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        _LOG.exception("checkout status failed (%s): %s", session_id, exc)
        return {"ready": False}


@router.post("/checkout/send-access-email")
def send_access_email(session_id: str = Query(...)) -> Dict[str, Any]:
    """Success-page fallback: fulfill if needed, email access code, return code."""
    if not (session_id or "").strip():
        return {"ok": True, "ready": False}

    session_id = session_id.strip()
    try:
        return _send_access_email_payload(session_id)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except HTTPException:
        raise
    except Exception as exc:  # noqa: BLE001
        _LOG.exception("send-access-email failed (%s): %s", session_id, exc)
        return {"ok": True, "ready": False}


def _send_access_email_payload(session_id: str) -> Dict[str, Any]:
    from app.services import coaching_public

    session = stripe_billing.retrieve_checkout_session(session_id)
    if session is None:
        raise HTTPException(status_code=404, detail="session_not_found")

    meta = stripe_billing.checkout_session_metadata(session)
    if not stripe_billing.checkout_session_settled(session):
        return {"ok": True, "ready": False}

    if str(meta.get("2on1_presale")) == "true":
        try:
            coaching_public.fulfill_2on1_presale_card_saved(session)
        except Exception as exc:  # noqa: BLE001
            _LOG.warning("2on1 presale fulfill failed (%s): %s", session_id, exc)
        return {
            "ok": True,
            "ready": True,
            "presale": True,
            "launch_at": meta.get("launch_at"),
        }

    if str(meta.get("2on1_launch")) == "true":
        try:
            coaching_public.fulfill_2on1_launch_paid(session)
        except Exception as exc:  # noqa: BLE001
            _LOG.warning("2on1 launch fulfill failed (%s): %s", session_id, exc)
        phone = (meta.get("phone") or "").strip()
        return {
            "ok": True,
            "ready": True,
            "paid": True,
            "access_code": _lookup_2on1_access_code_by_phone(phone),
        }

    ent = _attempt_checkout_fulfillment(session_id, session)
    if ent is not None and (ent.get("claim_code") or ent.get("status") == "reserved"):
        payload = _entitlement_status_response(ent, session, meta)
        return {"ok": True, **payload}

    return {"ok": True, "ready": False}


@router.post("/me/billing/publish")
def publish_my_offers(coach: Dict[str, Any] = Depends(require_coach)) -> Dict[str, Any]:
    """Commit the coach/community's onboarding drafts into its shared catalog."""
    try:
        from app.services import coaching_public

        supa = get_coaching_supabase()
        catalog_coach_id = coaching_public.catalog_coach_id_for(str(coach["id"]))
        onboarding = _first(
            supa
            .table("coaching_coach_onboarding")
            .select("offers, coach_offer, publish_status")
            .eq("coach_id", catalog_coach_id)
            .limit(1)
            .execute()
        )
        onboarding = coaching_public.latest_community_pricing_onboarding(
            str(coach["id"]),
            supa=supa,
            fallback=onboarding,
            synchronize=True,
        )
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    if onboarding is None:
        raise HTTPException(status_code=404, detail="onboarding_not_found")

    published = coaching_publish.publish_coach_offers(
        coach_id=catalog_coach_id,
        onboarding=onboarding,
    )
    return {"offers": published, "count": len(published)}


def _billing_status_payload(coach: Mapping[str, Any]) -> Dict[str, Any]:
    acct = str(coach.get("stripe_account_id") or "").strip() or None
    status = str(coach.get("stripe_account_status") or "none")
    charges = bool(coach.get("stripe_charges_enabled"))
    payouts = bool(coach.get("stripe_payouts_enabled"))
    # Charges always run on FitFo's platform account (escrow model). "Ready"
    # means the Express account can RECEIVE the post-escrow transfers.
    ready = bool(acct and payouts)
    return {
        "stripe_account_id": acct,
        "stripe_account_status": status if acct else "none",
        "stripe_charges_enabled": charges,
        "stripe_payouts_enabled": payouts,
        "connected": bool(acct),
        "ready": ready,
        "payouts_via": "connect" if ready else "platform",
    }


def _load_coach_billing_row(coach_id: str) -> Dict[str, Any]:
    cols = (
        "id, email, handle, stripe_account_id, stripe_account_status, "
        "stripe_charges_enabled, stripe_payouts_enabled, platform_fee_bps"
    )
    try:
        row = _first(
            get_coaching_supabase()
            .table("coaching_coaches")
            .select(cols)
            .eq("id", coach_id)
            .limit(1)
            .execute()
        )
    except Exception as exc:  # noqa: BLE001
        msg = str(exc).lower()
        if "stripe_account" not in msg and "platform_fee" not in msg:
            raise
        row = _first(
            get_coaching_supabase()
            .table("coaching_coaches")
            .select("id, email, handle")
            .eq("id", coach_id)
            .limit(1)
            .execute()
        )
    if not row:
        raise LookupError("coach_not_found")
    return row


def _sync_connect_status(coach_id: str, account_id: str) -> Dict[str, Any]:
    status = stripe_billing.get_account_status(account_id)
    patch = {
        **status,
        "stripe_account_id": account_id,
    }
    get_coaching_supabase().table("coaching_coaches").update(patch).eq(
        "id", coach_id
    ).execute()
    return {**_load_coach_billing_row(coach_id), **patch}


@router.get("/me/billing")
def get_my_billing(coach: Dict[str, Any] = Depends(require_coach)) -> Dict[str, Any]:
    """Stripe Connect payout status for the signed-in coach."""
    if not stripe_billing.is_configured():
        raise HTTPException(status_code=503, detail="billing_unavailable")
    try:
        row = _load_coach_billing_row(str(coach["id"]))
    except LookupError:
        raise HTTPException(status_code=404, detail="coach_not_found")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    acct = str(row.get("stripe_account_id") or "").strip()
    if acct:
        try:
            row = _sync_connect_status(str(coach["id"]), acct)
        except Exception as exc:  # noqa: BLE001
            _LOG.warning("connect status refresh failed coach=%s: %s", coach["id"], exc)
    return _billing_status_payload(row)


@router.post("/me/billing/connect")
def start_my_billing_connect(
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Create (or resume) Stripe Connect Express onboarding for this coach."""
    if not stripe_billing.is_configured():
        raise HTTPException(status_code=503, detail="billing_unavailable")
    try:
        row = _load_coach_billing_row(str(coach["id"]))
    except LookupError:
        raise HTTPException(status_code=404, detail="coach_not_found")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    acct = str(row.get("stripe_account_id") or "").strip()
    try:
        if not acct:
            acct = stripe_billing.create_connect_account(
                email=str(row.get("email") or coach.get("email") or ""),
                coach_id=str(coach["id"]),
            )
            get_coaching_supabase().table("coaching_coaches").update(
                {
                    "stripe_account_id": acct,
                    "stripe_account_status": "pending",
                    "stripe_charges_enabled": False,
                    "stripe_payouts_enabled": False,
                }
            ).eq("id", coach["id"]).execute()
        url = stripe_billing.create_account_link(
            account_id=acct,
            handle=str(row.get("handle") or coach.get("handle") or ""),
        )
    except stripe_billing.StripeNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        _LOG.exception("connect onboarding failed coach=%s", coach.get("id"))
        raise HTTPException(
            status_code=502, detail=f"Could not start Stripe Connect: {exc}"
        ) from exc
    return {"url": url, "stripe_account_id": acct}


@router.post("/me/billing/connect/refresh")
def refresh_my_billing_connect(
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Mint a fresh Connect onboarding link when the previous one expired."""
    return start_my_billing_connect(coach)


@router.post("/webhooks/stripe")
async def stripe_webhook(request: Request) -> Dict[str, bool]:
    """Stripe webhook (platform account) — idempotent entitlement sync."""
    if not stripe_billing.is_configured():
        raise HTTPException(status_code=503, detail="billing_unavailable")

    payload = await request.body()
    signature = request.headers.get("stripe-signature") or ""
    try:
        event = stripe_billing.construct_event(payload, signature)
    except stripe_billing.StripeNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        _LOG.warning("stripe webhook signature failed: %s", exc)
        raise HTTPException(status_code=400, detail="invalid_signature") from exc

    try:
        handle_stripe_event(event)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        _LOG.exception("stripe webhook handler failed: %s", exc)
        raise HTTPException(status_code=500, detail="webhook_failed") from exc

    return {"ok": True}


@router.post("/webhooks/commas")
async def commas_webhook(request: Request) -> Dict[str, bool]:
    """Commas (Fanbasis) webhook — idempotent 2:1 fulfillment when live."""
    from app.services import commas_billing
    from app.services.commas_webhook_handlers import handle_commas_event

    if not commas_billing.is_configured():
        raise HTTPException(status_code=503, detail="billing_unavailable")

    payload = await request.body()
    # Commas signs with HMAC-SHA256 in `x-webhook-signature` (per apidocs.fan);
    # the legacy header names are kept as fallbacks just in case.
    signature = (
        request.headers.get("x-webhook-signature")
        or request.headers.get("x-fanbasis-signature")
        or request.headers.get("x-commas-signature")
        or request.headers.get("commas-signature")
        or ""
    )
    try:
        event = commas_billing.construct_event(payload, signature)
    except commas_billing.CommasError as exc:
        _LOG.warning("commas webhook rejected: %s", exc)
        raise HTTPException(status_code=400, detail="invalid_signature") from exc

    try:
        handle_commas_event(event)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        _LOG.exception("commas webhook handler failed: %s", exc)
        raise HTTPException(status_code=500, detail="webhook_failed") from exc

    return {"ok": True}
