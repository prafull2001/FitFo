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
        event.get("request_id"),
        data.get("charge_id"),
        data.get("transaction_id"),
        (data.get("transaction") or {}).get("id") if isinstance(data.get("transaction"), Mapping) else None,
    )
    return f"commas_{raw}" if raw else ""


def _extract_metadata(data: Mapping[str, Any]) -> Dict[str, Any]:
    for key in ("metadata",):
        meta = data.get(key)
        if isinstance(meta, Mapping):
            return dict(meta)
    txn = data.get("transaction")
    if isinstance(txn, Mapping) and isinstance(txn.get("metadata"), Mapping):
        return dict(txn["metadata"])
    return {}


def _extract_email(data: Mapping[str, Any], metadata: Mapping[str, Any]) -> Optional[str]:
    fan = data.get("fan") if isinstance(data.get("fan"), Mapping) else {}
    customer = data.get("customer") if isinstance(data.get("customer"), Mapping) else {}
    return _first(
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
    sub = data.get("subscriber") if isinstance(data.get("subscriber"), Mapping) else {}
    return _first(
        data.get("subscription_id"),
        data.get("subscriber_id"),
        sub.get("id"),
    )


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

    _mark_event(event_id, f"commas:{event_type}")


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
    ref = _first(metadata.get("checkout_ref"), data.get("checkout_session_id"))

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

    # Tag the lead as Commas-sourced and keep the real Commas ids for reconciliation.
    phone = (metadata.get("phone") or "").strip()
    if phone:
        patch: Dict[str, Any] = {"payment_provider": "commas"}
        if ref:
            patch["commas_checkout_session_id"] = ref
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
        _record_transaction(
            coach_id=ledger_coach,
            gross_cents=amount_cents,
            currency="usd",
            kind="subscription_initial" if subscription_id else "one_time",
            buyer_email=email,
            stripe_event_id=event_id,
            stripe_checkout_session_id=ref,
            stripe_subscription_id=None,
        )
