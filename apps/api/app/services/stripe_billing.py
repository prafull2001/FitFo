"""Stripe Connect billing for web-side coaching sales.

This is the reusable Stripe core for selling coaching on the web
(fitfo.app/<handle>). It is deliberately isolated from FitFo's mobile billing
(RevenueCat) per the migration audit: coaching money moves through the coach's
OWN Stripe account via Connect, and FitFo skims an application_fee.

Secrets use COACHING_* env names so they never collide with FitFo's OTP/other
secrets:

    COACHING_STRIPE_SECRET_KEY      sk_live_... / sk_test_...
    COACHING_STRIPE_WEBHOOK_SECRET  whsec_...            (set after Slice 4)
    COACHING_PUBLIC_WEB_URL         https://fitfo.app    (checkout return base)

Routers call these helpers; they never touch the `stripe` SDK directly. Nothing
here writes to the DB — persistence lives in the routers/services that call in.
"""

from __future__ import annotations

import logging
import os
from typing import Any, Dict, Mapping, Optional

_LOG = logging.getLogger(__name__)


class StripeNotConfiguredError(RuntimeError):
    """Raised when a Stripe secret key is required but not set."""


def _env(*names: str) -> Optional[str]:
    for name in names:
        val = os.getenv(name)
        if val:
            return val.strip()
    return None


def public_web_url() -> str:
    """Base URL for the public web app (checkout success/cancel redirects)."""
    return (_env("COACHING_PUBLIC_WEB_URL", "PUBLIC_WEB_URL") or "https://fitfo.app").rstrip("/")


def _stripe():
    """Return the configured `stripe` module, or raise if no secret key."""
    import stripe  # local import: keeps the dep optional until billing is used

    key = _env("COACHING_STRIPE_SECRET_KEY", "STRIPE_SECRET_KEY")
    if not key:
        raise StripeNotConfiguredError(
            "COACHING_STRIPE_SECRET_KEY is not set; coaching billing is unavailable."
        )
    stripe.api_key = key
    # Pin a version so webhook payload shapes are stable across SDK upgrades.
    stripe.api_version = _env("COACHING_STRIPE_API_VERSION") or "2024-06-20"
    return stripe


def is_configured() -> bool:
    return bool(_env("COACHING_STRIPE_SECRET_KEY", "STRIPE_SECRET_KEY"))


# ─── Connect onboarding ──────────────────────────────────────────────────


def create_connect_account(*, email: str, coach_id: str, country: str = "US") -> str:
    """Create an Express connected account for a coach. Returns the acct_ id."""
    stripe = _stripe()
    acct = stripe.Account.create(
        type="express",
        country=country,
        email=email or None,
        capabilities={
            "card_payments": {"requested": True},
            "transfers": {"requested": True},
        },
        business_profile={"product_description": "Online fitness coaching"},
        metadata={"coach_id": coach_id},
    )
    return acct.id


def create_account_link(*, account_id: str, handle: Optional[str]) -> str:
    """Hosted Connect onboarding URL the coach completes to enable charges."""
    stripe = _stripe()
    base = public_web_url()
    # Coaches land back on their coaching settings either way; the UI re-checks
    # account status on return (refresh -> link expired/incomplete).
    return_path = "/coaching/settings/billing"
    link = stripe.AccountLink.create(
        account=account_id,
        refresh_url=f"{base}{return_path}?stripe=refresh",
        return_url=f"{base}{return_path}?stripe=return",
        type="account_onboarding",
    )
    return link.url


def get_account_status(account_id: str) -> Dict[str, Any]:
    """Fetch live Connect status. Returns the normalized status fields we store."""
    stripe = _stripe()
    acct = stripe.Account.retrieve(account_id)
    return normalize_account_status(acct)


def normalize_account_status(account: Mapping[str, Any]) -> Dict[str, Any]:
    """Map a Stripe Account (object or webhook payload) -> our coach columns."""
    charges = bool(account.get("charges_enabled"))
    payouts = bool(account.get("payouts_enabled"))
    requirements = account.get("requirements") or {}
    disabled_reason = requirements.get("disabled_reason")

    if charges and payouts:
        status = "active"
    elif disabled_reason:
        status = "restricted"
    else:
        status = "pending"

    return {
        "stripe_account_status": status,
        "stripe_charges_enabled": charges,
        "stripe_payouts_enabled": payouts,
    }


# ─── Prices on the connected account ─────────────────────────────────────


def ensure_offer_price(
    *,
    account_id: str,
    offer: Mapping[str, Any],
) -> Dict[str, str]:
    """Create (or reuse) a Stripe product + price on the coach's connected account.

    Returns {"stripe_product_id": ..., "stripe_price_id": ...}. Prices are
    immutable in Stripe, so callers should create a NEW price when amount or
    interval changes (and flip the old offer row inactive).
    """
    stripe = _stripe()
    acct = {"stripe_account": account_id}  # act on the connected account

    product_id = offer.get("stripe_product_id")
    if not product_id:
        product = stripe.Product.create(
            name=offer["name"],
            metadata={"offer_id": str(offer.get("id") or "")},
            **acct,
        )
        product_id = product.id

    recurring = None
    if offer["offer_type"] == "subscription":
        recurring = {"interval": offer.get("billing_interval") or "month"}

    price = stripe.Price.create(
        product=product_id,
        unit_amount=int(offer["amount_cents"]),
        currency=offer.get("currency") or "usd",
        recurring=recurring,
        metadata={"offer_id": str(offer.get("id") or "")},
        **acct,
    )
    return {"stripe_product_id": product_id, "stripe_price_id": price.id}


# ─── Checkout ────────────────────────────────────────────────────────────


def create_checkout_session(
    *,
    account_id: str,
    platform_fee_bps: int,
    offer: Mapping[str, Any],
    customer_email: Optional[str],
    success_url: str,
    cancel_url: str,
    metadata: Mapping[str, str],
) -> Dict[str, str]:
    """Create a Checkout Session on the coach's connected account.

    Handles all four offer types:
      - subscription : recurring `mode=subscription`, fee via application_fee_percent
      - one_time     : `mode=payment`, fee via application_fee_amount
      - payment_plan : `mode=subscription` capped to N installments, then cancels
      - application  : same as the underlying paid type; gating happens upstream

    Returns {"id": session_id, "url": checkout_url}.
    """
    stripe = _stripe()
    fee_pct = platform_fee_bps / 100.0  # bps -> percent (1500 -> 15.0)
    offer_type = offer["offer_type"]
    price_id = offer.get("stripe_price_id")
    if not price_id:
        raise ValueError("Offer has no stripe_price_id; publish the offer first.")

    common: Dict[str, Any] = {
        "line_items": [{"price": price_id, "quantity": 1}],
        "success_url": success_url,
        "cancel_url": cancel_url,
        "metadata": dict(metadata),
        "client_reference_id": metadata.get("offer_id"),
    }
    if customer_email:
        common["customer_email"] = customer_email

    if offer_type in ("subscription", "payment_plan"):
        common["mode"] = "subscription"
        sub_data: Dict[str, Any] = {
            "application_fee_percent": fee_pct,
            "metadata": dict(metadata),
        }
        if offer_type == "payment_plan":
            installments = int(offer.get("installment_count") or 0)
            if installments < 2:
                raise ValueError("payment_plan offer requires installment_count >= 2")
            # Stripe has no native "N payments then stop"; we tag the count and
            # the webhook cancels the subscription once N invoices are paid.
            sub_data["metadata"]["installment_count"] = str(installments)
        common["subscription_data"] = sub_data
        common["payment_intent_data"] = None
    else:  # one_time (and 'application' resolves here once approved)
        common["mode"] = "payment"
        common["payment_intent_data"] = {
            "application_fee_amount": round(int(offer["amount_cents"]) * platform_fee_bps / 10000),
            "metadata": dict(metadata),
        }

    session = stripe.checkout.Session.create(
        stripe_account=account_id,  # charge on the connected account (direct charge)
        **{k: v for k, v in common.items() if v is not None},
    )
    return {"id": session.id, "url": session.url}


# ─── Webhook verification (used in Slice 4) ──────────────────────────────


def construct_event(payload: bytes, signature: str) -> Dict[str, Any]:
    """Verify a Connect webhook signature and return the parsed event."""
    stripe = _stripe()
    secret = _env("COACHING_STRIPE_WEBHOOK_SECRET")
    if not secret:
        raise StripeNotConfiguredError("COACHING_STRIPE_WEBHOOK_SECRET is not set.")
    return stripe.Webhook.construct_event(payload, signature, secret)
