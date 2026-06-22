"""Coaching billing — public checkout for web-side sales.

Powers the Buy CTAs on fitfo.app/<handle>. Creates an embedded Stripe Checkout
Session on FitFo's OWN (platform) Stripe account, so all funds land in the FitFo
balance. The buyer pays inside FitFo's own UI (ui_mode=embedded). The resulting
entitlement is granted later by the webhook, never here — this router only
starts checkout.
"""

from __future__ import annotations

import logging
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from app.services import coaching_publish, stripe_billing
from app.services.coaching_auth import require_coach
from app.services.coaching_db import SupabaseNotConfiguredError, get_coaching_supabase
from app.services.coaching_webhook_handlers import handle_stripe_event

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


@router.get("/billing/config")
def billing_config() -> Dict[str, Any]:
    """Public Stripe config for the embedded checkout UI."""
    pk = stripe_billing.publishable_key()
    if not stripe_billing.is_configured() or not pk:
        raise HTTPException(status_code=503, detail="billing_unavailable")
    return {"publishable_key": pk}


@router.post("/checkout")
def create_checkout(body: CheckoutRequest) -> Dict[str, str]:
    """Start embedded Stripe Checkout for a published offer.

    Charges on the FitFo platform account, so the coach does not need a connected
    Stripe account for the sale to go through. Returns a client_secret the web UI
    mounts with Stripe's EmbeddedCheckout.
    """
    if not stripe_billing.is_configured():
        raise HTTPException(status_code=503, detail="billing_unavailable")
    pk = stripe_billing.publishable_key()
    if not pk:
        raise HTTPException(status_code=503, detail="billing_unavailable")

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

    try:
        session = stripe_billing.create_checkout_session(
            offer=offer,
            customer_email=body.email,
            success_url=return_url,
            cancel_url=cancel_url,
            return_url=return_url,
            metadata={
                "coach_id": str(offer["coach_id"]),
                "offer_id": str(offer["id"]),
                "offer_type": str(offer["offer_type"]),
            },
            embedded=True,
        )
    except stripe_billing.StripeNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except Exception as exc:  # surface Stripe errors as 502 without leaking internals
        _LOG.exception("checkout session creation failed: %s", exc)
        raise HTTPException(status_code=502, detail="checkout_failed") from exc

    return {
        "session_id": session["id"],
        "client_secret": session["client_secret"],
        "publishable_key": pk,
    }


@router.get("/checkout/status")
def checkout_status(session_id: str) -> Dict[str, Any]:
    """Post-checkout poll for the success page: returns the claim code once the
    webhook has recorded the paid entitlement."""
    from app.services import coaching_client

    try:
        ent = coaching_client.get_entitlement_by_session(session_id)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    if ent is None or not ent.get("claim_code"):
        # Webhook may not have landed yet; tell the client to keep polling.
        return {"ready": False}
    return {
        "ready": True,
        "claim_code": ent["claim_code"],
        "claimed": bool(ent.get("claimed_at")),
    }


@router.post("/me/billing/publish")
def publish_my_offers(coach: Dict[str, Any] = Depends(require_coach)) -> Dict[str, Any]:
    """Commit the coach's onboarding draft offers into the billable catalog."""
    try:
        onboarding = _first(
            get_coaching_supabase()
            .table("coaching_coach_onboarding")
            .select("offers, coach_offer, publish_status")
            .eq("coach_id", coach["id"])
            .limit(1)
            .execute()
        )
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    if onboarding is None:
        raise HTTPException(status_code=404, detail="onboarding_not_found")

    published = coaching_publish.publish_coach_offers(
        coach_id=str(coach["id"]),
        onboarding=onboarding,
    )
    return {"offers": published, "count": len(published)}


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
