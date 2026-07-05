"""Live Stripe metrics for the admin business dashboard."""

from __future__ import annotations

import logging
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Iterable, Optional

import httpx

from app.services import stripe_billing

_LOG = logging.getLogger(__name__)

_SEVEN_DAYS_SEC = 7 * 24 * 60 * 60
_STRIPE_ANALYTICS_API_VERSION = "2026-04-22.preview"
_STRIPE_ANALYTICS_URL = "https://api.stripe.com/v2/data/analytics/metric_query"


def _empty_metrics(*, configured: bool, mode: Optional[str] = None, error: Optional[str] = None) -> Dict[str, Any]:
    out: Dict[str, Any] = {
        "available": False,
        "configured": configured,
        "mode": mode,
        "active_subscriptions": None,
        "mrr_cents": None,
        "arr_cents": None,
        "gross_volume_7d_cents": None,
        "net_volume_7d_cents": None,
        "fees_7d_cents": None,
        "new_customers_7d": None,
        "next_payout_cents": None,
        "balance_available_cents": None,
        "balance_pending_cents": None,
        "currency": "usd",
        "source": None,
    }
    if error:
        out["error"] = error[:200]
    return out


def _subscription_mrr_cents(sub: Any) -> int:
    """Fallback MRR when Stripe Analytics API is unavailable."""
    total = 0
    items = getattr(sub, "items", None)
    data = list(getattr(items, "data", None) or [])
    discount = getattr(sub, "discount", None)
    coupon = getattr(discount, "coupon", None) if discount else None
    percent_off = int(getattr(coupon, "percent_off", None) or 0) if coupon else 0
    amount_off = int(getattr(coupon, "amount_off", None) or 0) if coupon else 0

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
        if percent_off:
            line = line * (100 - percent_off) // 100
        if amount_off:
            line = max(0, line - amount_off)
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


def _iso_z(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _latest_metric_values(rows: Iterable[Any], names: Iterable[str]) -> Dict[str, int]:
    """Pick the newest analytics bucket and read metric values from it."""
    wanted = set(names)
    latest_ts: Optional[str] = None
    values: Dict[str, int] = {}

    for row in rows:
        timestamp = getattr(row, "timestamp", None) or (row.get("timestamp") if isinstance(row, dict) else None)
        if not timestamp:
            continue
        if latest_ts is None or timestamp > latest_ts:
            latest_ts = timestamp
            values = {}

        if timestamp != latest_ts:
            continue

        results = getattr(row, "results", None) or (row.get("results") if isinstance(row, dict) else None) or []
        for result in results:
            name = getattr(result, "name", None) or (result.get("name") if isinstance(result, dict) else None)
            if name not in wanted:
                continue
            value = getattr(result, "value", None) if not isinstance(result, dict) else result.get("value")
            values[name] = int(value or 0)

    return values


def _fetch_stripe_analytics_revenue(secret_key: str) -> tuple[Optional[int], Optional[int], Optional[str]]:
    """Return (mrr_cents, arr_cents, error) using Stripe's dashboard-equivalent metrics."""
    now = datetime.now(timezone.utc)
    body = {
        "metrics": [{"name": "revenue.mrr"}, {"name": "revenue.arr"}],
        "starts_at": _iso_z(now - timedelta(days=3)),
        "ends_at": _iso_z(now),
        "granularity": "day",
        "currency": "usd",
    }
    try:
        with httpx.Client(timeout=30.0) as client:
            resp = client.post(
                _STRIPE_ANALYTICS_URL,
                headers={
                    "Authorization": f"Bearer {secret_key}",
                    "Stripe-Version": _STRIPE_ANALYTICS_API_VERSION,
                    "Content-Type": "application/json",
                },
                json=body,
            )
        if resp.status_code >= 400:
            return None, None, f"analytics HTTP {resp.status_code}: {resp.text[:160]}"
        payload = resp.json()
        values = _latest_metric_values(payload.get("data") or [], ("revenue.mrr", "revenue.arr"))
        mrr = values.get("revenue.mrr")
        arr = values.get("revenue.arr")
        if mrr is None and arr is None:
            return None, None, "analytics returned no MRR/ARR rows"
        if arr is None and mrr is not None:
            arr = mrr * 12
        return mrr, arr, None
    except Exception as exc:
        return None, None, str(exc)[:160]


def _fallback_subscription_metrics(stripe: Any) -> tuple[int, int]:
    """Manual MRR/ARR when Analytics API is unavailable (active + past_due only)."""
    active_subscriptions = 0
    mrr_cents = 0
    for status in ("active", "past_due"):
        for sub in stripe.Subscription.list(
            status=status,
            limit=100,
            expand=["data.items.data.price"],
        ).auto_paging_iter():
            active_subscriptions += 1
            mrr_cents += _subscription_mrr_cents(sub)
    return active_subscriptions, mrr_cents


def _volume_7d(stripe: Any, since: int) -> tuple[int, int, int]:
    gross_volume_7d_cents = 0
    net_volume_7d_cents = 0
    fees_7d_cents = 0
    for txn in stripe.BalanceTransaction.list(
        created={"gte": since},
        limit=100,
    ).auto_paging_iter():
        category = (getattr(txn, "reporting_category", None) or "").lower()
        amount = int(getattr(txn, "amount", None) or 0)
        txn_net = int(getattr(txn, "net", None) or 0)
        fee = int(getattr(txn, "fee", None) or 0)
        if category == "charge":
            gross_volume_7d_cents += amount
            net_volume_7d_cents += txn_net
            if fee > 0:
                fees_7d_cents += fee
        elif category in ("refund", "dispute"):
            gross_volume_7d_cents += amount
            net_volume_7d_cents += txn_net
    return gross_volume_7d_cents, net_volume_7d_cents, fees_7d_cents


def _new_customers_7d(stripe: Any, since: int) -> int:
    count = 0
    for _ in stripe.Customer.list(created={"gte": since}, limit=100).auto_paging_iter():
        count += 1
    return count


def _next_payout_cents(stripe: Any) -> int:
    total = 0
    for status in ("pending", "in_transit"):
        for payout in stripe.Payout.list(status=status, limit=20).auto_paging_iter():
            total += int(getattr(payout, "amount", None) or 0)
    return total


def get_stripe_business_metrics() -> Dict[str, Any]:
    """Pull Stripe dashboard metrics: MRR/ARR, 7d volume, balance, payouts."""
    if not stripe_billing.is_configured():
        return _empty_metrics(configured=False)

    mode = stripe_billing._key_mode(stripe_billing.secret_key())
    secret_key = stripe_billing.secret_key()
    if not secret_key:
        return _empty_metrics(configured=False, mode=mode)

    try:
        stripe = stripe_billing.stripe_client()
    except stripe_billing.StripeNotConfiguredError:
        return _empty_metrics(configured=False, mode=mode)

    try:
        mrr_cents, arr_cents, analytics_error = _fetch_stripe_analytics_revenue(secret_key)
        source = "stripe_analytics"
        active_subscriptions = None

        if mrr_cents is None:
            active_subscriptions, mrr_cents = _fallback_subscription_metrics(stripe)
            arr_cents = mrr_cents * 12
            source = "subscription_fallback"
            if analytics_error:
                _LOG.info("Stripe analytics unavailable, using subscription fallback: %s", analytics_error)
        else:
            active_subscriptions = 0
            for status in ("active", "past_due"):
                for _sub in stripe.Subscription.list(status=status, limit=100).auto_paging_iter():
                    active_subscriptions += 1

        since = int(time.time()) - _SEVEN_DAYS_SEC
        gross_volume_7d_cents, net_volume_7d_cents, fees_7d_cents = _volume_7d(stripe, since)
        new_customers_7d = _new_customers_7d(stripe, since)
        next_payout_cents = _next_payout_cents(stripe)

        balance = stripe.Balance.retrieve()
        available, pending = _balance_cents(balance)

        return {
            "available": True,
            "configured": True,
            "mode": mode,
            "active_subscriptions": active_subscriptions,
            "mrr_cents": mrr_cents,
            "arr_cents": arr_cents,
            "gross_volume_7d_cents": gross_volume_7d_cents,
            "net_volume_7d_cents": net_volume_7d_cents,
            "fees_7d_cents": fees_7d_cents,
            "new_customers_7d": new_customers_7d,
            "next_payout_cents": next_payout_cents,
            "balance_available_cents": available,
            "balance_pending_cents": pending,
            "currency": "usd",
            "source": source,
        }
    except Exception as exc:
        _LOG.warning("Stripe business metrics failed: %s", exc)
        return _empty_metrics(configured=True, mode=mode, error=str(exc))
