"""Live Stripe metrics for the admin business dashboard."""

from __future__ import annotations

import logging
import time
from typing import Any, Dict

from app.services import stripe_billing

_LOG = logging.getLogger(__name__)

_THIRTY_DAYS_SEC = 30 * 24 * 60 * 60


def _subscription_mrr_cents(sub: Any) -> int:
    total = 0
    items = getattr(sub, "items", None)
    data = list(getattr(items, "data", None) or [])
    for item in data:
        price = getattr(item, "price", None)
        if not price:
            continue
        amount = int(getattr(price, "unit_amount", None) or 0)
        qty = int(getattr(item, "quantity", None) or 1)
        recurring = getattr(price, "recurring", None)
        interval = getattr(recurring, "interval", None) if recurring else "month"
        interval_count = int(getattr(recurring, "interval_count", None) or 1) if recurring else 1
        line = amount * qty
        divisor = max(1, interval_count)
        if interval == "month":
            total += line // divisor
        elif interval == "year":
            total += line // (12 * divisor)
        elif interval == "week":
            total += (line * 52) // (12 * divisor)
        elif interval == "day":
            total += (line * 365) // (12 * divisor)
    return total


def _balance_cents(balance: Any, currency: str = "usd") -> tuple[int, int]:
    available = 0
    pending = 0
    for entry in getattr(balance, "available", None) or []:
        if (getattr(entry, "currency", None) or "").lower() == currency:
            available += int(getattr(entry, "amount", None) or 0)
    for entry in getattr(balance, "pending", None) or []:
        if (getattr(entry, "currency", None) or "").lower() == currency:
            pending += int(getattr(entry, "amount", None) or 0)
    return available, pending


def get_stripe_business_metrics() -> Dict[str, Any]:
    """Pull subscription MRR, balance, and 30-day volume from Stripe."""
    if not stripe_billing.is_configured():
        return {
            "available": False,
            "configured": False,
            "mode": None,
            "active_subscriptions": None,
            "mrr_cents": None,
            "volume_30d_cents": None,
            "fees_30d_cents": None,
            "balance_available_cents": None,
            "balance_pending_cents": None,
            "currency": "usd",
        }

    mode = stripe_billing._key_mode(stripe_billing.secret_key())
    try:
        stripe = stripe_billing.stripe_client()
    except stripe_billing.StripeNotConfiguredError:
        return {
            "available": False,
            "configured": False,
            "mode": mode,
            "active_subscriptions": None,
            "mrr_cents": None,
            "volume_30d_cents": None,
            "fees_30d_cents": None,
            "balance_available_cents": None,
            "balance_pending_cents": None,
            "currency": "usd",
        }

    try:
        active_subscriptions = 0
        mrr_cents = 0
        for sub in stripe.Subscription.list(
            status="active",
            limit=100,
            expand=["data.items.data.price"],
        ).auto_paging_iter():
            active_subscriptions += 1
            mrr_cents += _subscription_mrr_cents(sub)

        since = int(time.time()) - _THIRTY_DAYS_SEC
        volume_30d_cents = 0
        fees_30d_cents = 0
        for txn in stripe.BalanceTransaction.list(
            created={"gte": since},
            limit=100,
        ).auto_paging_iter():
            amount = int(getattr(txn, "amount", None) or 0)
            fee = int(getattr(txn, "fee", None) or 0)
            txn_type = (getattr(txn, "type", None) or "").lower()
            if txn_type in ("charge", "payment") and amount > 0:
                volume_30d_cents += amount
            if fee > 0:
                fees_30d_cents += fee

        balance = stripe.Balance.retrieve()
        available, pending = _balance_cents(balance)

        return {
            "available": True,
            "configured": True,
            "mode": mode,
            "active_subscriptions": active_subscriptions,
            "mrr_cents": mrr_cents,
            "volume_30d_cents": volume_30d_cents,
            "fees_30d_cents": fees_30d_cents,
            "balance_available_cents": available,
            "balance_pending_cents": pending,
            "currency": "usd",
        }
    except Exception as exc:
        _LOG.warning("Stripe business metrics failed: %s", exc)
        return {
            "available": False,
            "configured": True,
            "mode": mode,
            "active_subscriptions": None,
            "mrr_cents": None,
            "volume_30d_cents": None,
            "fees_30d_cents": None,
            "balance_available_cents": None,
            "balance_pending_cents": None,
            "currency": "usd",
            "error": str(exc)[:200],
        }
