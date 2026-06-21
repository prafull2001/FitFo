"""Coaching billing — public checkout for web-side sales.

Powers the Buy CTAs on fitfo.app/<handle>. Creates a Stripe Checkout Session on
the coach's connected account (direct charge + FitFo application_fee). The
resulting entitlement is granted later by the webhook (coaching_webhooks.py),
never here — this router only starts checkout.

Connect onboarding endpoints (coach-authenticated) live alongside checkout but
are added in Slice 2b.
"""

from __future__ import annotations

import logging
from typing import Any, Dict, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.services import stripe_billing
from app.services.coaching_db import SupabaseNotConfiguredError, get_coaching_supabase

_LOG = logging.getLogger(__name__)

router = APIRouter(prefix="/coaching", tags=["coaching-billing"])


class CheckoutRequest(BaseModel):
    offer_id: str = Field(..., min_length=1)
    email: Optional[str] = Field(default=None, max_length=320)


def _first(result) -> Optional[Dict[str, Any]]:
    data = getattr(result, "data", None)
    if isinstance(data, list):
        return data[0] if data else None
    return data


@router.post("/checkout")
def create_checkout(body: CheckoutRequest) -> Dict[str, str]:
    """Start Stripe Checkout for a published offer. Returns {url} to redirect to."""
    if not stripe_billing.is_configured():
        raise HTTPException(status_code=503, detail="billing_unavailable")

    try:
        supa = get_coaching_supabase()
        offer = _first(
            supa.table("coaching_offers")
            .select(
                "id, coach_id, name, offer_type, amount_cents, currency, "
                "billing_interval, installment_count, requires_application, "
                "stripe_price_id, active"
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
    # the coach approves, and a single-use link is issued (Slice 3 application flow).
    if offer.get("offer_type") == "application" or offer.get("requires_application"):
        raise HTTPException(status_code=409, detail="offer_requires_application")

    if not offer.get("stripe_price_id"):
        raise HTTPException(status_code=409, detail="offer_not_published")

    coach = _first(
        supa.table("coaching_coaches")
        .select("id, handle, stripe_account_id, stripe_charges_enabled, platform_fee_bps")
        .eq("id", offer["coach_id"])
        .limit(1)
        .execute()
    )
    if coach is None or not coach.get("stripe_account_id"):
        raise HTTPException(status_code=409, detail="coach_not_connected")
    if not coach.get("stripe_charges_enabled"):
        raise HTTPException(status_code=409, detail="coach_charges_disabled")

    base = stripe_billing.public_web_url()
    handle = coach.get("handle") or ""
    success_url = f"{base}/{handle}/success?session_id={{CHECKOUT_SESSION_ID}}"
    cancel_url = f"{base}/{handle}?checkout=cancelled"

    try:
        session = stripe_billing.create_checkout_session(
            account_id=coach["stripe_account_id"],
            platform_fee_bps=int(coach.get("platform_fee_bps") or 1500),
            offer=offer,
            customer_email=body.email,
            success_url=success_url,
            cancel_url=cancel_url,
            metadata={
                "coach_id": str(coach["id"]),
                "offer_id": str(offer["id"]),
                "offer_type": str(offer["offer_type"]),
            },
        )
    except stripe_billing.StripeNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # surface Stripe errors as 502 without leaking internals
        _LOG.exception("checkout session creation failed: %s", exc)
        raise HTTPException(status_code=502, detail="checkout_failed") from exc

    return {"url": session["url"], "session_id": session["id"]}
