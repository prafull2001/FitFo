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
from typing import Any, Dict, List, Mapping, Optional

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
    # 2025-03-31.basil is the minimum that supports Managed Payments Checkout.
    stripe.api_version = _env("COACHING_STRIPE_API_VERSION") or "2025-03-31.basil"
    return stripe


def is_configured() -> bool:
    return bool(_env("COACHING_STRIPE_SECRET_KEY", "STRIPE_SECRET_KEY"))


def stripe_client():
    """Configured Stripe SDK module (raises StripeNotConfiguredError if missing)."""
    return _stripe()


def secret_key() -> Optional[str]:
    return _env("COACHING_STRIPE_SECRET_KEY", "STRIPE_SECRET_KEY")


def publishable_key() -> Optional[str]:
    """Platform publishable key for the embedded checkout UI."""
    return _env("COACHING_STRIPE_PUBLISHABLE_KEY", "STRIPE_PUBLISHABLE_KEY")


# Digitally delivered coaching / SaaS — eligible for Managed Payments tax calc.
_DEFAULT_MANAGED_PAYMENTS_TAX_CODE = "txcd_10000000"


def managed_payments_enabled() -> bool:
    """Checkout Sessions use Stripe Managed Payments (merchant of record) by default.

    Set COACHING_STRIPE_MANAGED_PAYMENTS=0/false/off to disable for a session
    create path (emergency rollback only).
    """
    raw = (_env("COACHING_STRIPE_MANAGED_PAYMENTS") or "1").strip().lower()
    return raw not in {"0", "false", "no", "off"}


def managed_payments_tax_code() -> str:
    """Product tax code required when creating inline price_data for Managed Payments."""
    return (
        _env("COACHING_STRIPE_TAX_CODE") or _DEFAULT_MANAGED_PAYMENTS_TAX_CODE
    ).strip()


def _key_mode(key: Optional[str]) -> Optional[str]:
    """'live' / 'test' inferred from a Stripe key, or None if indeterminate."""
    if not key:
        return None
    if "_live_" in key:
        return "live"
    if "_test_" in key:
        return "test"
    return None


def account_id() -> Optional[str]:
    """The Stripe account id (acct_...) the secret key belongs to, or None.

    Lets us verify the publishable key the browser uses comes from the SAME
    account (the usual hidden cause of 'No such checkout.session' when both keys
    are the same mode but issued by different accounts)."""
    try:
        stripe = _stripe()
        acct = stripe.Account.retrieve()
        return getattr(acct, "id", None)
    except Exception:
        return None


def key_mode_mismatch() -> Optional[str]:
    """If the secret and publishable keys are in different modes (live vs test),
    return a clear, actionable message; else None.

    A mismatch is the usual cause of Stripe.js failing with
    "No such checkout.session": the session is created by the secret key's
    account/mode, but the browser loads it with a publishable key from a
    different mode/account, so Stripe can't find it.
    """
    sk = secret_key()
    pk = publishable_key()
    sm = _key_mode(sk)
    pm = _key_mode(pk)
    if sk and pk and sm and pm and sm != pm:
        return (
            f"stripe_key_mode_mismatch: secret key is {sm} mode but publishable "
            f"key is {pm} mode. Set COACHING_STRIPE_PUBLISHABLE_KEY to a {sm}-mode "
            f"pk_ key from the SAME Stripe account as COACHING_STRIPE_SECRET_KEY."
        )
    return None


def normalize_stripe_id(value: Any, *, prefix: str = "cus") -> Optional[str]:
    """Extract a Stripe object id from API payloads or legacy bad DB values.

    Checkout sessions retrieved with ``expand=["customer"]`` store the full
    customer object — callers must persist only the ``cus_…`` id string.
    """
    import json

    if value is None:
        return None

    if isinstance(value, str):
        raw = value.strip()
        if not raw:
            return None
        if raw.startswith(f"{prefix}_"):
            return raw
        if raw.startswith("{"):
            try:
                parsed = json.loads(raw)
            except json.JSONDecodeError:
                return None
            if isinstance(parsed, dict):
                obj_id = str(parsed.get("id") or "").strip()
                if obj_id.startswith(f"{prefix}_"):
                    return obj_id
        return None

    if isinstance(value, Mapping):
        obj_id = str(value.get("id") or "").strip()
        if obj_id.startswith(f"{prefix}_"):
            return obj_id
        return None

    obj_id = getattr(value, "id", None)
    if obj_id:
        cleaned = str(obj_id).strip()
        if cleaned.startswith(f"{prefix}_"):
            return cleaned
    return None


def normalize_stripe_customer_id(value: Any) -> Optional[str]:
    return normalize_stripe_id(value, prefix="cus")


def normalize_stripe_subscription_id(value: Any) -> Optional[str]:
    return normalize_stripe_id(value, prefix="sub")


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


def create_account_link(*, account_id: str, handle: Optional[str] = None) -> str:
    """Hosted Connect onboarding URL the coach completes to enable charges."""
    stripe = _stripe()
    base = public_web_url()
    # Land back on Profile → Payouts; UI re-checks status on return/refresh.
    _ = handle
    return_path = "/coaching/dashboard?view=profile&section=payouts"
    link = stripe.AccountLink.create(
        account=account_id,
        refresh_url=f"{base}{return_path}&stripe=refresh",
        return_url=f"{base}{return_path}&stripe=return",
        type="account_onboarding",
    )
    return link.url


def create_coach_transfer(
    *,
    amount_cents: int,
    currency: str,
    destination_account_id: str,
    idempotency_key: str,
    transfer_group: Optional[str] = None,
    metadata: Optional[Mapping[str, str]] = None,
) -> str:
    """Move escrowed coach earnings from the platform balance to an Express
    account (separate charges & transfers). Returns the tr_ id.

    The idempotency key (one per allocation row) makes worker retries safe:
    Stripe returns the original transfer instead of moving money twice.
    """
    stripe = _stripe()
    if amount_cents <= 0:
        raise ValueError("transfer_amount_must_be_positive")
    if not destination_account_id.startswith("acct_"):
        raise ValueError("invalid_destination_account")
    transfer = stripe.Transfer.create(
        amount=int(amount_cents),
        currency=(currency or "usd").lower(),
        destination=destination_account_id,
        transfer_group=transfer_group or None,
        metadata=dict(metadata or {}),
        idempotency_key=idempotency_key,
    )
    return str(transfer.id)


def available_balance_cents(currency: str = "usd") -> Optional[int]:
    """Platform available balance, or None when Stripe isn't reachable.

    A Transfer draws on the *available* balance, not the total — funds still in
    the pending window can't be sent. Checking first turns "insufficient funds"
    into a preflight warning instead of a failed payout.
    """
    try:
        stripe = _stripe()
        balance = stripe.Balance.retrieve()
    except Exception:  # not configured, network, auth — caller degrades
        _LOG.warning("stripe: balance lookup failed", exc_info=True)
        return None
    wanted = (currency or "usd").lower()
    total = 0
    found = False
    for entry in balance.get("available") or []:
        if str(entry.get("currency") or "").lower() == wanted:
            total += int(entry.get("amount") or 0)
            found = True
    return total if found else 0


def get_account_status(account_id: str) -> Dict[str, Any]:
    """Fetch live Connect status. Returns the normalized status fields we store."""
    return normalize_account_status(retrieve_account(account_id))


def retrieve_account(account_id: str) -> Dict[str, Any]:
    """Full Stripe Account payload (incl. external_accounts) for a coach."""
    stripe = _stripe()
    return stripe.Account.retrieve(account_id)


def primary_external_account_id(account: Mapping[str, Any]) -> Optional[str]:
    """The default external (bank) account id from an Account payload, if any."""
    ext = account.get("external_accounts") or {}
    data = ext.get("data") if isinstance(ext, Mapping) else None
    if not data:
        return None
    default = next(
        (d for d in data if isinstance(d, Mapping) and d.get("default_for_currency")),
        None,
    )
    chosen = default or data[0]
    if not isinstance(chosen, Mapping):
        return None
    return str(chosen.get("id") or "") or None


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

    from app.services.coaching_publish import sanitize_offer_display_name

    product_name = sanitize_offer_display_name(str(offer.get("name") or ""))
    product_id = offer.get("stripe_product_id")
    if not product_id:
        product = stripe.Product.create(
            name=product_name,
            metadata={"offer_id": str(offer.get("id") or "")},
            **acct,
        )
        product_id = product.id
    else:
        try:
            stripe.Product.modify(product_id, name=product_name, **acct)
        except Exception:
            pass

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


# Legacy reservation deposit (cents). Storefront quiz checkout charges the full
# monthly price today; deposit path remains only for explicit trial_end callers.
_DEFAULT_PRESALE_DEPOSIT_CENTS = 100


def presale_deposit_cents_for_handle(handle: Optional[str]) -> int:
    """Storefront deposit amount. 0 = charge full coaching price today."""
    _ = handle
    return 0


def _format_deposit_dollars(cents: int) -> str:
    if cents % 100 == 0:
        return f"${cents // 100}"
    return f"${cents / 100:.2f}"


def create_checkout_session(
    *,
    offer: Mapping[str, Any],
    customer_email: Optional[str],
    success_url: str,
    cancel_url: str,
    return_url: Optional[str] = None,
    metadata: Mapping[str, str],
    embedded: bool = True,
    trial_end: Optional[int] = None,
    trial_period_days: Optional[int] = None,
    customer: Optional[str] = None,
    deposit_cents: Optional[int] = None,
    discount_coupon_id: Optional[str] = None,
) -> Dict[str, str]:
    """Create a Checkout Session on FitFo's OWN (platform) Stripe account.

    ALL funds land in the FitFo balance — never a Connect destination charge.
    That is deliberate: the 8-day escrow model (coaching_payouts) requires the
    coach pool to sit on the platform balance so refunds inside the window can
    cancel pending transfers instead of clawing money back from coach accounts.
    Coaches are paid via separate stripe.Transfer calls after escrow releases.

    When embedded=True (default), uses ui_mode=embedded and returns client_secret
    so the buyer pays inside FitFo's own UI. When embedded=False, returns a
    hosted checkout url for redirect flows.

    When ``trial_end`` (a unix timestamp) is set on a subscription offer:
      - ``payment`` mode charges the deposit today and saves the card
        (``setup_future_usage``). Webhook creates the monthly subscription
        billed at launch. Managed Payments is off for this path (it rejects
        setup_future_usage and mode=setup).

    When ``trial_period_days`` is set (free-trial discount links, $0 intro):
      - ``subscription`` mode with ``subscription_data.trial_period_days``.
      - ``payment_method_collection=always`` so the card is saved at checkout
        and the first full charge runs when the trial ends.

    Coaching Checkout is **card-only**. Cash App Pay / wallets have been saving
    as the default PM then declining off-session launch charges as fraud. We
    lock ``payment_method_types=["card"]`` and therefore skip Managed Payments
    on these sessions (MP rejects ``payment_method_*`` params).

    Managed Payments only supports ui_mode ``hosted`` and ``embedded`` — not
    Checkout Elements (``custom``).
    """
    stripe = _stripe()
    offer_type = offer["offer_type"]
    amount = int(offer.get("amount_cents") or 0)
    if amount <= 0:
        raise ValueError("Offer has no price to charge.")

    recurring: Optional[Dict[str, Any]] = None
    if offer_type in ("subscription", "payment_plan"):
        interval = str(offer.get("billing_interval") or "month").lower()
        if interval not in ("day", "week", "month", "year"):
            interval = "month"
        try:
            interval_count = max(1, min(int(offer.get("billing_interval_count") or 1), 36))
        except (TypeError, ValueError):
            interval_count = 1
        recurring = {"interval": interval, "interval_count": interval_count}

    from app.services.coaching_publish import sanitize_offer_display_name

    product_data: Dict[str, Any] = {
        "name": sanitize_offer_display_name(str(offer.get("name") or "")),
    }

    price_data: Dict[str, Any] = {
        "currency": offer.get("currency") or "usd",
        "unit_amount": amount,
        "product_data": product_data,
    }
    if recurring:
        price_data["recurring"] = recurring

    # Card only — required for reliable off-session renewals / launch charges.
    card_only = {"payment_method_types": ["card"]}

    if trial_end is not None:
        if not recurring:
            raise ValueError("trial_end requires a subscription offer")
        # Always charge a deposit (default $1) — never mode=setup. Card saved
        # for the launch subscription. No Managed Payments (setup_future_usage
        # + payment_method_types).
        deposit = max(
            _DEFAULT_PRESALE_DEPOSIT_CENTS,
            int(deposit_cents or 0) or _DEFAULT_PRESALE_DEPOSIT_CENTS,
        )
        reserve_meta = dict(metadata)
        reserve_meta.update(
            {
                "trial_end": str(int(trial_end)),
                "reserve_amount_cents": str(amount),
                "reserve_currency": offer.get("currency") or "usd",
                "reserve_interval": recurring.get("interval") or "month",
                "reserve_product_name": product_data.get("name") or "Coaching",
                "deposit_cents": str(deposit),
            }
        )
        deposit_product: Dict[str, Any] = {
            "name": f"{product_data.get('name') or 'Coaching'} - reservation deposit",
        }
        deposit_label = _format_deposit_dollars(deposit)
        common = {
            "mode": "payment",
            "line_items": [
                {
                    "price_data": {
                        "currency": offer.get("currency") or "usd",
                        "unit_amount": deposit,
                        "product_data": deposit_product,
                    },
                    "quantity": 1,
                }
            ],
            "metadata": reserve_meta,
            "billing_address_collection": "required",
            "payment_intent_data": {"setup_future_usage": "off_session"},
            "custom_text": {
                "submit": {
                    "message": f"Pay {deposit_label} today · full rate at launch"
                },
            },
            **card_only,
        }
    else:
        mode = "subscription" if recurring else "payment"
        common = {
            "line_items": [{"price_data": price_data, "quantity": 1}],
            "metadata": dict(metadata),
            "client_reference_id": metadata.get("offer_id"),
            "mode": mode,
            # Full billing address is required on every charge. Embedded Checkout
            # collects it inline.
            "billing_address_collection": "required",
            **card_only,
        }

        if recurring:
            sub_data: Dict[str, Any] = {"metadata": dict(metadata)}
            if offer_type == "payment_plan":
                installments = int(offer.get("installment_count") or 0)
                if installments < 2:
                    raise ValueError(
                        "payment_plan offer requires installment_count >= 2"
                    )
                # Stripe has no native "N payments then stop"; we tag the count and
                # the webhook cancels the subscription once N invoices are paid.
                sub_data["metadata"]["installment_count"] = str(installments)
            if trial_period_days is not None:
                days = int(trial_period_days)
                if days < 1 or days > 31:
                    raise ValueError("invalid_trial_period_days")
                sub_data["trial_period_days"] = days
                # Require a card during free trial so the first charge can run.
                common["payment_method_collection"] = "always"
            common["subscription_data"] = sub_data
        else:
            # One-time bundles / flat payments: still save the card for later
            # charges (upsells, renewals, failed-payment recovery). Subscription
            # mode already attaches a reusable PM on the Customer.
            common["payment_intent_data"] = {"setup_future_usage": "off_session"}

    if embedded:
        # Managed Payments rejects ui_mode=custom (Checkout Elements). Embedded
        # returns a client_secret the web app mounts with Stripe's
        # EmbeddedCheckout; session still completes as checkout.session.completed.
        common["ui_mode"] = "embedded"
        common["return_url"] = return_url or success_url
    else:
        common["success_url"] = success_url
        common["cancel_url"] = cancel_url
    # A returning customer (saved card on file) is reused so they don't re-enter
    # a card; Stripe rejects customer + customer_email together, so customer wins.
    # Do not set customer_update[name/address] — unsupported with Managed Payments;
    # Stripe updates the customer from Checkout when those fields change.
    if customer:
        common["customer"] = customer
    elif customer_email:
        common["customer_email"] = customer_email
        # Payment mode (deposits + one-time bundles): always create a Customer so
        # setup_future_usage can attach the card. customer_creation is payment-
        # mode only; subscription Checkout creates a Customer automatically.
        if common.get("mode") == "payment":
            common["customer_creation"] = "always"

    # Percent-off / $1+ intro coupons. Skipped on setup/deposit reserve sessions,
    # which have no invoice to discount.
    #
    # A coupon and a trial are NOT mutually exclusive. This used to also skip
    # whenever trial_period_days was set, on the reasoning that a trial already
    # makes day 0 free so a coupon adds nothing. That holds for a coupon meant
    # to discount the first charge at signup, but not for "N days free, then X%
    # off your first month": there the coupon is supposed to land on the first
    # real invoice when the trial ends. With the old guard the coupon was
    # silently dropped and the buyer was billed full price, which matters now
    # that the lead-nurture drip advertises exactly that combination and the JN
    # 2:1 funnel always sets a trial (TWOON1_FREE_TRIAL_DAYS).
    #
    # trial_end is still excluded: those callers set an explicit absolute end
    # for migration/backdating flows where an extra discount would be wrong.
    coupon = (discount_coupon_id or "").strip()
    if coupon and common.get("mode") not in ("setup",) and not trial_end:
        common["discounts"] = [{"coupon": coupon}]

    params = {k: v for k, v in common.items() if v is not None}
    session = stripe.checkout.Session.create(**params)
    out: Dict[str, str] = {"id": session.id}
    if embedded:
        out["client_secret"] = session.client_secret or ""
    else:
        out["url"] = session.url or ""
    return out


def create_setup_checkout_session(
    *,
    customer_email: Optional[str],
    return_url: str,
    metadata: Mapping[str, str],
    embedded: bool = True,
) -> Dict[str, str]:
    """Checkout Session in setup mode — saves a card on file, charges $0 today.

    Prefer :func:`create_checkout_session` with ``trial_end`` for presale reserves;
    it routes to setup mode automatically.
    """
    raise ValueError("setup_checkout_unsupported_use_trial_subscription")


def attach_payment_method_to_customer(
    customer_id: str,
    payment_method_id: str,
) -> bool:
    """Attach a PaymentMethod to a Customer and set it as the invoice default.

    Returns False when Stripe rejects the attach (common for deposit PIs that
    were charged without ``setup_future_usage`` — those cards are not reusable).
    """
    customer_id = (customer_id or "").strip()
    payment_method_id = (payment_method_id or "").strip()
    if not customer_id or not payment_method_id:
        return False
    try:
        stripe = _stripe()
    except StripeNotConfiguredError:
        return False
    try:
        pm = stripe.PaymentMethod.retrieve(payment_method_id)
        pm_customer = _stripe_resource_id(
            pm.get("customer") if isinstance(pm, dict) else getattr(pm, "customer", None)
        )
        if pm_customer and pm_customer != customer_id:
            _LOG.info(
                "PM %s already on different customer %s (want %s)",
                payment_method_id,
                pm_customer,
                customer_id,
            )
            return False
        if not pm_customer:
            stripe.PaymentMethod.attach(payment_method_id, customer=customer_id)
        stripe.Customer.modify(
            customer_id,
            invoice_settings={"default_payment_method": payment_method_id},
        )
        return True
    except Exception as exc:  # noqa: BLE001
        _LOG.info(
            "attach PM failed customer=%s pm=%s: %s",
            customer_id,
            payment_method_id,
            exc,
        )
        return False


def ensure_customer_default_payment_method(
    customer_id: str,
    *,
    subscription: Optional[Mapping[str, Any]] = None,
    checkout_session_id: Optional[str] = None,
) -> Optional[str]:
    """Resolve a card, attach it to the customer if needed, set as default."""
    pm_id = resolve_customer_payment_method(
        customer_id,
        subscription=subscription,
        checkout_session_id=checkout_session_id,
    )
    if not pm_id:
        return None
    if attach_payment_method_to_customer(customer_id, pm_id):
        return pm_id
    # Already on customer as default, or attach failed — only return if listable.
    try:
        stripe = _stripe()
        methods = stripe.PaymentMethod.list(customer=customer_id, type="card", limit=5)
        for method in methods.data or []:
            attached = _stripe_resource_id(method)
            if attached == pm_id:
                return pm_id
            if attached:
                attach_payment_method_to_customer(customer_id, attached)
                return attached
    except Exception as exc:  # noqa: BLE001
        _LOG.info("ensure default PM list failed (%s): %s", customer_id, exc)
    return None


def create_customer_card_setup_session(
    *,
    customer_id: str,
    return_url: str,
    metadata: Mapping[str, str],
    customer_email: Optional[str] = None,
) -> str:
    """Hosted Checkout setup link so a buyer can re-save their card ($0).

    Used to repair deposit buyers whose card was never attached to the Customer.
    """
    stripe = _stripe()
    cid = (customer_id or "").strip()
    if not cid:
        raise ValueError("customer_required")
    success = return_url
    sep = "&" if "?" in success else "?"
    params: Dict[str, Any] = {
        "mode": "setup",
        "customer": cid,
        "success_url": f"{success}{sep}card=saved",
        "cancel_url": return_url,
        "metadata": dict(metadata),
        "billing_address_collection": "required",
        # Repair links must collect a real card — not Cash App Pay / wallets.
        "payment_method_types": ["card"],
    }
    # customer already set — do not also pass customer_email.
    _ = customer_email
    session = stripe.checkout.Session.create(**params)
    url = getattr(session, "url", None) or (session.get("url") if isinstance(session, dict) else None)
    if not url:
        raise ValueError("setup_session_missing_url")
    return str(url)


def _coaching_subscription_price_id(
    *,
    amount_cents: int,
    currency: str,
    billing_interval: str,
    product_name: str,
) -> str:
    """Resolve or create a recurring Price for solo coaching subs.

    Subscription.create on API 2025-03-31.basil rejects inline
    ``price_data.product_data`` — use a real ``price_`` id instead.
    """
    stripe = _stripe()
    cents = int(amount_cents)
    cur = (currency or "usd").lower()
    interval = (billing_interval or "month").lower()
    name = (product_name or "Coaching").strip() or "Coaching"
    meta_key = f"fitfo_coach_{cents}_{cur}_{interval}"

    try:
        prices = stripe.Price.search(
            query=(
                f"active:'true' AND metadata['fitfo_price_key']:'{meta_key}' "
                f"AND unit_amount:{cents}"
            ),
            limit=1,
        )
        if prices.data:
            return str(prices.data[0].id)
    except Exception as exc:  # noqa: BLE001
        _LOG.info("coaching price search skipped: %s", exc)

    product = stripe.Product.create(
        name=name,
        metadata={"fitfo_price_key": meta_key},
    )
    price = stripe.Price.create(
        product=product.id,
        unit_amount=cents,
        currency=cur,
        recurring={"interval": interval},
        metadata={"fitfo_price_key": meta_key},
    )
    return str(price.id)


def create_presale_reserve_subscription(
    *,
    customer_id: str,
    checkout_session_id: str,
    trial_end: Optional[int],
    amount_cents: int,
    currency: str,
    billing_interval: str,
    product_name: str,
    metadata: Mapping[str, str],
    discount_coupon_id: Optional[str] = None,
    subscription: Optional[Mapping[str, Any]] = None,
) -> str:
    """Create a subscription after a presale deposit checkout completes.

    Pass ``trial_end`` to defer the first charge (card-on-file hold). Omit it
    (or pass ``None``) to bill immediately — used for launch-day catch-up when
    the hold sub is missing/canceled or ``trial_end`` already passed.
    """
    stripe = _stripe()
    pm_id = ensure_customer_default_payment_method(
        customer_id,
        subscription=subscription,
        checkout_session_id=checkout_session_id,
    )
    if not pm_id:
        raise ValueError("customer_missing_payment_method")

    price_id = _coaching_subscription_price_id(
        amount_cents=amount_cents,
        currency=currency,
        billing_interval=billing_interval,
        product_name=product_name,
    )
    params: Dict[str, Any] = {
        "customer": customer_id,
        "default_payment_method": pm_id,
        "metadata": dict(metadata),
        "items": [{"price": price_id}],
    }
    if trial_end is not None:
        params["trial_end"] = int(trial_end)
    else:
        params["payment_behavior"] = "error_if_incomplete"
    coupon = (discount_coupon_id or metadata.get("discount_coupon_id") or "").strip()
    if coupon:
        params["discounts"] = [{"coupon": coupon}]
    sub = stripe.Subscription.create(**params)
    return str(sub.id)


def checkout_session_value(session: Any, key: str, default: Any = None) -> Any:
    """Read a field from a Stripe Checkout Session or plain dict."""
    if session is None:
        return default
    if isinstance(session, dict):
        return session.get(key, default)
    getter = getattr(session, "get", None)
    if callable(getter):
        return getter(key, default)
    return getattr(session, key, default)


def checkout_session_metadata(session: Any) -> Dict[str, Any]:
    """Normalize Checkout Session metadata to a plain dict."""
    meta = checkout_session_value(session, "metadata") or {}
    if isinstance(meta, dict):
        return meta
    getter = getattr(meta, "get", None)
    if callable(getter):
        return dict(meta)
    return {}


def checkout_session_settled(session: Any) -> bool:
    """True when Stripe considers the Checkout Session paid or complete."""
    status = checkout_session_value(session, "status")
    payment_status = checkout_session_value(session, "payment_status")
    return status == "complete" or payment_status in ("paid", "no_payment_required")


def checkout_session_as_dict(session: Any) -> Optional[Dict[str, Any]]:
    """Coerce a Stripe Checkout Session into a plain dict for webhook handlers."""
    if session is None:
        return None
    if isinstance(session, dict):
        return session
    to_dict = getattr(session, "to_dict", None)
    if callable(to_dict):
        try:
            return to_dict()
        except Exception:  # noqa: BLE001
            pass
    getter = getattr(session, "get", None)
    if callable(getter):
        try:
            return dict(session)
        except Exception:  # noqa: BLE001
            pass
    return None


def retrieve_checkout_session(session_id: str) -> Optional[Dict[str, Any]]:
    """Fetch a Checkout Session (platform account). None if unconfigured/missing.

    Used by the success page to finalize a purchase synchronously when the
    webhook hasn't landed yet. Returns a plain dict so callers never trip over
    StripeObject attribute access during polling.
    """
    if not session_id:
        return None
    try:
        stripe = _stripe()
    except StripeNotConfiguredError:
        return None
    try:
        return checkout_session_as_dict(
            stripe.checkout.Session.retrieve(
                session_id,
                expand=["customer"],
            )
        )
    except Exception as exc:  # noqa: BLE001
        _LOG.info("checkout session retrieve failed (%s): %s", session_id, exc)
        return None


# ─── Processing fees ─────────────────────────────────────────────────────


def _fee_from_charge(stripe: Any, charge: Any) -> Optional[int]:
    """Pull the Stripe fee (minor units) off an (expanded) charge object."""
    if not charge or not hasattr(charge, "get"):
        return None
    bt = charge.get("balance_transaction")
    if isinstance(bt, str):
        try:
            bt = stripe.BalanceTransaction.retrieve(bt)
        except Exception:  # noqa: BLE001 - best effort; fee stays unknown
            return None
    if bt and hasattr(bt, "get") and bt.get("fee") is not None:
        return int(bt.get("fee") or 0)
    return None


def fetch_processing_fee_cents(
    *,
    payment_intent_id: Optional[str] = None,
    invoice_id: Optional[str] = None,
) -> Optional[int]:
    """Stripe's processing fee (minor units) for a completed coaching payment.

    Reads the fee from the underlying charge's balance transaction. Best-effort:
    returns None if Stripe is unconfigured or the fee can't be resolved yet, so
    callers can still record the transaction (fee backfills as NULL).

    Note: the fee is denominated in the platform account's settlement currency,
    which for cross-currency charges may differ slightly from the charge
    currency. For our predominantly-USD volume this is accurate.
    """
    if not payment_intent_id and not invoice_id:
        return None
    try:
        stripe = _stripe()
    except StripeNotConfiguredError:
        return None
    try:
        if payment_intent_id:
            pi = stripe.PaymentIntent.retrieve(
                payment_intent_id,
                expand=["latest_charge.balance_transaction"],
            )
            fee = _fee_from_charge(stripe, pi.get("latest_charge"))
            if fee is not None:
                return fee
        if invoice_id:
            inv = stripe.Invoice.retrieve(
                invoice_id,
                expand=["charge.balance_transaction"],
            )
            fee = _fee_from_charge(stripe, inv.get("charge"))
            if fee is not None:
                return fee
    except Exception as exc:  # noqa: BLE001 - never fail the webhook on fee lookup
        _LOG.info("stripe processing-fee lookup failed: %s", exc)
    return None


# ─── Subscription lifecycle ──────────────────────────────────────────────

_STRIPE_MIN_TRIAL_SECONDS = 50 * 3600

_2ON1_PRESALE_PRODUCT_NAME = "2:1 Coaching — Jacob & Nuno"
_2ON1_PRESALE_PRICE_CENTS = 10_000
_2ON1_PRESALE_PRICE_ID_CACHE: Optional[str] = None


def _2on1_presale_price_id() -> str:
    """Platform price for $100/mo 2:1 presale subs.

    Subscription.create on Stripe API 2025-03-31.basil no longer accepts inline
    ``price_data.product_data`` — callers must pass a pre-created ``price_`` id.
    Checkout Sessions still allow inline product_data; direct subs do not.
    """
    global _2ON1_PRESALE_PRICE_ID_CACHE

    configured = _env("COACHING_2ON1_STRIPE_PRICE_ID")
    if configured:
        return configured
    if _2ON1_PRESALE_PRICE_ID_CACHE:
        return _2ON1_PRESALE_PRICE_ID_CACHE

    stripe = _stripe()
    try:
        prices = stripe.Price.search(
            query=(
                "active:'true' AND metadata['fitfo_2on1_presale']:'true' "
                f"AND unit_amount:{_2ON1_PRESALE_PRICE_CENTS}"
            ),
            limit=1,
        )
        if prices.data:
            _2ON1_PRESALE_PRICE_ID_CACHE = str(prices.data[0].id)
            return _2ON1_PRESALE_PRICE_ID_CACHE
    except Exception as exc:  # noqa: BLE001 — search unavailable on older accounts
        _LOG.info("2on1 presale price search skipped: %s", exc)

    product = stripe.Product.create(
        name=_2ON1_PRESALE_PRODUCT_NAME,
        metadata={"fitfo_2on1_presale": "true"},
    )
    price = stripe.Price.create(
        product=product.id,
        unit_amount=_2ON1_PRESALE_PRICE_CENTS,
        currency="usd",
        recurring={"interval": "month"},
        metadata={"fitfo_2on1_presale": "true"},
    )
    _2ON1_PRESALE_PRICE_ID_CACHE = str(price.id)
    return _2ON1_PRESALE_PRICE_ID_CACHE


def retrieve_subscription(
    subscription_id: str,
    *,
    expand: Optional[List[str]] = None,
) -> Optional[Dict[str, Any]]:
    """Fetch a subscription on the platform account. None if missing/unconfigured."""
    if not subscription_id:
        return None
    try:
        stripe = _stripe()
    except StripeNotConfiguredError:
        return None
    try:
        kwargs: Dict[str, Any] = {}
        if expand:
            kwargs["expand"] = expand
        sub = stripe.Subscription.retrieve(str(subscription_id), **kwargs)
        to_dict = getattr(sub, "to_dict", None)
        if callable(to_dict):
            return to_dict()
        if isinstance(sub, dict):
            return sub
        return dict(sub)
    except Exception as exc:  # noqa: BLE001
        _LOG.info("subscription retrieve failed (%s): %s", subscription_id, exc)
        return None


def _stripe_resource_id(value: Any) -> Optional[str]:
    if value is None:
        return None
    if isinstance(value, str):
        cleaned = value.strip()
        return cleaned or None
    if isinstance(value, Mapping):
        cleaned = str(value.get("id") or "").strip()
        return cleaned or None
    cleaned = str(getattr(value, "id", "") or "").strip()
    return cleaned or None


def resolve_customer_payment_method(
    customer_id: str,
    *,
    subscription: Optional[Mapping[str, Any]] = None,
    checkout_session_id: Optional[str] = None,
) -> Optional[str]:
    """Find a chargeable card for a presale customer.

    ``card_saved_at`` in our DB only means checkout completed — Stripe may not
    have ``invoice_settings.default_payment_method`` set, especially when an
    old presale flow cancelled the trialing hold sub after card capture.
    """
    if not customer_id:
        return None
    try:
        stripe = _stripe()
    except StripeNotConfiguredError:
        return None

    try:
        customer = stripe.Customer.retrieve(
            customer_id,
            expand=["invoice_settings.default_payment_method"],
        )
        if isinstance(customer, dict):
            inv = customer.get("invoice_settings") or {}
        else:
            inv = getattr(customer, "invoice_settings", None) or {}
        pm = _stripe_resource_id(
            inv.get("default_payment_method")
            if isinstance(inv, dict)
            else getattr(inv, "default_payment_method", None)
        )
        if pm:
            return pm
    except Exception as exc:  # noqa: BLE001
        _LOG.info("customer PM lookup failed (%s): %s", customer_id, exc)

    if subscription:
        pm = _stripe_resource_id(subscription.get("default_payment_method"))
        if pm:
            return pm

    if checkout_session_id:
        session = retrieve_checkout_session(checkout_session_id)
        if session:
            for intent_key, retrieve in (
                ("setup_intent", stripe.SetupIntent.retrieve),
                ("payment_intent", stripe.PaymentIntent.retrieve),
            ):
                intent_ref = checkout_session_value(session, intent_key)
                intent_id = _stripe_resource_id(intent_ref)
                if not intent_id:
                    continue
                try:
                    intent = retrieve(intent_id, expand=["payment_method"])
                    pm = _stripe_resource_id(
                        checkout_session_value(intent, "payment_method")
                    )
                    if pm:
                        return pm
                except Exception as exc:  # noqa: BLE001
                    _LOG.info(
                        "%s PM lookup failed (%s): %s",
                        intent_key,
                        intent_id,
                        exc,
                    )

    try:
        methods = stripe.PaymentMethod.list(customer=customer_id, type="card", limit=5)
        for method in methods.data or []:
            pm = _stripe_resource_id(method)
            if pm:
                return pm
    except Exception as exc:  # noqa: BLE001
        _LOG.info("payment method list failed (%s): %s", customer_id, exc)

    return None


def create_2on1_presale_subscription(
    *,
    customer_id: str,
    phone: str,
    trial_end: Optional[int] = None,
    metadata: Mapping[str, str],
    payment_method_id: Optional[str] = None,
    subscription: Optional[Mapping[str, Any]] = None,
    checkout_session_id: Optional[str] = None,
) -> str:
    """Create a $100/mo subscription for a 2:1 presale lead.

    Pass ``trial_end`` to defer the first charge (presale reserve). Omit it to
    bill immediately (launch-day catch-up for stale/canceled subs).
    """
    stripe = _stripe()
    pm_id = payment_method_id or ensure_customer_default_payment_method(
        customer_id,
        subscription=subscription,
        checkout_session_id=checkout_session_id,
    )
    if not pm_id:
        raise ValueError("customer_missing_payment_method")

    params: Dict[str, Any] = {
        "customer": customer_id,
        "items": [{"price": _2on1_presale_price_id()}],
        "default_payment_method": pm_id,
        "metadata": dict(metadata),
    }
    if trial_end is not None:
        params["trial_end"] = int(trial_end)
    else:
        params["payment_behavior"] = "error_if_incomplete"
    sub = stripe.Subscription.create(**params)
    return str(sub.id)


def cancel_immediate_subscription(subscription_id: Optional[str]) -> None:
    """Best-effort immediate cancel — e.g. replacing a stale presale hold sub."""
    if not subscription_id:
        return
    try:
        stripe = _stripe()
    except StripeNotConfiguredError:
        return
    try:
        stripe.Subscription.cancel(str(subscription_id))
    except Exception as exc:  # noqa: BLE001
        _LOG.warning(
            "subscription immediate cancel failed (%s): %s",
            subscription_id,
            exc,
            exc_info=True,
        )


def cancel_subscription(
    subscription_id: str,
    *,
    at_period_end: bool = True,
) -> Dict[str, Any]:
    """Cancel a coaching subscription.

    ``at_period_end=True`` (default) keeps access until the paid period ends —
    Stripe stops future renewals and fires ``customer.subscription.updated`` now
    (then ``.deleted`` at period end). ``at_period_end=False`` ends it
    immediately and fires ``customer.subscription.deleted`` right away.

    Returns the updated Stripe subscription (dict-like). Raises on Stripe errors.
    """
    stripe = _stripe()
    if at_period_end:
        return stripe.Subscription.modify(
            subscription_id,
            cancel_at_period_end=True,
        )
    return stripe.Subscription.cancel(subscription_id)


def reactivate_subscription(subscription_id: str) -> Dict[str, Any]:
    """Undo a pending cancellation so the subscription can bill at trial/period end."""
    stripe = _stripe()
    return stripe.Subscription.modify(
        subscription_id,
        cancel_at_period_end=False,
        cancel_at="",
    )


_COACHING_RETENTION_COUPON_ID = "fitfo_coaching_stay_50_once"
_COACHING_COMMUNITY_INVITE_COUPON_ID = "fitfo_community_invite_50_once"


def _ensure_once_percent_coupon(
    *,
    coupon_id: str,
    percent_off: int,
    name: str,
    env_names: tuple[str, ...] = (),
) -> str:
    configured = _env(*env_names) if env_names else None
    if configured:
        return configured

    stripe = _stripe()
    try:
        stripe.Coupon.retrieve(coupon_id)
        return coupon_id
    except Exception:
        pass
    try:
        stripe.Coupon.create(
            id=coupon_id,
            percent_off=percent_off,
            duration="once",
            name=name,
        )
    except Exception:
        stripe.Coupon.retrieve(coupon_id)
    return coupon_id


def coaching_retention_coupon_id() -> str:
    """Coupon for cancel-retention: 50% off the next invoice only."""
    return _ensure_once_percent_coupon(
        coupon_id=_COACHING_RETENTION_COUPON_ID,
        percent_off=50,
        name="Stay — 50% off next month",
        env_names=("COACHING_RETENTION_COUPON_ID",),
    )


def coaching_community_invite_coupon_id() -> str:
    """Coupon for community invite reward: 50% off the next invoice only."""
    return _ensure_once_percent_coupon(
        coupon_id=_COACHING_COMMUNITY_INVITE_COUPON_ID,
        percent_off=50,
        name="Invite reward — 50% off next month",
        env_names=("COACHING_COMMUNITY_INVITE_COUPON_ID",),
    )


def ensure_coach_discount_coupon(
    *, percent_off: int, duration_months: Optional[int]
) -> str:
    """Create-or-retrieve a reusable Stripe coupon for coach discount links.

    ``duration_months``: None = forever, 1 = first invoice only, N = first N months.
    """
    pct = int(percent_off)
    if pct < 1 or pct > 100:
        raise ValueError("invalid_discount_pct")

    stripe = _stripe()
    if duration_months is None:
        coupon_id = f"fitfo_coach_pct{pct}_forever"
        create_kwargs: Dict[str, Any] = {
            "id": coupon_id,
            "percent_off": pct,
            "duration": "forever",
            "name": f"Coach discount {pct}% forever",
        }
    else:
        months = int(duration_months)
        if months <= 1:
            coupon_id = f"fitfo_coach_pct{pct}_once"
            create_kwargs = {
                "id": coupon_id,
                "percent_off": pct,
                "duration": "once",
                "name": f"Coach discount {pct}% first month",
            }
        else:
            coupon_id = f"fitfo_coach_pct{pct}_m{months}"
            create_kwargs = {
                "id": coupon_id,
                "percent_off": pct,
                "duration": "repeating",
                "duration_in_months": months,
                "name": f"Coach discount {pct}% × {months} mo",
            }

    try:
        stripe.Coupon.retrieve(coupon_id)
        return coupon_id
    except Exception:
        pass
    try:
        stripe.Coupon.create(**create_kwargs)
    except Exception:
        stripe.Coupon.retrieve(coupon_id)
    return coupon_id


def ensure_coach_intro_price_coupon(
    *,
    amount_off_cents: int,
    currency: str = "usd",
    intro_price_cents: int,
    price_cents: int,
) -> str:
    """Once coupon that makes the first invoice equal ``intro_price_cents``.

    Cached per (price, intro) so coaches with different monthly rates get the
    correct amount_off. Used for "$X first week" discount links.
    """
    amount_off = int(amount_off_cents)
    if amount_off < 1:
        raise ValueError("invalid_amount_off")
    cur = (currency or "usd").strip().lower() or "usd"
    coupon_id = (
        f"fitfo_coach_intro{int(intro_price_cents)}_p{int(price_cents)}_{cur}_once"
    )
    dollars = f"${int(intro_price_cents) / 100:.2f}".replace(".00", "")
    create_kwargs: Dict[str, Any] = {
        "id": coupon_id,
        "amount_off": amount_off,
        "currency": cur,
        "duration": "once",
        "name": f"Coach intro {dollars} first week",
    }
    stripe = _stripe()
    try:
        stripe.Coupon.retrieve(coupon_id)
        return coupon_id
    except Exception:
        pass
    try:
        stripe.Coupon.create(**create_kwargs)
    except Exception:
        stripe.Coupon.retrieve(coupon_id)
    return coupon_id


def _discount_coupon_id(item: Any) -> Optional[str]:
    """Best-effort coupon id from a Stripe Discount (legacy or Basil shape)."""
    if isinstance(item, str):
        return item
    if item is None:
        return None
    coupon = getattr(item, "coupon", None)
    if coupon is None and isinstance(item, dict):
        coupon = item.get("coupon")
    if coupon is None:
        source = getattr(item, "source", None) or (
            item.get("source") if isinstance(item, dict) else None
        )
        if source is not None:
            coupon = getattr(source, "coupon", None) or (
                source.get("coupon") if isinstance(source, dict) else None
            )
    if isinstance(coupon, str):
        return coupon
    if coupon is None:
        return None
    return getattr(coupon, "id", None) or (
        coupon.get("id") if isinstance(coupon, dict) else None
    )


def apply_subscription_once_coupon(
    subscription_id: str,
    coupon_id: str,
    *,
    clear_pending_cancel: bool = False,
) -> Dict[str, Any]:
    """Attach a duration=once coupon. Idempotent if already on the subscription."""
    stripe = _stripe()
    sub = stripe.Subscription.retrieve(subscription_id)
    existing = getattr(sub, "discounts", None) or []
    for item in existing:
        if _discount_coupon_id(item) == coupon_id:
            if clear_pending_cancel and getattr(sub, "cancel_at_period_end", False):
                return stripe.Subscription.modify(
                    subscription_id,
                    cancel_at_period_end=False,
                    cancel_at="",
                )
            return sub

    params: Dict[str, Any] = {"discounts": [{"coupon": coupon_id}]}
    if clear_pending_cancel:
        params["cancel_at_period_end"] = False
        params["cancel_at"] = ""
    return stripe.Subscription.modify(subscription_id, **params)


def apply_subscription_retention_discount(subscription_id: str) -> Dict[str, Any]:
    """Apply the one-time 50% coaching retention coupon and clear pending cancel."""
    return apply_subscription_once_coupon(
        subscription_id,
        coaching_retention_coupon_id(),
        clear_pending_cancel=True,
    )


def apply_subscription_community_invite_discount(subscription_id: str) -> Dict[str, Any]:
    """Apply the one-time 50% community-invite reward coupon."""
    return apply_subscription_once_coupon(
        subscription_id,
        coaching_community_invite_coupon_id(),
        clear_pending_cancel=False,
    )


def end_subscription_trial_now(subscription_id: str) -> Dict[str, Any]:
    """End a trialing subscription immediately — Stripe invoices the first period.

    Uses ``payment_behavior=error_if_incomplete`` so a declined card raises
    synchronously (HTTP 402 / CardError) instead of returning success while the
    invoice fails asynchronously — which left Growth counting false "charged".
    """
    stripe = _stripe()
    sub = stripe.Subscription.modify(
        subscription_id,
        trial_end="now",
        cancel_at_period_end=False,
        cancel_at="",
        payment_behavior="error_if_incomplete",
        expand=["latest_invoice.payment_intent"],
    )
    to_dict = getattr(sub, "to_dict", None)
    if callable(to_dict):
        return to_dict()
    if isinstance(sub, dict):
        return sub
    return dict(sub)


def subscription_launch_charge_succeeded(sub: Optional[Mapping[str, Any]]) -> bool:
    """True when ending a trial (or recreating) actually collected payment."""
    if not sub:
        return False
    status = str(sub.get("status") or "").strip()
    if status == "active":
        return True
    # Some API versions leave status briefly incomplete while PI succeeds.
    latest = sub.get("latest_invoice")
    if isinstance(latest, Mapping):
        inv_status = str(latest.get("status") or "").strip()
        if inv_status == "paid":
            return True
        pi = latest.get("payment_intent")
        if isinstance(pi, Mapping) and str(pi.get("status") or "") == "succeeded":
            return True
    return False


# ─── Customer payment history (coach lead profile) ───────────────────────


def _iso_from_unix(ts: Any) -> Optional[str]:
    try:
        n = int(ts)
    except (TypeError, ValueError):
        return None
    if n <= 0:
        return None
    from datetime import datetime, timezone

    return datetime.fromtimestamp(n, tz=timezone.utc).isoformat()


def _stripe_obj_dict(obj: Any) -> Dict[str, Any]:
    if obj is None:
        return {}
    to_dict = getattr(obj, "to_dict", None)
    if callable(to_dict):
        data = to_dict()
        return data if isinstance(data, dict) else {}
    if isinstance(obj, dict):
        return obj
    try:
        return dict(obj)
    except Exception:  # noqa: BLE001
        return {}


def list_customer_payment_history(
    customer_id: str, *, limit: int = 100
) -> List[Dict[str, Any]]:
    """Invoices + one-off charges for a Stripe customer, newest first.

    Dedupes charges that already belong to an invoice so subscription renewals
    show once. Caps at ``limit`` total rows (default 100).
    """
    customer_id = normalize_stripe_customer_id(customer_id) or ""
    if not customer_id:
        return []
    try:
        stripe = _stripe()
    except StripeNotConfiguredError:
        return []

    cap = max(1, min(int(limit), 100))
    items: List[Dict[str, Any]] = []
    invoice_ids: set[str] = set()
    invoice_charge_ids: set[str] = set()

    try:
        inv_page = stripe.Invoice.list(customer=customer_id, limit=min(cap, 100))
        for raw in inv_page.auto_paging_iter():
            inv = _stripe_obj_dict(raw)
            inv_id = str(inv.get("id") or "").strip()
            if not inv_id:
                continue
            invoice_ids.add(inv_id)
            charge_id = _stripe_resource_id(inv.get("charge"))
            if charge_id:
                invoice_charge_ids.add(charge_id)
            # Prefer amount_paid when settled; else amount_due for open/failed.
            status = str(inv.get("status") or "").strip() or "unknown"
            amount = inv.get("amount_paid") if status == "paid" else inv.get("amount_due")
            if amount is None:
                amount = inv.get("total") or inv.get("amount_paid") or 0
            desc = (inv.get("description") or "").strip()
            if not desc:
                lines = inv.get("lines") or {}
                data = lines.get("data") if isinstance(lines, dict) else None
                if isinstance(data, list) and data:
                    first = _stripe_obj_dict(data[0])
                    desc = (first.get("description") or "").strip()
            items.append(
                {
                    "id": inv_id,
                    "kind": "invoice",
                    "amount_cents": int(amount or 0),
                    "currency": str(inv.get("currency") or "usd").lower(),
                    "status": status,
                    "created_at": _iso_from_unix(inv.get("created")),
                    "description": desc or None,
                    "failure_message": None,
                    "hosted_invoice_url": inv.get("hosted_invoice_url") or None,
                    "receipt_url": None,
                    "subscription_id": _stripe_resource_id(inv.get("subscription")),
                    "payment_intent_id": _stripe_resource_id(inv.get("payment_intent")),
                }
            )
            if len(items) >= cap:
                break
    except Exception as exc:  # noqa: BLE001
        _LOG.warning("Invoice.list failed customer=%s: %s", customer_id, exc)

    if len(items) < cap:
        try:
            ch_page = stripe.Charge.list(customer=customer_id, limit=min(cap, 100))
            for raw in ch_page.auto_paging_iter():
                ch = _stripe_obj_dict(raw)
                ch_id = str(ch.get("id") or "").strip()
                if not ch_id or ch_id in invoice_charge_ids:
                    continue
                inv_ref = _stripe_resource_id(ch.get("invoice"))
                if inv_ref and inv_ref in invoice_ids:
                    continue
                outcome = ch.get("outcome") if isinstance(ch.get("outcome"), dict) else {}
                failure_message = (
                    (ch.get("failure_message") or "").strip()
                    or (outcome.get("seller_message") or "").strip()
                    or (outcome.get("reason") or "").strip()
                    or None
                )
                items.append(
                    {
                        "id": ch_id,
                        "kind": "charge",
                        "amount_cents": int(ch.get("amount") or 0),
                        "currency": str(ch.get("currency") or "usd").lower(),
                        "status": str(ch.get("status") or "").strip() or "unknown",
                        "created_at": _iso_from_unix(ch.get("created")),
                        "description": (ch.get("description") or "").strip() or None,
                        "failure_message": failure_message,
                        "hosted_invoice_url": None,
                        "receipt_url": ch.get("receipt_url") or None,
                        "subscription_id": None,
                        "payment_intent_id": _stripe_resource_id(ch.get("payment_intent")),
                    }
                )
                if len(items) >= cap:
                    break
        except Exception as exc:  # noqa: BLE001
            _LOG.warning("Charge.list failed customer=%s: %s", customer_id, exc)

    items.sort(key=lambda row: row.get("created_at") or "", reverse=True)
    return items[:cap]


# ─── Webhook verification (used in Slice 4) ──────────────────────────────


def webhook_secret() -> Optional[str]:
    return _env("COACHING_STRIPE_WEBHOOK_SECRET")


def construct_event(payload: bytes, signature: str) -> Dict[str, Any]:
    """Verify a Connect webhook signature and return the parsed event."""
    stripe = _stripe()
    secret = webhook_secret()
    if not secret:
        raise StripeNotConfiguredError("COACHING_STRIPE_WEBHOOK_SECRET is not set.")
    event = stripe.Webhook.construct_event(payload, signature, secret)
    # Handlers expect a plain dict (see test_stripe_construct_event). The Stripe
    # SDK returns StripeObject instances whose nested fields are also objects.
    if hasattr(event, "to_dict"):
        return event.to_dict()
    if isinstance(event, dict):
        return event
    return dict(event)
