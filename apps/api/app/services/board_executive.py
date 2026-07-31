"""Executive / investor-summary metrics for the admin data board.

The top of the board: the nine-to-twelve numbers that describe FitFo as a
company (users, DAU/MAU/WAU stickiness, activation, paying users +
conversion, MRR/ARR + net-new MRR, coaching GMV, workout volume + pace,
retained-week rate, and a quarter-to-date strip), plus a short list of
machine-generated one-line reads for the `Callout`s at the top of the
section.

All the aggregation lives in the `board_executive_metrics` SQL function
(sql/213_board_executive.sql); this module calls that RPC and shapes its
row into a JSON-serialisable dict. It never raises:

  * If the RPC is missing entirely (migration 213 not applied yet), we still
    return `available: True` with `degraded: True` and populate the
    top-level totals (total users, paying users, workouts in this window)
    from direct `supabase.table(...)` queries, so the card shows real
    numbers immediately rather than going blank. Every other field is `None`
    so the UI shows "—" instead of a fabricated zero.
  * If even the direct fallback queries fail (Supabase not configured, a
    transient error), we return `available: False` like every other board
    section's degraded shape.
"""

from __future__ import annotations

import logging
from typing import Any, Dict, List, Optional

from app.services import board_rpc
from app.services.admin_revenuecat_metrics import get_revenuecat_active_user_metrics
from app.services.supabase_db import get_supabase
from app.services.board_window import normalize_board_days

logger = logging.getLogger(__name__)


def _num(value: Any) -> Optional[float]:
    """Cast a Supabase numeric/Decimal-ish value to a plain float."""
    if value is None:
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _int(value: Any) -> Optional[int]:
    if value is None:
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _series(value: Any) -> List[Dict[str, Any]]:
    """Normalize the RPC's jsonb series column into a list of {label, value}."""
    if not isinstance(value, list):
        return []
    out: List[Dict[str, Any]] = []
    for row in value:
        if not isinstance(row, dict):
            continue
        label = row.get("label")
        val = _num(row.get("value"))
        if label is None or val is None:
            continue
        out.append({"label": str(label), "value": val})
    return out


def _empty_metrics() -> Dict[str, Any]:
    """Every metric field, defaulted to None/empty so the UI renders '—'."""
    return {
        "total_users": None,
        "prior_total_users": None,
        "new_users_window": None,
        "prior_new_users_window": None,
        "mau": None,
        "prior_mau": None,
        "wau": None,
        "prior_wau": None,
        "dau": None,
        "prior_dau": None,
        "dau_mau_ratio": None,
        "prior_dau_mau_ratio": None,
        "latest_activity_date": None,
        "activated_users_window": None,
        "prior_activated_users_window": None,
        "activation_rate": None,
        "prior_activation_rate": None,
        "paying_app_users": None,
        "prior_paying_app_users": None,
        "paying_coaching_clients": None,
        "prior_paying_coaching_clients": None,
        "paying_users_total": None,
        "prior_paying_users_total": None,
        "paid_conversion_rate": None,
        "prior_paid_conversion_rate": None,
        "app_mrr_cents": None,
        "coaching_mrr_cents": None,
        "mrr_cents": None,
        "prior_mrr_cents": None,
        "arr_cents_implied": None,
        "net_new_mrr_cents_window": None,
        "coaching_gmv_window_cents": None,
        "prior_coaching_gmv_window_cents": None,
        "workouts_window": None,
        "prior_workouts_window": None,
        "active_users_window": None,
        "workouts_per_active_user_week": None,
        "prior_workouts_per_active_user_week": None,
        "retained_week_rate": None,
        "prior_retained_week_rate": None,
        "qtd": None,
        "signups_series": [],
        "dau_series": [],
        "workouts_series": [],
        "active_users_source": None,
    }


def _row_to_metrics(row: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "total_users": _int(row.get("total_users")),
        "prior_total_users": _int(row.get("prior_total_users")),
        "new_users_window": _int(row.get("new_users_window")),
        "prior_new_users_window": _int(row.get("prior_new_users_window")),
        "mau": _int(row.get("mau")),
        "prior_mau": _int(row.get("prior_mau")),
        "wau": _int(row.get("wau")),
        "prior_wau": _int(row.get("prior_wau")),
        "dau": _int(row.get("dau")),
        "prior_dau": _int(row.get("prior_dau")),
        "dau_mau_ratio": _num(row.get("dau_mau_ratio")),
        "prior_dau_mau_ratio": _num(row.get("prior_dau_mau_ratio")),
        "latest_activity_date": row.get("latest_activity_date"),
        "activated_users_window": _int(row.get("activated_users_window")),
        "prior_activated_users_window": _int(row.get("prior_activated_users_window")),
        "activation_rate": _num(row.get("activation_rate")),
        "prior_activation_rate": _num(row.get("prior_activation_rate")),
        "paying_app_users": _int(row.get("paying_app_users")),
        "prior_paying_app_users": _int(row.get("prior_paying_app_users")),
        "paying_coaching_clients": _int(row.get("paying_coaching_clients")),
        "prior_paying_coaching_clients": _int(row.get("prior_paying_coaching_clients")),
        "paying_users_total": _int(row.get("paying_users_total")),
        "prior_paying_users_total": _int(row.get("prior_paying_users_total")),
        "paid_conversion_rate": _num(row.get("paid_conversion_rate")),
        "prior_paid_conversion_rate": _num(row.get("prior_paid_conversion_rate")),
        "app_mrr_cents": _num(row.get("app_mrr_cents")),
        "coaching_mrr_cents": _num(row.get("coaching_mrr_cents")),
        "mrr_cents": _num(row.get("mrr_cents")),
        "prior_mrr_cents": _num(row.get("prior_mrr_cents")),
        "arr_cents_implied": _num(row.get("arr_cents_implied")),
        "net_new_mrr_cents_window": _num(row.get("net_new_mrr_cents_window")),
        "coaching_gmv_window_cents": _num(row.get("coaching_gmv_window_cents")),
        "prior_coaching_gmv_window_cents": _num(row.get("prior_coaching_gmv_window_cents")),
        "workouts_window": _int(row.get("workouts_window")),
        "prior_workouts_window": _int(row.get("prior_workouts_window")),
        "active_users_window": _int(row.get("active_users_window")),
        "workouts_per_active_user_week": _num(row.get("workouts_per_active_user_week")),
        "prior_workouts_per_active_user_week": _num(
            row.get("prior_workouts_per_active_user_week")
        ),
        "retained_week_rate": _num(row.get("retained_week_rate")),
        "prior_retained_week_rate": _num(row.get("prior_retained_week_rate")),
        "qtd": row.get("qtd") if isinstance(row.get("qtd"), dict) else None,
        "signups_series": _series(row.get("signups_series")),
        "dau_series": _series(row.get("dau_series")),
        "workouts_series": _series(row.get("workouts_series")),
        "active_users_source": None,
    }


_ACTIVE_USER_RC_FIELDS = (
    "mau",
    "prior_mau",
    "wau",
    "prior_wau",
    "dau",
    "prior_dau",
    "dau_mau_ratio",
    "prior_dau_mau_ratio",
    "latest_activity_date",
    "dau_series",
)


def _apply_revenuecat_active_users(
    metrics: Dict[str, Any], *, days: int
) -> Dict[str, Any]:
    """Prefer RevenueCat customers_active for MAU/WAU/DAU when configured."""
    try:
        rc = get_revenuecat_active_user_metrics(days=days)
    except Exception:
        logger.exception("board_executive: RevenueCat active user metrics failed")
        return metrics

    if not rc.get("available"):
        return metrics

    merged = {**metrics}
    for key in _ACTIVE_USER_RC_FIELDS:
        value = rc.get(key)
        if value is not None:
            merged[key] = value
    merged["active_users_source"] = rc.get("source") or "revenuecat"
    return merged


#: Days of app-activity history a rolling month needs before DAU/MAU is
#: stickiness rather than a ratio of one short window against itself.
_MAU_WINDOW_DAYS = 28


def _activity_days_covered(m: Dict[str, Any]) -> Optional[int]:
    """How many days of app-activity history actually sit behind MAU/WAU.

    Derived from the DAU series: the leading run of zeros is the stretch
    before migration 212 started writing `user_daily_activity`, so the first
    non-zero day is where measurement begins. Returns None when the numbers
    come from RevenueCat, whose window is not ours to judge.
    """
    if m.get("active_users_source") == "revenuecat":
        return None
    series = m.get("dau_series") or []
    if not series:
        return None
    for index, point in enumerate(series):
        if (point.get("value") or 0) > 0:
            return len(series) - index
    return 0


def _build_headlines(m: Dict[str, Any]) -> List[str]:
    """2-5 plain-threshold observations. Never attributes a cause we can't see."""
    lines: List[str] = []

    dau_mau = m.get("dau_mau_ratio")
    covered = _activity_days_covered(m)

    # Stickiness leads this list, and the Daily tab prints the first two lines
    # verbatim at the top of the page. With only a few days recorded, MAU and
    # WAU are the same short span and their ratio against DAU reads around
    # 50-60% — a figure that would put FitFo among the stickiest consumer apps
    # ever built. Saying that sentence first, on the page everyone opens, is
    # the most misleading thing this board could do, so while the window is
    # short the headline states the gap instead of the ratio.
    if covered is not None and 0 < covered < _MAU_WINDOW_DAYS:
        day_word = "day" if covered == 1 else "days"
        lines.append(
            f"Stickiness is not measurable yet — user_daily_activity has {covered} "
            f"{day_word} of history, so MAU and WAU are the same span. Needs "
            f"{_MAU_WINDOW_DAYS} days."
        )
    elif m.get("active_users_source") != "revenuecat" and m.get("latest_activity_date") is None:
        lines.append(
            "DAU/MAU/WAU have no history yet — user_daily_activity (migration 212) "
            "needs to accumulate data, or configure RevenueCat Charts API access."
        )
    elif dau_mau is not None:
        prior_dau_mau = m.get("prior_dau_mau_ratio")
        if prior_dau_mau is not None:
            change = dau_mau - prior_dau_mau
            if abs(change) >= 0.02:
                direction = "up" if change > 0 else "down"
                lines.append(
                    f"Stickiness (DAU/MAU) is {dau_mau:.2f}, {direction} "
                    f"{abs(change):.2f} pts vs the prior window."
                )
            else:
                lines.append(f"Stickiness (DAU/MAU) is flat at {dau_mau:.2f}.")
        else:
            lines.append(f"Stickiness (DAU/MAU) is {dau_mau:.2f}.")

    activation = m.get("activation_rate")
    prior_activation = m.get("prior_activation_rate")
    if activation is not None and prior_activation is not None:
        change = activation - prior_activation
        if abs(change) >= 5:
            direction = "up" if change > 0 else "down"
            lines.append(
                f"Activation rate for this window's signup cohort is {activation:.1f}%, "
                f"{direction} {abs(change):.1f} pts vs the prior cohort."
            )
    elif activation is not None:
        lines.append(f"Activation rate for this window's signup cohort is {activation:.1f}%.")

    net_new_mrr = m.get("net_new_mrr_cents_window")
    if net_new_mrr is not None and abs(net_new_mrr) >= 1:
        dollars = abs(net_new_mrr) / 100
        if net_new_mrr > 0:
            lines.append(f"Net new recurring revenue in the window is +${dollars:,.0f}.")
        else:
            lines.append(
                f"Recurring revenue contracted by ${dollars:,.0f} in the window — "
                "churn outpaced new subscriptions."
            )

    retained = m.get("retained_week_rate")
    if retained is not None:
        if retained >= 60:
            lines.append(f"Week-over-week retention is strong at {retained:.0f}%.")
        elif retained < 35:
            lines.append(
                f"Week-over-week retention is soft at {retained:.0f}% — most weekly "
                "actives don't come back the following week."
            )

    conversion = m.get("paid_conversion_rate")
    if conversion is not None and len(lines) < 5:
        lines.append(
            f"Paid conversion is {conversion:.1f}% of all registered users "
            f"({m.get('paying_users_total') if m.get('paying_users_total') is not None else '—'} paying)."
        )

    return lines[:5]


def _fallback_totals(window: int) -> Dict[str, Any]:
    """Direct-table totals for when the RPC hasn't been deployed yet.

    Only the three figures the spec calls out as must-have-before-migration:
    total registered users, paying users (app + coaching), and workouts
    logged in the window. Every other field stays None/empty (handled by the
    caller merging this on top of `_empty_metrics()`).
    """
    out: Dict[str, Any] = {}
    supa = get_supabase()

    try:
        total = supa.table("profiles").select("id", count="exact").limit(1).execute()
        out["total_users"] = int(total.count or 0)
    except Exception:
        logger.debug("board_executive fallback: total_users query failed", exc_info=True)

    try:
        paying_app = (
            supa.table("subscription_state")
            .select("id", count="exact")
            .eq("status", "active")
            .limit(1)
            .execute()
        )
        paying_app_n = int(paying_app.count or 0)
    except Exception:
        paying_app_n = None
        logger.debug("board_executive fallback: paying_app query failed", exc_info=True)

    try:
        paying_coaching = (
            supa.table("coaching_entitlements")
            .select("id", count="exact")
            .eq("access_active", True)
            .limit(1)
            .execute()
        )
        paying_coaching_n = int(paying_coaching.count or 0)
    except Exception:
        paying_coaching_n = None
        logger.debug("board_executive fallback: paying_coaching query failed", exc_info=True)

    if paying_app_n is not None or paying_coaching_n is not None:
        out["paying_app_users"] = paying_app_n
        out["paying_coaching_clients"] = paying_coaching_n
        # The RPC dedupes these into a real headcount (identity key: profile
        # id, else lowercased email). Count-only REST queries can't do that
        # set union, so the fallback can only report the sum — an UPPER BOUND
        # that double-counts app+coaching payers and counts a two-coach client
        # twice. Flagged so the UI says so rather than passing a sum off as a
        # headcount; apply migration 213 for the deduped number.
        out["paying_users_total"] = (paying_app_n or 0) + (paying_coaching_n or 0)
        out["paying_users_total_upper_bound"] = True
        if out.get("total_users"):
            out["paid_conversion_rate"] = round(
                100.0 * out["paying_users_total"] / out["total_users"], 2
            )

    try:
        from datetime import datetime, timedelta, timezone

        window_start = (datetime.now(timezone.utc) - timedelta(days=window)).isoformat()
        workouts = (
            supa.table("completed_workouts")
            .select("id", count="exact")
            .gte("completed_at", window_start)
            .limit(1)
            .execute()
        )
        out["workouts_window"] = int(workouts.count or 0)
    except Exception:
        logger.debug("board_executive fallback: workouts query failed", exc_info=True)

    return out


def get_executive_board(*, days: int = 30) -> Dict[str, Any]:
    """Executive/investor-summary KPIs. Never raises.

    Returns the full `board_executive_metrics` row on success. If the RPC is
    missing (migration 213 not applied), falls back to direct-table totals
    for users/paying-users/workouts and marks the response degraded rather
    than unavailable — those numbers are real even before the rest of the
    metric set can be computed. If Supabase itself is unreachable, returns
    `available: False` like every other board section.
    """
    window = normalize_board_days(days)

    try:
        result = board_rpc.call("board_executive_metrics", {"p_days": window})
        row: Any = result.data
        if isinstance(row, list):
            row = row[0] if row else None
        if not isinstance(row, dict):
            raise ValueError("board_executive_metrics RPC returned no usable row")

        metrics = _row_to_metrics(row)
        metrics = _apply_revenuecat_active_users(metrics, days=window)
        return {
            "available": True,
            "degraded": False,
            "degraded_reason": None,
            "days": window,
            "source": "supabase",
            **metrics,
            "headlines": _build_headlines(metrics),
        }
    except Exception as exc:
        logger.warning("board_executive_metrics RPC failed, falling back: %s", exc)
        if board_rpc.is_timeout_error(exc):
            return {
                "available": False,
                "degraded": False,
                "degraded_reason": None,
                "days": window,
                "source": "supabase",
                "unavailable_reason": str(exc),
                "cache_negative": True,
                **_empty_metrics(),
                "headlines": [],
            }

    # RPC missing or errored — try to at least surface real top-line totals.
    try:
        fallback = _fallback_totals(window)
    except Exception as exc:  # belt-and-braces: fallback queries must not raise either
        logger.warning("board_executive fallback totals failed: %s", exc)
        return {
            "available": False,
            "degraded": False,
            "degraded_reason": None,
            "days": window,
            "source": "supabase",
            **_empty_metrics(),
            "headlines": [],
        }

    metrics = {**_empty_metrics(), **fallback}
    return {
        "available": True,
        "degraded": True,
        "degraded_reason": (
            "Full metric set needs migration 213 (board_executive_metrics) applied "
            "to Supabase. Showing total users, paying users, and workouts logged "
            "from direct table counts in the meantime."
        ),
        "days": window,
        "source": "supabase",
        **metrics,
        "headlines": [
            "Full metric set needs migration 213 applied to Supabase — showing "
            "top-line totals only.",
        ],
    }
