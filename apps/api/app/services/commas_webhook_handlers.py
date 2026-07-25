"""Commas (Fanbasis) webhook handlers for coaching billing.

Commas fires ``payment.succeeded`` when a hosted checkout is paid (and on every
subscription renewal). We fulfill the same way the Stripe path does — mint the
2:1 community access code and ledger the sale — by reshaping the Commas payload
into the session-shaped mapping the existing fulfillment code already consumes.

The event dedupe reuses the ``coaching_stripe_events`` table (provider-neutral
despite the name), with a ``commas_`` prefix so ids never collide with Stripe.
"""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any, Dict, Mapping, Optional

from app.services.coaching_db import get_coaching_supabase
from app.services.coaching_webhook_handlers import (
    _2on1_ledger_coach_id,
    _event_seen,
    _mark_event,
    _record_transaction,
)

_LOG = logging.getLogger(__name__)


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _first(*vals: Any) -> Optional[str]:
    for v in vals:
        if v is None:
            continue
        s = str(v).strip()
        if s:
            return s
    return None


def _event_type(event: Mapping[str, Any]) -> str:
    return str(_first(event.get("event"), event.get("type"), "") or "").lower()


def _event_id(event: Mapping[str, Any], data: Mapping[str, Any]) -> str:
    raw = _first(
        event.get("id"),
        event.get("event_id"),
        # Public order id (ORD-XXXX-XXXX-XXXX) — the docs' recommended
        # idempotency key. Null for free-trial subscriptions, so never rely
        # on it alone.
        data.get("payment_id"),
        event.get("request_id"),
        data.get("charge_id"),
        data.get("transaction_id"),
        (data.get("transaction") or {}).get("id") if isinstance(data.get("transaction"), Mapping) else None,
    )
    return f"commas_{raw}" if raw else ""


def _extract_metadata(data: Mapping[str, Any]) -> Dict[str, Any]:
    # Documented shape: checkout-session metadata is echoed back nested under
    # data.api_metadata.data (NOT data.metadata). Older/alternate shapes are
    # kept as fallbacks.
    api_meta = data.get("api_metadata")
    if isinstance(api_meta, Mapping) and isinstance(api_meta.get("data"), Mapping):
        if api_meta["data"]:
            return dict(api_meta["data"])
    meta = data.get("metadata")
    if isinstance(meta, Mapping) and meta:
        return dict(meta)
    txn = data.get("transaction")
    if isinstance(txn, Mapping) and isinstance(txn.get("metadata"), Mapping):
        return dict(txn["metadata"])
    return {}


def _extract_email(data: Mapping[str, Any], metadata: Mapping[str, Any]) -> Optional[str]:
    # Documented shape: data.buyer.email. fan/customer/email are fallbacks.
    buyer = data.get("buyer") if isinstance(data.get("buyer"), Mapping) else {}
    fan = data.get("fan") if isinstance(data.get("fan"), Mapping) else {}
    customer = data.get("customer") if isinstance(data.get("customer"), Mapping) else {}
    return _first(
        buyer.get("email"),
        fan.get("email"),
        customer.get("email"),
        data.get("email"),
        metadata.get("buyer_email"),
    )


def _extract_amount_cents(data: Mapping[str, Any]) -> int:
    # Commas sends dollars in responses but cents on the way in. Accept either.
    if data.get("amount_cents") is not None:
        try:
            return int(data["amount_cents"])
        except (TypeError, ValueError):
            return 0
    for key in ("amount", "net_amount", "price"):
        val = data.get(key)
        if val is not None:
            try:
                return int(round(float(val) * 100))
            except (TypeError, ValueError):
                continue
    service = data.get("service")
    if isinstance(service, Mapping) and service.get("price") is not None:
        try:
            return int(round(float(service["price"]) * 100))
        except (TypeError, ValueError):
            return 0
    return 0


def _extract_subscription_id(data: Mapping[str, Any]) -> Optional[str]:
    # Documented shape: data.subscription.id (public hashid, e.g. "qYyEp").
    sub = data.get("subscription") if isinstance(data.get("subscription"), Mapping) else {}
    subber = data.get("subscriber") if isinstance(data.get("subscriber"), Mapping) else {}
    return _first(
        sub.get("id"),
        data.get("subscription_id"),
        data.get("subscriber_id"),
        subber.get("id"),
    )


def _is_renewal(data: Mapping[str, Any]) -> bool:
    """True when a payment.succeeded is a renewal, not the first charge.

    Commas fires payment.succeeded on every successful subscription bill;
    data.subscription.auto_renew_count is 0 on the initial payment and
    increments on each renewal.
    """
    sub = data.get("subscription") if isinstance(data.get("subscription"), Mapping) else {}
    try:
        return int(sub.get("auto_renew_count") or 0) > 0
    except (TypeError, ValueError):
        return False


# Refunds, disputes, and cancellations are handled MANUALLY for now — no
# automated revocation. These events are logged loudly so ops can act; the
# admin dashboard shows payment_provider so the right processor is obvious.
_MANUAL_OPS_EVENTS = {
    "refund.created",
    "dispute.created",
    "dispute.updated",
    "subscription.canceled",
    "subscription.past_due",
    "subscription.completed",
}


def handle_commas_event(event: Mapping[str, Any]) -> None:
    """Dispatch a verified Commas webhook. Idempotent; unknown events are ignored."""
    data = event.get("data") if isinstance(event.get("data"), Mapping) else event
    event_type = _event_type(event)
    event_id = _event_id(event, data)

    if not event_id:
        _LOG.warning("commas webhook missing event id; type=%s", event_type)
        return
    if _event_seen(event_id):
        return

    if event_type in ("payment.succeeded", "payment_succeeded", "charge.succeeded"):
        _fulfill_payment_succeeded(event_id, data)
    elif event_type in _MANUAL_OPS_EVENTS:
        metadata = _extract_metadata(data)
        _LOG.warning(
            "commas %s needs MANUAL handling: payment_id=%s subscription=%s "
            "buyer=%s amount=%s phone=%s",
            event_type,
            data.get("payment_id"),
            _extract_subscription_id(data),
            _extract_email(data, metadata),
            data.get("amount"),
            metadata.get("phone"),
        )

    try:
        _mark_event(event_id, f"commas:{event_type}")
    except Exception:  # noqa: BLE001
        # Concurrent duplicate delivery loses the insert race — fulfillment is
        # idempotent, so never turn this into a 500 (Commas would retry forever).
        _LOG.info("commas mark_event skipped (dup?) id=%s", event_id)


def _fulfill_payment_succeeded(event_id: str, data: Mapping[str, Any]) -> None:
    metadata = _extract_metadata(data)
    if str(metadata.get("2on1_launch")) != "true":
        # Only the 2:1 (Jacob & Nuno) flow runs on Commas today; other purchase
        # types stay on Stripe. Nothing to fulfill for an unrecognized session.
        _LOG.info("commas payment.succeeded ignored: no 2on1_launch metadata")
        return

    email = _extract_email(data, metadata)
    subscription_id = _extract_subscription_id(data)
    amount_cents = _extract_amount_cents(data)
    # Correlation ref stamped at checkout creation; the status poll reconciles
    # by it (stored in the provider-neutral stripe_checkout_session_id column).
    # Only trust our own cmref_ format — Commas' numeric session ids would never
    # match the browser's poll and must not clobber a previously stored ref.
    ref = _first(metadata.get("checkout_ref"))
    if ref and not ref.startswith("cmref_"):
        ref = None

    phone = (metadata.get("phone") or "").strip()
    if len(phone) < 7:
        # Money was taken but no access code can be minted — make this loud so
        # support can fulfill manually from the buyer email / payment id.
        _LOG.error(
            "commas payment.succeeded has no usable phone — access code NOT "
            "minted; manual fulfillment needed (payment_id=%s email=%s ref=%s)",
            data.get("payment_id"),
            email,
            ref,
        )

    # Reshape into the Stripe-session mapping fulfill_2on1_launch_paid consumes.
    synthetic_session: Dict[str, Any] = {
        "id": ref,
        "metadata": metadata,
        "customer_details": {"email": email} if email else {},
        "customer_email": email,
        "amount_total": amount_cents,
        "currency": "usd",
        "payment_status": "paid",
    }

    from app.services import coaching_public

    coaching_public.fulfill_2on1_launch_paid(synthetic_session)

    # Tag the lead as Commas-sourced and keep the real Commas ids for
    # reconciliation. (commas_checkout_session_id itself is stamped at checkout
    # creation — don't overwrite it with our cmref here.)
    if phone:
        patch: Dict[str, Any] = {"payment_provider": "commas"}
        if subscription_id:
            patch["commas_subscription_id"] = subscription_id
        try:
            get_coaching_supabase().table("coaching_2on1_presale_leads").update(
                patch
            ).eq("phone", phone).execute()
        except Exception:
            _LOG.warning("commas: lead provider tag failed phone=%s", phone, exc_info=True)

    ledger_coach = _2on1_ledger_coach_id()
    if ledger_coach:
        renewal = bool(subscription_id) and _is_renewal(data)
        if subscription_id:
            kind = "subscription_renewal" if renewal else "subscription_initial"
        else:
            kind = "one_time"
        _record_transaction(
            coach_id=ledger_coach,
            gross_cents=amount_cents,
            currency="usd",
            kind=kind,
            buyer_email=email,
            stripe_event_id=event_id,
            # Every renewal shares the same cmref, and the ledger has a unique
            # index on stripe_checkout_session_id — only the initial payment may
            # carry it, or renewal rows silently vanish on insert.
            stripe_checkout_session_id=None if renewal else ref,
            stripe_subscription_id=None,
            payment_provider="commas",
        )
