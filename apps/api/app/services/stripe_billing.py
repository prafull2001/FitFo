"""Stripe Connect billing for web-side coaching sales.

This is the reusable Stripe core for selling coaching on the web
(fitfo.app/<handle>). It is deliberately isolated from FitFo's mobile billing
(RevenueCat) per the migration audit. All coaching payments are charged on
FitFo's OWN (platform) Stripe account; coaches are paid out separately later.

Secrets use COACHING_* env names so they never collide with FitFo's OTP/other
secrets:

    COACHING_STRIPE_SECRET_KEY        sk_live_... / sk_test_...
    COACHING_STRIPE_PUBLISHABLE_KEY   pk_live_... / pk_test_...   (embedded UI)
    COACHING_STRIPE_WEBHOOK_SECRET    whsec_...
    COACHING_PUBLIC_WEB_URL           https://fitfo.app           (return base)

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


def publishable_key() -> Optional[str]:
    """Platform publishable key for the embedded checkout UI."""
    return _env("COACHING_STRIPE_PUBLISHABLE_KEY", "STRIPE_PUBLISHABLE_KEY")


def default_coaching_price_cents() -> int:
    """Flat price (in cents) for the simple "Buy coaching" button when a coach
    hasn't configured priced offers. Overridable via COACHING_DEFAULT_PRICE_CENTS."""
    raw = _env("COACHING_DEFAULT_PRICE_CENTS")
    try:
        return max(0, int(raw)) if raw else 5000
    except ValueError:
        return 5000


def default_coaching_currency() -> str:
    return (_env("COACHING_DEFAULT_CURRENCY") or "usd").lower()


def checkout_branding() -> Optional[Dict[str, Any]]:
    """FitFo branding for the embedded Stripe Checkout form.

    Themes the Stripe-hosted form to match FitFo: dark background (which makes
    Stripe render the form in dark mode), orange action button, "FitFo" display
    name, rounded inputs, and an optional logo/icon (Stripe File IDs).

    All values are overridable via env so we can tune without a deploy:
        COACHING_CHECKOUT_BG            page/form background (default #0E0E10)
        COACHING_CHECKOUT_BUTTON       button color         (default #FF5A14)
        COACHING_CHECKOUT_DISPLAY_NAME brand name           (default FitFo)
        COACHING_CHECKOUT_BORDER       rounded | rectangular| pill (default rounded)
        COACHING_CHECKOUT_FONT         a Stripe-supported font family (optional)
        COACHING_STRIPE_LOGO_FILE_ID   file_... uploaded to Stripe (optional)
        COACHING_STRIPE_ICON_FILE_ID   file_... uploaded to Stripe (optional)
    """
    branding: Dict[str, Any] = {
        "display_name": _env("COACHING_CHECKOUT_DISPLAY_NAME") or "FitFo",
        "background_color": _env("COACHING_CHECKOUT_BG") or "#0E0E10",
        "button_color": _env("COACHING_CHECKOUT_BUTTON") or "#FF5A14",
        "border_style": _env("COACHING_CHECKOUT_BORDER") or "rounded",
    }
    font = _env("COACHING_CHECKOUT_FONT")
    if font:
        branding["font_family"] = font

    logo_id = _env("COACHING_STRIPE_LOGO_FILE_ID")
    if logo_id:
        branding["logo"] = {"type": "file", "file": logo_id}
    icon_id = _env("COACHING_STRIPE_ICON_FILE_ID")
    if icon_id:
        branding["icon"] = {"type": "file", "file": icon_id}

    return branding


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


def _is_param_error(exc: Exception, param: str) -> bool:
    """True when a Stripe error is about an unknown/invalid request parameter,
    so callers can gracefully drop that parameter and retry."""
    param_attr = getattr(exc, "param", None)
    if param_attr and param.split("[")[0] in str(param_attr):
        return True
    msg = (getattr(exc, "user_message", None) or str(exc) or "").lower()
    return param.lower() in msg and (
        "unknown" in msg or "no such" in msg or "invalid" in msg or "not a valid" in msg
    )


# ─── Checkout ────────────────────────────────────────────────────────────


def create_checkout_session(
    *,
    offer: Mapping[str, Any],
    customer_email: Optional[str],
    success_url: str,
    cancel_url: str,
    return_url: Optional[str] = None,
    metadata: Mapping[str, str],
    embedded: bool = True,
) -> Dict[str, str]:
    """Create a Checkout Session on FitFo's OWN (platform) Stripe account.

    All funds land in the FitFo balance; coaches are paid out separately later.
    Pricing is built inline from the offer, so no per-coach Price object is
    needed and the coach does not have to connect Stripe for checkout to work:
      - subscription : recurring `mode=subscription`
      - one_time     : `mode=payment`
      - payment_plan : `mode=subscription` tagged with installment_count
      - application  : gated upstream (never reaches checkout)

    When embedded=True (default), uses ui_mode=embedded and returns client_secret
    so the buyer pays inside FitFo's own UI. When embedded=False, returns a
    hosted checkout url for redirect flows.
    """
    stripe = _stripe()
    offer_type = offer["offer_type"]
    amount = int(offer.get("amount_cents") or 0)
    if amount <= 0:
        raise ValueError("Offer has no price to charge.")

    recurring: Optional[Dict[str, Any]] = None
    if offer_type in ("subscription", "payment_plan"):
        recurring = {"interval": offer.get("billing_interval") or "month"}

    price_data: Dict[str, Any] = {
        "currency": offer.get("currency") or "usd",
        "unit_amount": amount,
        "product_data": {"name": offer.get("name") or "Coaching"},
    }
    if recurring:
        price_data["recurring"] = recurring

    common: Dict[str, Any] = {
        "line_items": [{"price_data": price_data, "quantity": 1}],
        "metadata": dict(metadata),
        "client_reference_id": metadata.get("offer_id"),
        "mode": "subscription" if recurring else "payment",
    }
    if recurring:
        sub_data: Dict[str, Any] = {"metadata": dict(metadata)}
        if offer_type == "payment_plan":
            installments = int(offer.get("installment_count") or 0)
            if installments < 2:
                raise ValueError("payment_plan offer requires installment_count >= 2")
            # Stripe has no native "N payments then stop"; we tag the count and
            # the webhook cancels the subscription once N invoices are paid.
            sub_data["metadata"]["installment_count"] = str(installments)
        common["subscription_data"] = sub_data

    if embedded:
        common["ui_mode"] = "embedded"
        common["return_url"] = return_url or success_url
    else:
        common["success_url"] = success_url
        common["cancel_url"] = cancel_url
    if customer_email:
        common["customer_email"] = customer_email

    branding = checkout_branding()
    if branding:
        common["branding_settings"] = branding

    params = {k: v for k, v in common.items() if v is not None}
    try:
        session = stripe.checkout.Session.create(**params)
    except Exception as exc:
        # branding_settings is a newer parameter; if the pinned API version or a
        # specific value rejects it, never block the sale — retry unbranded.
        if "branding_settings" in params and _is_param_error(exc, "branding_settings"):
            _LOG.warning("checkout branding rejected, retrying without it: %s", exc)
            params.pop("branding_settings", None)
            session = stripe.checkout.Session.create(**params)
        else:
            raise
    out: Dict[str, str] = {"id": session.id}
    if embedded:
        out["client_secret"] = session.client_secret or ""
    else:
        out["url"] = session.url or ""
    return out


# ─── Webhook verification (used in Slice 4) ──────────────────────────────


def construct_event(payload: bytes, signature: str) -> Dict[str, Any]:
    """Verify a Connect webhook signature and return the parsed event."""
    stripe = _stripe()
    secret = _env("COACHING_STRIPE_WEBHOOK_SECRET")
    if not secret:
        raise StripeNotConfiguredError("COACHING_STRIPE_WEBHOOK_SECRET is not set.")
    return stripe.Webhook.construct_event(payload, signature, secret)
