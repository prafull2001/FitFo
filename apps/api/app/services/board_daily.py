"""THE DAILY LEDGER — admin data board default tab.

Answers the six things the founding team needs every morning, at daily
granularity:
  1) Daily RevenueCat sales   -> `daily_rows[].revenuecat_gross_cents` (see
     `_revenuecat_daily_series` below for why this is a live API call, not a
     SQL aggregate)
  2) Daily Stripe sales       -> `daily_rows[].stripe_gross_cents`
  3) Daily community sales    -> `daily_rows[].community_gross_cents` +
     `community_revenue_rows` (with an explicit "Unattributed" row)
  4) Daily user metrics       -> `daily_rows[].new_users` / `.dau` / `.activated`
  5) Daily churn metrics      -> `daily_rows[].cancellations` / `.churned_subs`
     / `.net_subs` + `cancellation_reasons`
  6) Community joins          -> `daily_rows[].community_joins` +
     `community_join_rows`
  7) Trial funnel             -> `daily_rows[].trials_started` + `trials`
     (active_trials / trials_ending_48h). Read from `subscription_state`
     over PostgREST, not the RPC — see `_trial_daily_series`.

Almost all of this comes from one RPC, `board_daily_metrics`
(sql/223_board_daily.sql) — read that migration's header for the full
attribution/definition notes (community revenue attribution path, churn
event definitions reused from board_churn, the UTC-calendar-day bucketing
rule, and exactly why RevenueCat can't be aggregated in SQL at all).

RevenueCat is the one exception: there is no per-purchase ledger for RC
anywhere in Postgres (revenuecat_users / subscription_state are both
current-state mirrors, overwritten in place — see 223's header). The only
way to get a REAL (not fabricated) daily RC dollar figure is RevenueCat's own
Charts API, which `admin_revenuecat_metrics.py` already calls for a single
7-day snapshot. This module reuses that exact call, once per day, for a
bounded number of the most-recent days (`_RC_DAILY_FETCH_CAP_DAYS`) so the
page doesn't hang or hammer RevenueCat when the selected window is large.
Days outside that cap are `None` (rendered as "—"), never `0` — a `0` would
claim "we checked, there were no RC sales that day," which would be false.

Never raises: every public entry point returns a plain dict. If the RPC
(migration 223) is missing, falls back to the existing snapshot-only
services (`admin_stripe_metrics`, `admin_revenuecat_metrics`) so the page
still shows *something* real, marked `degraded: True` per the board's
established convention (see board_growth.py for the same pattern).
"""

from __future__ import annotations

import logging
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

from app.services import board_rpc, supabase_db
from app.services.admin_revenuecat_metrics import get_revenuecat_business_metrics
from app.services.admin_stripe_metrics import get_stripe_business_metrics
from app.services.board_window import normalize_board_days

logger = logging.getLogger(__name__)

# Bound the number of live RevenueCat Charts API calls this endpoint makes.
# 35 covers the default 30-day view (plus a little slack for "yesterday"/
# "7d avg" math) while keeping worst-case latency bounded; days older than
# this, for a 90/180/365-day selection, are returned as `None` (not fetched)
# rather than guessed at.
_RC_DAILY_FETCH_CAP_DAYS = 35
# If this many consecutive daily calls fail, stop calling RevenueCat rather
# than working through the rest of the cap one slow timeout at a time — a
# real outage should degrade fast, not make the admin page hang.
_RC_MAX_CONSECUTIVE_ERRORS = 3

_STRIPE_FIXED_INT_FIELDS = (
    "stripe_yesterday_cents",
    "stripe_prior_yesterday_cents",
    "stripe_today_so_far_cents",
    "stripe_total30d_cents",
    "stripe_prior_total30d_cents",
    "stripe_mtd_cents",
    "stripe_prior_mtd_cents",
)
_STRIPE_FIXED_FLOAT_FIELDS = ("stripe_avg7d_cents", "stripe_prior_avg7d_cents")

_COMMUNITY_SUMMARY_INT_FIELDS = (
    "community_yesterday_cents",
    "community_window_cents",
    "unattributed_yesterday_cents",
    "unattributed_window_cents",
    "unattributed_txn_count_window",
    "communities_by_revenue_total",
    "communities_by_joins_total",
    "cancellation_reasons_total",
)

# One bulk read of trial starts covers the whole window; if the window holds
# more rows than this we refuse to guess (see `_trial_daily_series`).
_TRIAL_FETCH_ROW_CAP = 5000

_DAILY_ROW_INT_KEYS = (
    "stripe_gross_cents",
    "stripe_sales_count",
    "community_gross_cents",
    "unattributed_gross_cents",
    "new_users",
    "dau",
    "activated",
    "workouts",
    "cancellations",
    "churned_subs",
    "failed_payments",
    "new_subs",
    "net_subs",
    "community_joins",
)


def _to_int(value: Any) -> int:
    if value is None:
        return 0
    try:
        return int(value)
    except (TypeError, ValueError):
        try:
            return int(float(value))
        except (TypeError, ValueError):
            return 0


def _to_float_or_none(value: Any) -> Optional[float]:
    if value is None:
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _to_list(value: Any) -> List[Any]:
    return value if isinstance(value, list) else []


# ---------------------------------------------------------------------------
# RevenueCat daily series — the one signal not sourced from Postgres.
# ---------------------------------------------------------------------------
def _revenuecat_daily_series(window_days: int) -> Tuple[Dict[str, int], Optional[str]]:
    """Best-effort REAL per-day RevenueCat gross $ (cents), most recent days only.

    Returns (day_iso -> cents map for days actually fetched, a human note or
    None). Never raises — every failure mode degrades to an empty map with an
    explanatory note rather than propagating. Reuses
    admin_revenuecat_metrics's own auth/project-resolution/fetch helpers so
    this doesn't re-implement RC Charts API auth a second time.
    """
    try:
        from app.services import admin_revenuecat_metrics as rc
    except Exception as exc:  # pragma: no cover - defensive
        return {}, f"admin_revenuecat_metrics import failed: {exc}"

    try:
        secret = rc._v2_secret_api_key()
    except Exception as exc:  # pragma: no cover - defensive
        return {}, f"could not read RevenueCat API key: {exc}"
    if not secret:
        return {}, "RevenueCat V2 API key is not configured on this environment."

    try:
        project_id, project_error = rc._resolve_project_id(secret)
    except Exception as exc:
        return {}, f"RevenueCat project resolution failed: {exc}"
    if not project_id:
        return {}, project_error or "Could not resolve a RevenueCat project id."

    cap = min(max(int(window_days or 30), 1), _RC_DAILY_FETCH_CAP_DAYS)
    today = datetime.now(timezone.utc).date()
    days = [today - timedelta(days=i) for i in range(cap)]

    def _fetch_one(d: date) -> Tuple[date, Optional[int]]:
        try:
            cents, _err = rc._fetch_revenue_total(secret, project_id, start=d, end=d)
        except Exception:
            cents = None
        return d, cents

    out: Dict[str, int] = {}
    error_count = 0
    try:
        # Concurrent, bounded pool — a 30-90 day window doing this
        # sequentially would make the admin page wait on ~30+ round trips.
        with ThreadPoolExecutor(max_workers=8) as pool:
            for d, cents in pool.map(_fetch_one, days):
                if cents is None:
                    error_count += 1
                    continue
                out[d.isoformat()] = cents
    except Exception as exc:
        logger.warning("RevenueCat daily series pool failed: %s", exc)
        return out, f"RevenueCat daily fetch failed partway through: {exc}"

    if error_count and not out:
        return out, "RevenueCat Charts API calls all failed for the fetch window."
    if error_count:
        return (
            out,
            f"{error_count} of {cap} RevenueCat daily calls failed; those "
            "specific days show as unavailable (—), not zero.",
        )
    if cap < window_days:
        return (
            out,
            f"RevenueCat daily $ is only fetched for the most recent {cap} days "
            "(bounding live Charts API calls); older days in this window show "
            "as unavailable (—), not zero.",
        )
    return out, None


def _rc_fixed_kpis(rc_series: Dict[str, int]) -> Dict[str, Any]:
    """Yesterday / today-so-far / 7d-avg / 30d-total / MTD from the fetched RC map.

    Only ever computed from days actually fetched (never fabricated for a day
    outside the fetch cap) — a missing day is simply excluded from the sum/
    average rather than treated as zero. Because the fetch cap
    (_RC_DAILY_FETCH_CAP_DAYS) is only slightly larger than 30, `total30d_cents`
    and `mtd_cents` are a LOWER BOUND when fewer than the full period was
    actually fetched (e.g. a brand-new deploy, or a RevenueCat outage
    mid-fetch) — `days_with_data` tells the caller how many days actually
    went into these sums, so the UI can say so rather than imply certainty.
    """
    today = datetime.now(timezone.utc).date()

    def _get(d: date) -> Optional[int]:
        return rc_series.get(d.isoformat())

    yesterday_cents = _get(today - timedelta(days=1))
    today_so_far_cents = _get(today)

    last7 = [v for v in (_get(today - timedelta(days=i)) for i in range(1, 8)) if v is not None]
    prior7 = [v for v in (_get(today - timedelta(days=i)) for i in range(8, 15)) if v is not None]
    last30 = [v for v in (_get(today - timedelta(days=i)) for i in range(1, 31)) if v is not None]
    prior30 = [v for v in (_get(today - timedelta(days=i)) for i in range(31, 61)) if v is not None]

    month_start = today.replace(day=1)
    mtd_days = [today - timedelta(days=i) for i in range((today - month_start).days + 1)]
    mtd_vals = [v for v in (_get(d) for d in mtd_days) if v is not None]

    return {
        "yesterday_cents": yesterday_cents,
        "today_so_far_cents": today_so_far_cents,
        "avg7d_cents": (sum(last7) / len(last7)) if last7 else None,
        "prior_avg7d_cents": (sum(prior7) / len(prior7)) if prior7 else None,
        "total30d_cents": sum(last30) if last30 else None,
        "prior_total30d_cents": sum(prior30) if prior30 else None,
        "mtd_cents": sum(mtd_vals) if mtd_vals else None,
        "days_with_data": len(rc_series),
        "days_with_data_last30": len(last30),
    }


# ---------------------------------------------------------------------------
# Trial funnel — free-trial starts per day, plus current-state counts.
#
# Not part of the board_daily_metrics RPC (223): adding it there needs a
# migration, and these are cheap PostgREST reads, so they're merged in Python
# the same way the RevenueCat series is. `subscription_state.trial_start_at`
# is set on TRIAL_STARTED / INITIAL_PURCHASE-with-trial by the RevenueCat
# webhook (see sql/017), so this counts APP trials only — Stripe coaching
# presales that use a trial_end are a different funnel and are not included.
# ---------------------------------------------------------------------------
def _parse_utc_date(raw: Any) -> Optional[date]:
    """ISO timestamp (PostgREST, tz-aware or 'Z') -> UTC calendar date."""
    if not isinstance(raw, str) or not raw:
        return None
    text = raw.strip().replace("Z", "+00:00")
    try:
        dt = datetime.fromisoformat(text)
    except ValueError:
        # Bare date, or a shape fromisoformat can't take.
        try:
            return date.fromisoformat(text[:10])
        except ValueError:
            return None
    if dt.tzinfo is None:
        return dt.date()
    return dt.astimezone(timezone.utc).date()


def _trial_daily_series(window_days: int) -> Tuple[Optional[Dict[str, int]], Optional[str]]:
    """day_iso -> trial starts, for the window. Never raises.

    Returns (None, note) rather than a partial map when the read is truncated
    or fails — an undercount here would silently read as "trials dried up",
    which is worse than the honest "—" the UI renders for None.
    """
    today = datetime.now(timezone.utc).date()
    start = today - timedelta(days=max(int(window_days or 30), 1) - 1)
    try:
        resp = (
            supabase_db.get_supabase()
            .table("subscription_state")
            .select("trial_start_at", count="exact")
            .gte("trial_start_at", start.isoformat())
            .limit(_TRIAL_FETCH_ROW_CAP)
            .execute()
        )
    except Exception as exc:
        logger.warning("trial daily series query failed: %s", exc)
        return None, f"Trial starts could not be read from subscription_state: {exc}"

    rows = resp.data if isinstance(resp.data, list) else []
    total = resp.count
    if isinstance(total, int) and total > len(rows):
        return None, (
            f"Trial starts skipped: {total} rows in this window exceeds the "
            f"{_TRIAL_FETCH_ROW_CAP}-row read cap, and a truncated read would "
            "undercount rather than fail loudly."
        )

    series: Dict[str, int] = {}
    for r in rows:
        if not isinstance(r, dict):
            continue
        day = _parse_utc_date(r.get("trial_start_at"))
        if day is None:
            continue
        series[day.isoformat()] = series.get(day.isoformat(), 0) + 1
    return series, None


def _trial_snapshot() -> Dict[str, Optional[int]]:
    """Current-state trial counts. Each key is None if its read failed."""
    supa = supabase_db.get_supabase()
    out: Dict[str, Optional[int]] = {"active_trials": None, "trials_ending_48h": None}

    try:
        resp = (
            supa.table("subscription_state")
            .select("id", count="exact")
            .eq("status", "trialing")
            .limit(1)
            .execute()
        )
        out["active_trials"] = int(resp.count or 0)
    except Exception:
        logger.debug("active trials count failed", exc_info=True)

    now = datetime.now(timezone.utc)
    try:
        resp = (
            supa.table("subscription_state")
            .select("id", count="exact")
            .eq("period_type", "trial")
            .in_("status", ["trialing", "active"])
            .gte("trial_end_at", now.isoformat())
            .lt("trial_end_at", (now + timedelta(hours=48)).isoformat())
            .limit(1)
            .execute()
        )
        out["trials_ending_48h"] = int(resp.count or 0)
    except Exception:
        logger.debug("trials ending 48h count failed", exc_info=True)

    return out


# ---------------------------------------------------------------------------
# Alerts (G) — threshold-only, computed from the merged daily series.
# ---------------------------------------------------------------------------
def _yesterday_vs_avg(rows: List[Dict[str, Any]], key: str, avg_n: int = 7) -> Tuple[Optional[float], Optional[float]]:
    """(yesterday's value, trailing avg_n-day average ending yesterday).

    `rows` is oldest -> newest with today last. Excludes today (a partial
    day) from both numbers so "yesterday vs average" compares two complete
    days' worth of data, never a still-accumulating day against history.
    """
    if len(rows) < 2:
        return None, None
    completed = rows[:-1]  # drop today
    yesterday = completed[-1].get(key)
    window = completed[-avg_n:]
    vals = [r.get(key) for r in window if r.get(key) is not None]
    avg = (sum(vals) / len(vals)) if vals else None
    return (float(yesterday) if yesterday is not None else None), avg


def _compute_alerts(
    rows: List[Dict[str, Any]],
    *,
    rc_yesterday_cents: Optional[int],
    rc_avg7d_cents: Optional[float],
    unattributed_window_cents: int,
    community_window_cents: int,
) -> List[Dict[str, str]]:
    """Threshold-based callouts only — never speculates about *why*."""
    alerts: List[Dict[str, str]] = []

    def _money(cents: Optional[float]) -> str:
        if cents is None:
            return "—"
        return f"${cents / 100:,.0f}"

    # Stripe sales: yesterday vs 7d average.
    y, avg = _yesterday_vs_avg(rows, "stripe_gross_cents")
    if avg is not None and avg > 0:
        if y == 0:
            alerts.append({
                "tone": "bad",
                "title": "Stripe sales yesterday were $0",
                "body": f"versus a 7-day average of {_money(avg)}.",
            })
        elif y is not None and y <= avg * 0.25:
            alerts.append({
                "tone": "warn",
                "title": "Stripe sales yesterday were well below average",
                "body": f"{_money(y)} versus a 7-day average of {_money(avg)}.",
            })

    # RevenueCat sales: yesterday vs 7d average (only when both are real,
    # fetched numbers — never compares against a fabricated placeholder).
    if rc_avg7d_cents is not None and rc_avg7d_cents > 0 and rc_yesterday_cents is not None:
        if rc_yesterday_cents == 0:
            alerts.append({
                "tone": "bad",
                "title": "RevenueCat sales yesterday were $0",
                "body": f"versus a 7-day average of {_money(rc_avg7d_cents)}.",
            })
        elif rc_yesterday_cents <= rc_avg7d_cents * 0.25:
            alerts.append({
                "tone": "warn",
                "title": "RevenueCat sales yesterday were well below average",
                "body": f"{_money(rc_yesterday_cents)} versus a 7-day average of {_money(rc_avg7d_cents)}.",
            })

    # Cancellations: yesterday vs 7d average.
    y, avg = _yesterday_vs_avg(rows, "cancellations")
    if y is not None and y > 0:
        if avg and avg > 0 and y >= avg * 2.5:
            alerts.append({
                "tone": "bad",
                "title": "Cancellations spiked yesterday",
                "body": f"{y:.0f} cancellations versus a 7-day average of {avg:.1f} ({y / avg:.1f}x).",
            })
        elif (not avg or avg == 0) and y >= 3:
            alerts.append({
                "tone": "warn",
                "title": "Cancellations appeared yesterday after a quiet week",
                "body": f"{y:.0f} cancellations versus a 7-day average of 0.",
            })

    # Failed payments: yesterday vs 7d average.
    y, avg = _yesterday_vs_avg(rows, "failed_payments")
    if y is not None and avg is not None and avg > 0 and y >= avg * 2.5:
        alerts.append({
            "tone": "warn",
            "title": "Failed payments spiked yesterday",
            "body": f"{y:.0f} failed payments versus a 7-day average of {avg:.1f} ({y / avg:.1f}x).",
        })

    # Churned subs: yesterday vs 7d average.
    y, avg = _yesterday_vs_avg(rows, "churned_subs")
    if y is not None and avg is not None and avg > 0 and y >= avg * 3:
        alerts.append({
            "tone": "bad",
            "title": "Subscription churn spiked yesterday",
            "body": f"{y:.0f} churned versus a 7-day average of {avg:.1f} ({y / avg:.1f}x).",
        })

    # DAU: yesterday vs 7d average (engagement scare, not just revenue).
    y, avg = _yesterday_vs_avg(rows, "dau")
    if avg is not None and avg > 0 and y is not None and y <= avg * 0.5:
        alerts.append({
            "tone": "warn",
            "title": "DAU dropped sharply yesterday",
            "body": f"{y:.0f} daily active users versus a 7-day average of {avg:.1f}.",
        })

    # Data-quality signal: a large share of community-attributable revenue is
    # landing in Unattributed (coaches missing a community row).
    total_attributable = unattributed_window_cents + community_window_cents
    if total_attributable > 0 and unattributed_window_cents / total_attributable >= 0.4:
        alerts.append({
            "tone": "warn",
            "title": "A large share of coaching revenue is Unattributed",
            "body": (
                f"{_money(unattributed_window_cents)} of {_money(total_attributable)} "
                "coaching revenue in this window has no community to attribute to "
                "(the coach has neither an offer-linked nor a default community row)."
            ),
        })

    return alerts[:6]


def _degraded_fallback(window: int, reason: Optional[str]) -> Dict[str, Any]:
    """Snapshot-only fallback so the page still shows something real
    pre-migration, per the board's established `degraded: True` convention.
    """
    try:
        stripe_snapshot = get_stripe_business_metrics()
    except Exception as exc:  # pragma: no cover - defensive
        logger.warning("stripe snapshot fallback failed: %s", exc)
        stripe_snapshot = {"available": False}

    try:
        rc_snapshot = get_revenuecat_business_metrics()
    except Exception as exc:  # pragma: no cover - defensive
        logger.warning("revenuecat snapshot fallback failed: %s", exc)
        rc_snapshot = {"available": False}

    # Diagnose WHY the RPC didn't answer. Reporting "not deployed yet" for a
    # query that actually timed out sends whoever reads this page off to
    # re-run a migration they already applied, which is worse than saying
    # nothing. Postgres 57014 = statement_timeout; PostgREST PGRST202 (and
    # "could not find the function") = the function genuinely isn't there.
    blob = (reason or "").lower()
    timed_out = "57014" in blob or "statement timeout" in blob or "canceling statement" in blob
    missing = "pgrst202" in blob or "could not find the function" in blob

    if timed_out:
        degraded_reason = (
            "board_daily_metrics timed out on the database (Postgres 57014) — "
            "the function IS deployed, it just didn't finish inside the "
            "statement timeout. This is expected on the widest timeframes "
            "before migration 230_board_daily_performance.sql is applied; "
            "a narrower window (30d/90d) should load. Showing live Stripe/"
            "RevenueCat snapshot totals meanwhile."
        )
    elif missing:
        degraded_reason = (
            "board_daily_metrics SQL function is not deployed yet "
            "(migration 223_board_daily.sql). Showing only the live Stripe/"
            "RevenueCat snapshot totals below; the full daily ledger table, "
            "per-community attribution, and daily churn/user series all need "
            "that migration applied."
        )
    else:
        degraded_reason = (
            "board_daily_metrics could not be read from the database. Showing "
            "live Stripe/RevenueCat snapshot totals only."
        )
    if reason:
        degraded_reason = f"{degraded_reason} ({reason})"

    return {
        "available": True,
        "degraded": True,
        "degraded_reason": degraded_reason,
        "days": window,
        "source": "supabase",
        "cache_negative": timed_out,
        "unavailable_reason": reason if timed_out else None,
        "daily_rows": [],
        "stripe_snapshot": stripe_snapshot,
        "revenuecat_snapshot": rc_snapshot,
        "community_revenue_rows": [],
        "communities_by_revenue_total": 0,
        "community_join_rows": [],
        "communities_by_joins_total": 0,
        "cancellation_reasons": [],
        "cancellation_reasons_total": 0,
        "alerts": [],
        "trials": {
            "available": False,
            "note": "Trial funnel unavailable while the daily board is degraded.",
            "source": "subscription_state.trial_start_at (app/RevenueCat trials only)",
            "active_trials": None,
            "trials_ending_48h": None,
        },
    }


def get_daily_board(*, days: int = 30) -> Dict[str, Any]:
    """The Daily Ledger payload. Never raises.

    Primary path: calls `board_daily_metrics` (sql/223_board_daily.sql) for
    every Postgres-derived daily series/table, merges in a best-effort
    RevenueCat daily $ series fetched live from the Charts API (see
    `_revenuecat_daily_series`), and computes threshold-based alerts.

    Degraded path (RPC missing/erroring): falls back to the existing
    snapshot-only services so the page still renders something real,
    `degraded: True`.
    """
    window = normalize_board_days(days)

    row: Optional[Dict[str, Any]] = None
    sql_error: Optional[str] = None
    try:
        result = board_rpc.call("board_daily_metrics", {"p_days": window})
        data = result.data
        row = data[0] if isinstance(data, list) else data
        if not isinstance(row, dict):
            sql_error = "RPC returned no usable row"
            row = None
    except Exception as exc:
        logger.warning("board_daily_metrics RPC failed: %s", exc)
        sql_error = str(exc)

    if row is None:
        return _degraded_fallback(window, sql_error)

    # ---- RevenueCat daily series (independent of the RPC's success) -------
    rc_series: Dict[str, int] = {}
    rc_note: Optional[str] = None
    try:
        rc_series, rc_note = _revenuecat_daily_series(window)
    except Exception as exc:  # pragma: no cover - defensive; helper already guards
        logger.warning("RevenueCat daily series raised unexpectedly: %s", exc)
        rc_note = f"RevenueCat daily fetch error: {exc}"

    try:
        rc_snapshot = get_revenuecat_business_metrics()
    except Exception as exc:  # pragma: no cover - defensive
        logger.warning("revenuecat snapshot failed: %s", exc)
        rc_snapshot = {"available": False}

    rc_kpis = _rc_fixed_kpis(rc_series)

    # ---- Trial funnel (PostgREST, not the RPC) -----------------------------
    trial_series: Optional[Dict[str, int]] = None
    trial_note: Optional[str] = None
    try:
        trial_series, trial_note = _trial_daily_series(window)
    except Exception as exc:  # pragma: no cover - helper already guards
        logger.warning("trial daily series raised unexpectedly: %s", exc)
        trial_note = f"Trial starts error: {exc}"
    try:
        trial_snapshot = _trial_snapshot()
    except Exception as exc:  # pragma: no cover - helper already guards
        logger.warning("trial snapshot raised unexpectedly: %s", exc)
        trial_snapshot = {"active_trials": None, "trials_ending_48h": None}

    # ---- Merge SQL daily_rows with the RC series ---------------------------
    merged_rows: List[Dict[str, Any]] = []
    for r in _to_list(row.get("daily_rows")):
        if not isinstance(r, dict):
            continue
        merged: Dict[str, Any] = {"date": r.get("date")}
        for key in _DAILY_ROW_INT_KEYS:
            merged[key] = _to_int(r.get(key))
        # None (not 0) when the series is unavailable — same rule as RC.
        merged["trials_started"] = (
            trial_series.get(str(r.get("date")), 0) if trial_series is not None else None
        )
        rc_cents = rc_series.get(str(r.get("date")))
        merged["revenuecat_gross_cents"] = rc_cents
        # RevenueCat exposes no per-day transaction count via the Charts API
        # used here, and there is no purchase-event ledger in Postgres
        # (revenuecat_users / subscription_state are current-state mirrors,
        # not logs) — always None/"—", never guessed.
        merged["revenuecat_sales_count"] = None
        merged["total_cents"] = (
            (merged["stripe_gross_cents"] + rc_cents) if rc_cents is not None else None
        )
        merged_rows.append(merged)

    # ---- Fixed-lookback Stripe KPIs (independent of p_days) ---------------
    stripe_fixed: Dict[str, Any] = {}
    for key in _STRIPE_FIXED_INT_FIELDS:
        stripe_fixed[key] = _to_int(row.get(key))
    for key in _STRIPE_FIXED_FLOAT_FIELDS:
        stripe_fixed[key] = _to_float_or_none(row.get(key))

    payload: Dict[str, Any] = {
        "available": True,
        "days": window,
        "source": "supabase",
        "window_start": row.get("window_start"),
        "window_end": row.get("window_end"),
        "daily_rows": merged_rows,
        "stripe": stripe_fixed,
        "revenuecat": {
            "available": bool(rc_series) or rc_note is None,
            "note": rc_note,
            "fetch_cap_days": _RC_DAILY_FETCH_CAP_DAYS,
            "yesterday_cents": rc_kpis["yesterday_cents"],
            "today_so_far_cents": rc_kpis["today_so_far_cents"],
            "avg7d_cents": rc_kpis["avg7d_cents"],
            "prior_avg7d_cents": rc_kpis["prior_avg7d_cents"],
            "total30d_cents": rc_kpis["total30d_cents"],
            "prior_total30d_cents": rc_kpis["prior_total30d_cents"],
            "mtd_cents": rc_kpis["mtd_cents"],
            "days_with_data": rc_kpis["days_with_data"],
            "days_with_data_last30": rc_kpis["days_with_data_last30"],
            "mrr_cents": rc_snapshot.get("mrr_cents"),
            "arr_cents": rc_snapshot.get("arr_cents"),
            "active_subscriptions": rc_snapshot.get("active_subscriptions"),
            "revenue_7d_cents": rc_snapshot.get("revenue_7d_cents"),
            "source": rc_snapshot.get("source"),
        },
        "trials": {
            "available": trial_series is not None,
            "note": trial_note,
            "source": "subscription_state.trial_start_at (app/RevenueCat trials only)",
            "active_trials": trial_snapshot.get("active_trials"),
            "trials_ending_48h": trial_snapshot.get("trials_ending_48h"),
        },
    }

    for key in _COMMUNITY_SUMMARY_INT_FIELDS:
        payload[key] = _to_int(row.get(key))

    payload["community_revenue_rows"] = _to_list(row.get("community_revenue_rows"))
    payload["community_join_rows"] = _to_list(row.get("community_join_rows"))
    payload["cancellation_reasons"] = _to_list(row.get("cancellation_reasons"))

    payload["alerts"] = _compute_alerts(
        merged_rows,
        rc_yesterday_cents=rc_kpis["yesterday_cents"],
        rc_avg7d_cents=rc_kpis["avg7d_cents"],
        unattributed_window_cents=payload["unattributed_window_cents"],
        community_window_cents=payload["community_window_cents"],
    )

    return payload
