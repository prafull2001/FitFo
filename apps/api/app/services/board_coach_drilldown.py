"""Admin data board — single-coach drilldown.

The coaching section (board_coaching) is the per-coach operating TABLE; this
module answers the follow-up question when one coach is selected: what does
their subscription business actually look like right now?

Everything here reads live tables directly (no SQL migration required):

  * subscriptions — coaching_entitlements × coaching_offers, the same source
    and MRR formula as sql/219_board_monetization.sql (month → amount_cents,
    year → amount_cents / 12, access_active = true), so the sum of per-coach
    MRR reconciles with the company monetization board by construction.
  * offers — each offer's price, interval, and live subscriber count.
  * escrow — coaching_payment_allocations grouped by escrow_status.
  * recent transactions — last 10 money movements for the coach.

Contract (app/routers/admin_board.py): never raise; degrade per block.
"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from app.services.board_window import is_board_all_time, normalize_board_days
from app.services.coaching_db import get_coaching_supabase

logger = logging.getLogger(__name__)


def _int(value: Any, default: int = 0) -> int:
    try:
        return int(value) if value is not None else default
    except (TypeError, ValueError):
        return default


def _parse_ts(raw: Any) -> Optional[datetime]:
    text = str(raw or "").strip()
    if not text:
        return None
    try:
        parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def _monthly_cents(offer: Dict[str, Any] | None) -> Optional[float]:
    """sql/219's ent_monthly: month → amount; year → amount/12; else None."""
    if not offer:
        return None
    interval = str(offer.get("billing_interval") or "").strip().lower()
    amount = _int(offer.get("amount_cents"))
    if amount <= 0:
        return None
    if interval == "month":
        return float(amount)
    if interval == "year":
        return amount / 12.0
    return None


def get_coach_drilldown(coach_id: str, days: int = 30) -> Dict[str, Any]:
    window = normalize_board_days(days)
    cutoff = (
        None
        if is_board_all_time(days)
        else datetime.now(timezone.utc) - timedelta(days=window)
    )

    try:
        supa = get_coaching_supabase()
    except Exception as exc:  # noqa: BLE001
        return {"available": False, "unavailable_reason": f"Supabase unavailable: {exc}"}

    # ── Coach identity ──────────────────────────────────────────────────
    try:
        coach_rows = (
            supa.table("coaching_coaches")
            .select("id, name, handle, brand_name, platform_fee_bps")
            .eq("id", coach_id)
            .limit(1)
            .execute()
            .data
            or []
        )
    except Exception as exc:  # noqa: BLE001
        return {"available": False, "unavailable_reason": f"Coach lookup failed: {exc}"}
    if not coach_rows:
        return {"available": False, "unavailable_reason": "Coach not found."}
    coach_row = coach_rows[0]
    coach = {
        "id": str(coach_row.get("id")),
        "name": coach_row.get("name"),
        "handle": coach_row.get("handle"),
        "brand_name": coach_row.get("brand_name"),
        "platform_fee_bps": _int(coach_row.get("platform_fee_bps"), 3000),
    }

    payload: Dict[str, Any] = {"available": True, "coach": coach}

    # ── Offers (price book) ─────────────────────────────────────────────
    offers_by_id: Dict[str, Dict[str, Any]] = {}
    try:
        offer_rows = (
            supa.table("coaching_offers")
            .select(
                "id, slug, offer_type, amount_cents, currency, billing_interval, active, tier"
            )
            .eq("coach_id", coach_id)
            .execute()
            .data
            or []
        )
        offers_by_id = {str(row.get("id")): row for row in offer_rows}
    except Exception as exc:  # noqa: BLE001
        logger.info("coach drilldown offers failed coach=%s: %s", coach_id, exc)
        payload["offers_error"] = str(exc)
        offer_rows = []

    # ── Entitlements (the subscription book) ────────────────────────────
    try:
        ent_rows = (
            supa.table("coaching_entitlements")
            .select(
                "id, status, access_active, tier, payment_provider, granted_at, "
                "revoked_at, offer_id"
            )
            .eq("coach_id", coach_id)
            .limit(10_000)
            .execute()
            .data
            or []
        )
    except Exception as exc:  # noqa: BLE001
        logger.info("coach drilldown entitlements failed coach=%s: %s", coach_id, exc)
        payload["subscriptions"] = {"error": str(exc)}
        ent_rows = None

    if ent_rows is not None:
        by_status: Dict[str, int] = {}
        by_provider: Dict[str, int] = {}
        by_tier: Dict[str, int] = {}
        active_subs_by_offer: Dict[str, int] = {}
        active_total = 0
        mrr_cents = 0.0
        new_in_window = 0
        churned_in_window = 0

        for row in ent_rows:
            status = str(row.get("status") or "unknown")
            by_status[status] = by_status.get(status, 0) + 1

            granted = _parse_ts(row.get("granted_at"))
            revoked = _parse_ts(row.get("revoked_at"))
            if granted and (cutoff is None or granted >= cutoff):
                new_in_window += 1
            if revoked and (cutoff is None or revoked >= cutoff):
                churned_in_window += 1

            if not row.get("access_active"):
                continue
            active_total += 1
            # NULL provider means Stripe (sql/198).
            provider = str(row.get("payment_provider") or "stripe")
            by_provider[provider] = by_provider.get(provider, 0) + 1
            tier = str(row.get("tier") or "untiered")
            by_tier[tier] = by_tier.get(tier, 0) + 1

            offer_id = str(row.get("offer_id") or "")
            if offer_id:
                active_subs_by_offer[offer_id] = active_subs_by_offer.get(offer_id, 0) + 1
            monthly = _monthly_cents(offers_by_id.get(offer_id))
            if monthly is not None:
                mrr_cents += monthly

        payload["subscriptions"] = {
            "active_total": active_total,
            "mrr_cents": round(mrr_cents),
            "by_status": by_status,
            "by_provider": by_provider,
            "by_tier": by_tier,
            "new_in_window": new_in_window,
            "churned_in_window": churned_in_window,
        }
        payload["offers"] = [
            {
                "id": str(row.get("id")),
                "slug": row.get("slug"),
                "offer_type": row.get("offer_type"),
                "amount_cents": _int(row.get("amount_cents")),
                "currency": row.get("currency"),
                "billing_interval": row.get("billing_interval"),
                "active": bool(row.get("active")),
                "tier": row.get("tier"),
                "active_subscribers": active_subs_by_offer.get(str(row.get("id")), 0),
            }
            for row in offer_rows
        ]

    # ── Escrow position ─────────────────────────────────────────────────
    try:
        alloc_rows = (
            supa.table("coaching_payment_allocations")
            .select("amount_cents, escrow_status")
            .eq("coach_id", coach_id)
            .limit(10_000)
            .execute()
            .data
            or []
        )
        escrow: Dict[str, Dict[str, int]] = {}
        for row in alloc_rows:
            status = str(row.get("escrow_status") or "unknown")
            bucket = escrow.setdefault(status, {"count": 0, "cents": 0})
            bucket["count"] += 1
            bucket["cents"] += _int(row.get("amount_cents"))
        payload["escrow"] = escrow
    except Exception as exc:  # noqa: BLE001
        logger.info("coach drilldown escrow failed coach=%s: %s", coach_id, exc)
        payload["escrow"] = {}

    # ── Recent money movements ──────────────────────────────────────────
    try:
        txn_rows = (
            supa.table("coaching_transactions")
            .select(
                "id, kind, status, gross_cents, platform_fee_cents, net_cents, "
                "refunded_cents, payment_provider, created_at"
            )
            .eq("coach_id", coach_id)
            .order("created_at", desc=True)
            .limit(10)
            .execute()
            .data
            or []
        )
        payload["recent_transactions"] = [
            {
                "id": str(row.get("id")),
                "kind": row.get("kind"),
                "status": row.get("status"),
                "gross_cents": _int(row.get("gross_cents")),
                "platform_fee_cents": _int(row.get("platform_fee_cents")),
                "net_cents": _int(row.get("net_cents")),
                "refunded_cents": _int(row.get("refunded_cents")),
                "payment_provider": row.get("payment_provider") or "stripe",
                "created_at": row.get("created_at"),
            }
            for row in txn_rows
        ]
    except Exception as exc:  # noqa: BLE001
        logger.info("coach drilldown transactions failed coach=%s: %s", coach_id, exc)
        payload["recent_transactions"] = []

    return payload
