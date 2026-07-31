"""Admin data board — Monetization section.

MRR/ARR by line of business, coaching GMV/take, trial conversion, plan/price
performance, ARPU/ARPPU/LTV, refunds, payment-failure recovery, promo/discount
load, and escrow position.

Design, matching community_growth_metrics.py:
  - All SQL aggregation lives in one RPC, ``board_monetization_metrics``
    (sql/219_board_monetization.sql). This module calls it and reshapes the
    row into the board payload; it never raises.
  - Where a correct, already-shipped service exists
    (admin_revenuecat_metrics.get_revenuecat_business_metrics,
    admin_stripe_metrics.get_stripe_business_metrics,
    admin_business.list_failed_payments), this module CALLS it rather than
    recomputing the same numbers a second, possibly-inconsistent way. Those
    three are live-API snapshots with no history table behind them, so they
    have no "prior period" — this module reports that plainly (prior_*
    fields are null) instead of fabricating a delta.
  - If migration 219 has not landed yet, the RPC call fails and this module
    still returns the RevenueCat / Stripe / failed-payments cards (which do
    not depend on the migration) with ``degraded: True`` and a reason naming
    the migration, rather than blanking the whole section.

Money: every *_cents field in this payload is an integer number of US cents.
The RPC already normalizes coaching_transactions / coaching_entitlements /
coaching_payment_allocations cents columns (verified against their creating
migrations — see sql/219_board_monetization.sql's header comment). RevenueCat
cents come from admin_revenuecat_metrics, which itself documents that RC
Charts API money metrics are cents. Stripe cents come from admin_stripe_metrics,
which reads raw Stripe amounts (already minor units) unmodified.
"""

from __future__ import annotations

import logging
from typing import Any, Dict, List, Optional

from app.services import supabase_db
from app.services.admin_business import list_failed_payments
from app.services.admin_revenuecat_metrics import (
    get_revenuecat_active_user_metrics,
    get_revenuecat_business_metrics,
)
from app.services.admin_stripe_metrics import get_stripe_business_metrics
from app.services.board_window import normalize_board_days
from app.services.community_growth_metrics import get_community_growth_metrics

logger = logging.getLogger(__name__)

_DEGRADED_REASON = (
    "board_monetization_metrics() RPC is missing — apply "
    "sql/219_board_monetization.sql on Supabase. Showing RevenueCat/Stripe "
    "live snapshots and failed-payments in the meantime."
)


def _num(value: Any) -> Optional[float]:
    """Cast a Postgres numeric/bigint (arrives as str/Decimal/int/None) to float."""
    if value is None:
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _int0(value: Any) -> int:
    if value is None:
        return 0
    try:
        return int(round(float(value)))
    except (TypeError, ValueError):
        return 0


def _pct(numerator: Optional[float], denominator: Optional[float]) -> Optional[float]:
    if numerator is None or denominator is None or denominator == 0:
        return None
    return round((numerator / denominator) * 100, 2)


def _safe_call(name: str, fn, *args, **kwargs) -> Optional[Dict[str, Any]]:
    """Call a fallback metrics function; never let it take the board down."""
    try:
        return fn(*args, **kwargs)
    except Exception as exc:  # noqa: BLE001 — this card degrades, not the board
        logger.warning("board_monetization: %s failed: %s", name, exc)
        return None


def _call_rpc(window: int) -> Optional[Dict[str, Any]]:
    try:
        result = (
            supabase_db.get_supabase()
            .rpc("board_monetization_metrics", {"p_days": window})
            .execute()
        )
    except Exception as exc:  # noqa: BLE001 — degrade, handled by caller
        logger.warning("board_monetization_metrics RPC failed: %s", exc)
        return None

    row: Any = result.data
    if isinstance(row, list):
        row = row[0] if row else None
    if not isinstance(row, dict):
        logger.warning("board_monetization_metrics RPC returned no usable row")
        return None
    return row


def _plan_rows_from_rpc(raw: Any, *, total_mrr_cents: float) -> List[Dict[str, Any]]:
    rows = raw if isinstance(raw, list) else []
    out: List[Dict[str, Any]] = []
    for r in rows:
        if not isinstance(r, dict):
            continue
        mrr_contribution = _num(r.get("mrr_contribution_cents"))
        out.append(
            {
                "source": r.get("source"),
                "id": r.get("id"),
                "name": r.get("name"),
                "offer_type": r.get("offer_type"),
                "billing_interval": r.get("billing_interval"),
                "tier": r.get("tier"),
                "price_cents": _int0(r.get("price_cents")) if r.get("price_cents") is not None else None,
                "subscribers": _int0(r.get("subscribers")),
                "revenue_window_cents": (
                    _int0(r.get("revenue_window_cents"))
                    if r.get("revenue_window_cents") is not None
                    else None
                ),
                "mrr_contribution_cents": (
                    round(mrr_contribution) if mrr_contribution is not None else None
                ),
                "share_of_mrr_pct": _pct(mrr_contribution, total_mrr_cents),
                "churn_rate_pct": _num(r.get("churn_rate_pct")),
            }
        )
    return out


def _revenue_series_from_rpc(raw: Any) -> List[Dict[str, Any]]:
    points = raw if isinstance(raw, list) else []
    out: List[Dict[str, Any]] = []
    running = 0
    for p in points:
        if not isinstance(p, dict):
            continue
        gross = _int0(p.get("gross_cents"))
        running += gross
        out.append(
            {
                "bucket_start": p.get("bucket_start"),
                "label": p.get("label"),
                "gross_cents": gross,
                "cumulative_cents": running,
            }
        )
    return out


def _by_provider_from_rpc(raw: Any) -> List[Dict[str, Any]]:
    rows = raw if isinstance(raw, list) else []
    out: List[Dict[str, Any]] = []
    for r in rows:
        if isinstance(r, dict):
            out.append(r)
    return out


def get_monetization_board(*, days: int = 30) -> Dict[str, Any]:
    """MRR/ARR, GMV, trial conversion, plan mix, refunds, ARPU/LTV, escrow.

    Never raises. Degrades field-by-field: each upstream source (RC, Stripe,
    the RPC, failed-payments, community growth) is called independently, so
    one outage never blanks the others.
    """
    try:
        window = normalize_board_days(days)

        rc = _safe_call("revenuecat", get_revenuecat_business_metrics) or {}
        stripe = _safe_call("stripe", get_stripe_business_metrics) or {}
        failed = _safe_call("failed_payments", list_failed_payments) or {}
        community = (
            _safe_call("community_growth", get_community_growth_metrics, days=window) or {}
        )

        rpc_row = _call_rpc(window)
        rpc_available = rpc_row is not None

        # ---- RevenueCat (app subscriptions) — snapshot, no prior period. ----
        app_mrr_cents = _num(rc.get("mrr_cents"))
        app_arr_cents = _num(rc.get("arr_cents"))
        app_active_subscriptions = rc.get("active_subscriptions")
        app_active_trials = rc.get("active_trials")
        app_available = bool(rc.get("available"))

        # ---- Coaching Stripe subscriptions — live snapshot from Stripe. ----
        coaching_stripe_mrr_cents = _num(stripe.get("mrr_cents"))
        coaching_stripe_arr_cents = _num(stripe.get("arr_cents"))
        coaching_stripe_active_subscriptions = stripe.get("active_subscriptions")
        coaching_stripe_available = bool(stripe.get("available"))

        # ---- RPC-dependent metrics ----
        coaching_mrr_by_provider = _by_provider_from_rpc(
            rpc_row.get("coaching_mrr_by_provider") if rpc_row else None
        )
        coaching_commas_mrr_cents = 0.0
        for row in coaching_mrr_by_provider:
            if str(row.get("provider") or "").lower() == "commas":
                coaching_commas_mrr_cents = _num(row.get("mrr_cents")) or 0.0

        # Total MRR headline: RevenueCat (app) + live Stripe coaching MRR +
        # Commas coaching MRR (Commas has no live billing-metrics API, so the
        # RPC's catalog-price estimate is the only signal for that slice).
        # Using admin_stripe_metrics' live number for the Stripe slice (instead
        # of the RPC's catalog-price entitlements sum) avoids double counting
        # and is more accurate — it reflects actual Stripe subscription prices
        # including any active coupons, which the offer catalog price ignores.
        total_mrr_cents = (app_mrr_cents or 0.0) + (coaching_stripe_mrr_cents or 0.0) + coaching_commas_mrr_cents
        total_arr_cents = total_mrr_cents * 12 if total_mrr_cents else None

        coaching_gmv_cents = _int0(rpc_row.get("coaching_gmv_cents")) if rpc_row else 0
        prior_coaching_gmv_cents = _int0(rpc_row.get("prior_coaching_gmv_cents")) if rpc_row else None
        coaching_platform_fee_cents = _int0(rpc_row.get("coaching_platform_fee_cents")) if rpc_row else 0
        coaching_net_payout_cents = _int0(rpc_row.get("coaching_net_payout_cents")) if rpc_row else 0
        coaching_txn_count = _int0(rpc_row.get("coaching_txn_count")) if rpc_row else 0
        prior_coaching_txn_count = _int0(rpc_row.get("prior_coaching_txn_count")) if rpc_row else None
        coaching_take_rate_pct = _pct(coaching_platform_fee_cents, coaching_gmv_cents) if rpc_row else None

        refund_count = _int0(rpc_row.get("refund_count")) if rpc_row else 0
        refund_amount_cents = _int0(rpc_row.get("refund_amount_cents")) if rpc_row else 0
        prior_refund_count = _int0(rpc_row.get("prior_refund_count")) if rpc_row else None
        prior_refund_amount_cents = _int0(rpc_row.get("prior_refund_amount_cents")) if rpc_row else None
        # Refund rate off gross: coaching_gmv_cents is already net of refunds,
        # so (gmv + refunded) approximates gross-before-refund.
        refund_rate_pct = (
            _pct(refund_amount_cents, coaching_gmv_cents + refund_amount_cents) if rpc_row else None
        )
        prior_refund_rate_pct = (
            _pct(prior_refund_amount_cents, (prior_coaching_gmv_cents or 0) + (prior_refund_amount_cents or 0))
            if rpc_row and prior_coaching_gmv_cents is not None
            else None
        )

        coaching_mrr_cents = _num(rpc_row.get("coaching_mrr_cents")) if rpc_row else None
        coaching_new_mrr_cents = _num(rpc_row.get("coaching_new_mrr_cents")) if rpc_row else None
        coaching_churned_mrr_cents = _num(rpc_row.get("coaching_churned_mrr_cents")) if rpc_row else None
        coaching_net_new_mrr_cents = _num(rpc_row.get("coaching_net_new_mrr_cents")) if rpc_row else None

        trials_started = _int0(rpc_row.get("trials_started")) if rpc_row else 0
        trials_reached_end = _int0(rpc_row.get("trials_reached_end")) if rpc_row else 0
        trials_converted = _int0(rpc_row.get("trials_converted")) if rpc_row else 0
        trials_still_active = _int0(rpc_row.get("trials_still_active")) if rpc_row else 0
        trials_expired_no_convert = _int0(rpc_row.get("trials_expired_no_convert")) if rpc_row else 0
        prior_trials_started = _int0(rpc_row.get("prior_trials_started")) if rpc_row else None
        prior_trials_converted = _int0(rpc_row.get("prior_trials_converted")) if rpc_row else None
        trial_conversion_rate_pct = _pct(trials_converted, trials_started) if rpc_row else None
        prior_trial_conversion_rate_pct = (
            _pct(prior_trials_converted, prior_trials_started) if rpc_row else None
        )
        median_days_to_convert = _num(rpc_row.get("median_days_to_convert")) if rpc_row else None

        plan_rows = (
            _plan_rows_from_rpc(rpc_row.get("plan_rows"), total_mrr_cents=total_mrr_cents)
            if rpc_row
            else []
        )
        revenue_series = _revenue_series_from_rpc(rpc_row.get("revenue_series")) if rpc_row else []
        coaching_gmv_by_provider = (
            _by_provider_from_rpc(rpc_row.get("coaching_gmv_by_provider")) if rpc_row else []
        )

        paying_users_coaching = _int0(rpc_row.get("paying_users_coaching")) if rpc_row else 0
        paying_users_total = paying_users_coaching + _int0(app_active_subscriptions)

        # ---- ARPU / ARPPU / LTV (stated assumptions) ----
        mau = community.get("mau") if community.get("available") else None
        rc_active = _safe_call("revenuecat_active_users", get_revenuecat_active_user_metrics, days=window)
        if rc_active and rc_active.get("available") and rc_active.get("mau"):
            mau = rc_active["mau"]
        arpu_cents = (total_mrr_cents / mau) if (mau and total_mrr_cents) else None
        arppu_cents = (
            (total_mrr_cents / paying_users_total) if (paying_users_total and total_mrr_cents) else None
        )

        # Monthly churn-rate assumption for LTV: coaching MRR churn only
        # (RevenueCat exposes no MRR-movement/history table to compute an
        # app-specific rate the same way), normalized to a 30-day month.
        monthly_churn_rate_pct: Optional[float] = None
        if rpc_row and coaching_new_mrr_cents is not None and coaching_churned_mrr_cents is not None and coaching_mrr_cents is not None:
            start_mrr_cents = coaching_mrr_cents - coaching_new_mrr_cents + coaching_churned_mrr_cents
            if start_mrr_cents > 0:
                raw_churn_pct = (coaching_churned_mrr_cents / start_mrr_cents) * 100
                monthly_churn_rate_pct = round(raw_churn_pct * (30.0 / window), 2)

        ltv_cents: Optional[float] = None
        if arpu_cents is not None and monthly_churn_rate_pct and monthly_churn_rate_pct > 0:
            ltv_cents = round(arpu_cents / (monthly_churn_rate_pct / 100), 2)

        # ---- Failed payments / recovery (reused from admin_business) ----
        failed_rows = failed.get("failed_payments") or []
        failed_payments_count = int(failed.get("count") or 0)
        failed_payments_value_cents: Optional[int] = None
        parsed_any = False
        total_cents = 0
        for row in failed_rows:
            label = row.get("amount_label")
            if not isinstance(label, str) or not label.startswith("$"):
                continue
            cleaned = label.replace("$", "").replace(",", "").strip()
            try:
                total_cents += int(round(float(cleaned) * 100))
                parsed_any = True
            except ValueError:
                continue
        if parsed_any:
            failed_payments_value_cents = total_cents

        payload: Dict[str, Any] = {
            "available": True,
            "days": window,
            # Total MRR/ARR headline (see comment above on how it's assembled).
            "total_mrr_cents": round(total_mrr_cents) if total_mrr_cents else 0,
            "total_arr_cents": round(total_arr_cents) if total_arr_cents else 0,
            "prior_total_mrr_cents": None,  # snapshot sources have no history
            # RevenueCat — app subscriptions.
            "app_mrr_cents": round(app_mrr_cents) if app_mrr_cents is not None else None,
            "app_arr_cents": round(app_arr_cents) if app_arr_cents is not None else None,
            "app_active_subscriptions": app_active_subscriptions,
            "app_active_trials": app_active_trials,
            "app_available": app_available,
            "app_source": rc.get("source"),
            # Coaching Stripe subscriptions (live).
            "coaching_stripe_mrr_cents": (
                round(coaching_stripe_mrr_cents) if coaching_stripe_mrr_cents is not None else None
            ),
            "coaching_stripe_arr_cents": (
                round(coaching_stripe_arr_cents) if coaching_stripe_arr_cents is not None else None
            ),
            "coaching_stripe_active_subscriptions": coaching_stripe_active_subscriptions,
            "coaching_stripe_available": coaching_stripe_available,
            # Coaching MRR movement (catalog-price basis, Stripe + Commas
            # combined — the only slice with a real grant/revoke event log).
            "coaching_mrr_cents": round(coaching_mrr_cents) if coaching_mrr_cents is not None else None,
            "coaching_new_mrr_cents": (
                round(coaching_new_mrr_cents) if coaching_new_mrr_cents is not None else None
            ),
            "coaching_churned_mrr_cents": (
                round(coaching_churned_mrr_cents) if coaching_churned_mrr_cents is not None else None
            ),
            "coaching_net_new_mrr_cents": (
                round(coaching_net_new_mrr_cents) if coaching_net_new_mrr_cents is not None else None
            ),
            "coaching_mrr_by_provider": coaching_mrr_by_provider,
            # Coaching GMV / take.
            "coaching_gmv_cents": coaching_gmv_cents,
            "prior_coaching_gmv_cents": prior_coaching_gmv_cents,
            "coaching_refunded_in_gmv_cents": _int0(rpc_row.get("coaching_refunded_cents")) if rpc_row else 0,
            "coaching_platform_fee_cents": coaching_platform_fee_cents,
            "coaching_net_payout_cents": coaching_net_payout_cents,
            "coaching_take_rate_pct": coaching_take_rate_pct,
            "coaching_txn_count": coaching_txn_count,
            "prior_coaching_txn_count": prior_coaching_txn_count,
            "coaching_gmv_by_provider": coaching_gmv_by_provider,
            "revenue_series": revenue_series,
            # Trial -> paid funnel (app subscriptions; subscription_state).
            "trials_started": trials_started,
            "trials_reached_end": trials_reached_end,
            "trials_converted": trials_converted,
            "trials_still_active": trials_still_active,
            "trials_expired_no_convert": trials_expired_no_convert,
            "prior_trials_started": prior_trials_started,
            "prior_trials_converted": prior_trials_converted,
            "trial_conversion_rate_pct": trial_conversion_rate_pct,
            "prior_trial_conversion_rate_pct": prior_trial_conversion_rate_pct,
            "median_days_to_convert": median_days_to_convert,
            # Plan / price-point performance.
            "plan_rows": plan_rows,
            # ARPU / ARPPU / LTV.
            "mau": mau,
            "paying_users_coaching": paying_users_coaching,
            "paying_users_total": paying_users_total,
            "arpu_cents": round(arpu_cents, 2) if arpu_cents is not None else None,
            "arppu_cents": round(arppu_cents, 2) if arppu_cents is not None else None,
            "monthly_churn_rate_pct": monthly_churn_rate_pct,
            "ltv_cents": ltv_cents,
            # Refunds (disputes are not tracked in any table — omitted).
            "refund_count": refund_count,
            "refund_amount_cents": refund_amount_cents,
            "refund_rate_pct": refund_rate_pct,
            "prior_refund_count": prior_refund_count,
            "prior_refund_amount_cents": prior_refund_amount_cents,
            "prior_refund_rate_pct": prior_refund_rate_pct,
            # Payment failures / recovery.
            "failed_payments_count": failed_payments_count,
            "failed_payments_value_cents": failed_payments_value_cents,
            "failed_payments_source": failed.get("source"),
            # Promo / discount / free-grant load.
            "discount_redemptions_count": _int0(rpc_row.get("discount_redemptions_count")) if rpc_row else 0,
            "free_grant_redemptions_count": (
                _int0(rpc_row.get("free_grant_redemptions_count")) if rpc_row else 0
            ),
            "active_discount_codes": _int0(rpc_row.get("active_discount_codes")) if rpc_row else 0,
            "manual_free_grants_count": _int0(rpc_row.get("manual_free_grants_count")) if rpc_row else 0,
            "pro_trial_codes_redeemed": _int0(rpc_row.get("pro_trial_codes_redeemed")) if rpc_row else 0,
            "pro_pass_codes_redeemed": _int0(rpc_row.get("pro_pass_codes_redeemed")) if rpc_row else 0,
            # Escrow position.
            "escrow_held_cents": _int0(rpc_row.get("escrow_held_cents")) if rpc_row else 0,
            "escrow_on_hold_cents": _int0(rpc_row.get("escrow_on_hold_cents")) if rpc_row else 0,
            "escrow_released_cents": _int0(rpc_row.get("escrow_released_cents")) if rpc_row else 0,
            "escrow_failed_cents": _int0(rpc_row.get("escrow_failed_cents")) if rpc_row else 0,
            "escrow_released_in_window_cents": (
                _int0(rpc_row.get("escrow_released_in_window_cents")) if rpc_row else 0
            ),
        }

        if not rpc_available:
            payload["degraded"] = True
            payload["degraded_reason"] = _DEGRADED_REASON

        return payload
    except Exception as exc:  # noqa: BLE001 — this section must never 500 the board
        logger.exception("get_monetization_board crashed")
        return {
            "available": False,
            "unavailable_reason": f"Monetization board failed to build: {exc}",
        }
