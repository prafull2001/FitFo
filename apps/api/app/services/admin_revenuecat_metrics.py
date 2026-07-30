"""Live RevenueCat Charts API metrics for the admin business dashboard."""

from __future__ import annotations

import logging
import os
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, Iterable, Mapping, Optional
from urllib.parse import quote

import httpx

from app.services.board_window import normalize_board_days

_LOG = logging.getLogger(__name__)

RC_V2_API_BASE = "https://api.revenuecat.com/v2"

# Overview metric ids we normalize into dashboard fields.
_MRR_IDS = frozenset({"mrr", "monthly_recurring_revenue"})
_ARR_IDS = frozenset({"arr", "annual_recurring_revenue"})
_ACTIVE_SUB_IDS = frozenset(
    {"active_subscriptions", "actives", "active_subscriptions_count"}
)
_ACTIVE_TRIAL_IDS = frozenset({"active_trials", "trials"})

# FitFo Pro list price used for admin MRR/ARR (paying subs only; trials excluded).
FITFO_SUBSCRIPTION_MRR_CENTS = 999  # $9.99/mo

_PRODUCT_MRR_CENTS: Dict[str, int] = {
    "fitfo_premium_monthly": FITFO_SUBSCRIPTION_MRR_CENTS,
    "fitfo_premium_annual": 417,  # $49.99/yr normalized to monthly
}
_DEFAULT_MONTHLY_MRR_CENTS = FITFO_SUBSCRIPTION_MRR_CENTS


def _v2_secret_api_key() -> str:
    for name in (
        "REVENUECAT_V2_SECRET_API_KEY",
        "REVENUECAT_CHARTS_SECRET_API_KEY",
        "REVENUECAT_SECRET_API_KEY",
    ):
        value = (os.environ.get(name) or "").strip()
        if value:
            return value
    return ""


def _project_id_from_env() -> str:
    return (os.environ.get("REVENUECAT_PROJECT_ID") or "").strip()


def is_configured() -> bool:
    return bool(_v2_secret_api_key() or _project_id_from_env())


def _empty_metrics(*, configured: bool, error: Optional[str] = None) -> Dict[str, Any]:
    out: Dict[str, Any] = {
        "available": False,
        "configured": configured,
        "project_id": _project_id_from_env() or None,
        "dashboard_url": _dashboard_url(None),
        "active_subscriptions": None,
        "active_trials": None,
        "mrr_cents": None,
        "arr_cents": None,
        "revenue_7d_cents": None,
        "currency": "usd",
        "source": None,
    }
    if error:
        out["error"] = error[:200]
    return out


def _dashboard_url(project_id: Optional[str]) -> Optional[str]:
    resolved = (project_id or _project_id_from_env() or "").strip()
    if not resolved:
        return "https://app.revenuecat.com/overview"
    return f"https://app.revenuecat.com/projects/{quote(resolved, safe='')}/overview"


def _product_mrr_cents(product_id: Optional[str]) -> int:
    clean = str(product_id or "").strip().lower()
    if clean in _PRODUCT_MRR_CENTS:
        return _PRODUCT_MRR_CENTS[clean]
    if "annual" in clean or "year" in clean:
        return _PRODUCT_MRR_CENTS["fitfo_premium_annual"]
    return _DEFAULT_MONTHLY_MRR_CENTS


def _resolve_project_id(secret: str) -> tuple[Optional[str], Optional[str]]:
    explicit = _project_id_from_env()
    if explicit:
        return explicit, None

    url = f"{RC_V2_API_BASE}/projects"
    try:
        with httpx.Client(timeout=httpx.Timeout(15.0, connect=5.0)) as client:
            response = client.get(url, headers=_auth_headers(secret))
            response.raise_for_status()
            body = response.json()
    except httpx.HTTPStatusError as exc:
        detail = exc.response.text.strip()[:200] if exc.response is not None else ""
        message = f"projects HTTP {exc.response.status_code}"
        if detail:
            message = f"{message}: {detail}"
        return None, message
    except Exception as exc:
        return None, str(exc)[:200]

    items = body.get("items") if isinstance(body, dict) else None
    if not isinstance(items, list) or not items:
        return None, "No RevenueCat projects found for this API key"

    project_id = str(items[0].get("id") or "").strip()
    if not project_id:
        return None, "RevenueCat projects response missing id"
    if len(items) > 1:
        _LOG.info(
            "Multiple RevenueCat projects found; using %s (set REVENUECAT_PROJECT_ID to override)",
            project_id,
        )
    return project_id, None


def _auth_headers(secret: str) -> Dict[str, str]:
    token = secret if secret.lower().startswith("bearer ") else f"Bearer {secret}"
    return {
        "Authorization": token,
        "Accept": "application/json",
    }


def _metric_map(metrics: Iterable[Any]) -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    for row in metrics:
        if not isinstance(row, Mapping):
            continue
        metric_id = str(row.get("id") or "").strip().lower()
        if metric_id:
            out[metric_id] = row.get("value")
    return out


def _money_metric_to_cents(value: Any) -> Optional[int]:
    """RevenueCat chart/overview money metrics are returned in cents."""
    if value is None:
        return None
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        if value.is_integer():
            return int(value)
        # Revenue totals endpoint can return decimal dollars.
        return int(round(value * 100))
    if isinstance(value, str) and value.strip():
        try:
            parsed = float(value)
        except ValueError:
            return None
        if parsed.is_integer():
            return int(parsed)
        return int(round(parsed * 100))
    return None


def _count_metric(value: Any) -> Optional[int]:
    if value is None or isinstance(value, bool):
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _pick_metric(metric_map: Mapping[str, Any], ids: frozenset[str]) -> Any:
    for metric_id in ids:
        if metric_id in metric_map:
            return metric_map[metric_id]
    return None


def _apply_fitfo_list_price_mrr(
    *,
    active_subscriptions: Optional[int],
    mrr_cents: Optional[int],
    arr_cents: Optional[int],
) -> tuple[Optional[int], Optional[int]]:
    """Admin dashboard MRR = paying active subs × $6/mo (trials excluded upstream)."""
    if active_subscriptions is not None and active_subscriptions > 0:
        derived_mrr = active_subscriptions * FITFO_SUBSCRIPTION_MRR_CENTS
        return derived_mrr, derived_mrr * 12
    return mrr_cents, arr_cents


def _fetch_overview(secret: str, project_id: str) -> tuple[Optional[Dict[str, Any]], Optional[str]]:
    url = f"{RC_V2_API_BASE}/projects/{quote(project_id, safe='')}/metrics/overview"
    try:
        with httpx.Client(timeout=httpx.Timeout(15.0, connect=5.0)) as client:
            response = client.get(
                url,
                headers=_auth_headers(secret),
                params={"currency": "USD"},
            )
            response.raise_for_status()
            body = response.json()
    except httpx.HTTPStatusError as exc:
        detail = exc.response.text.strip()[:200] if exc.response is not None else ""
        message = f"overview HTTP {exc.response.status_code}"
        if detail:
            message = f"{message}: {detail}"
        return None, message
    except Exception as exc:
        return None, str(exc)[:200]

    if not isinstance(body, dict):
        return None, "overview response was not an object"
    metrics = body.get("metrics")
    if not isinstance(metrics, list):
        return None, "overview response missing metrics"
    return body, None


def _fetch_revenue_total(
    secret: str,
    project_id: str,
    *,
    start: date,
    end: date,
) -> tuple[Optional[int], Optional[str]]:
    url = f"{RC_V2_API_BASE}/projects/{quote(project_id, safe='')}/metrics/revenue"
    try:
        with httpx.Client(timeout=httpx.Timeout(15.0, connect=5.0)) as client:
            response = client.get(
                url,
                headers=_auth_headers(secret),
                params={
                    "start_date": start.isoformat(),
                    "end_date": end.isoformat(),
                    "currency": "USD",
                    "revenue_type": "proceeds",
                },
            )
            response.raise_for_status()
            body = response.json()
    except httpx.HTTPStatusError as exc:
        detail = exc.response.text.strip()[:200] if exc.response is not None else ""
        message = f"revenue HTTP {exc.response.status_code}"
        if detail:
            message = f"{message}: {detail}"
        _LOG.info("RevenueCat revenue metric unavailable: %s", message)
        return None, message
    except Exception as exc:
        message = str(exc)[:200]
        _LOG.info("RevenueCat revenue metric unavailable: %s", message)
        return None, message

    if not isinstance(body, dict):
        return None, "revenue response was not an object"
    cents = _money_metric_to_cents(body.get("value"))
    return cents, None


def _fetch_db_mirror_metrics() -> Optional[Dict[str, Any]]:
    """Estimate app subscription metrics from the webhook mirror table."""
    from app.services.supabase_db import (
        SupabaseNotConfiguredError,
        _revenuecat_row_is_active_subscriber,
        get_supabase,
    )

    try:
        supa = get_supabase()
        result = (
            supa.table("revenuecat_users")
            .select("subscription_status, product_id, expires_at")
            .execute()
        )
    except SupabaseNotConfiguredError:
        return None
    except Exception as exc:
        _LOG.info("RevenueCat DB mirror unavailable: %s", exc)
        return None

    rows = result.data or []
    if not rows:
        return None

    now = datetime.now(timezone.utc)
    active_subscriptions = 0
    active_trials = 0
    mrr_cents = 0

    for row in rows:
        if not isinstance(row, Mapping):
            continue
        status = str(row.get("subscription_status") or "").strip().lower()
        if not _revenuecat_row_is_active_subscriber(row, now=now):
            continue
        if status == "trialing":
            active_trials += 1
            continue
        if status in ("active", "cancelled"):
            active_subscriptions += 1
            mrr_cents += _product_mrr_cents(str(row.get("product_id") or ""))

    if active_subscriptions == 0 and active_trials == 0:
        return None

    mrr_cents, arr_cents = _apply_fitfo_list_price_mrr(
        active_subscriptions=active_subscriptions,
        mrr_cents=mrr_cents or None,
        arr_cents=None,
    )
    return {
        "available": True,
        "configured": True,
        "project_id": _project_id_from_env() or None,
        "dashboard_url": _dashboard_url(_project_id_from_env() or None),
        "active_subscriptions": active_subscriptions,
        "active_trials": active_trials,
        "mrr_cents": mrr_cents or None,
        "arr_cents": arr_cents,
        "revenue_7d_cents": None,
        "currency": "usd",
        "source": "revenuecat_db_mirror",
    }


def get_revenuecat_business_metrics() -> Dict[str, Any]:
    """Pull FitFo app subscription metrics from RevenueCat Charts API v2."""
    secret = _v2_secret_api_key()
    if secret:
        project_id, project_error = _resolve_project_id(secret)
        if project_id:
            overview_body, overview_error = _fetch_overview(secret, project_id)
            if overview_body is not None:
                metric_map = _metric_map(overview_body.get("metrics") or [])
                mrr_cents = _money_metric_to_cents(_pick_metric(metric_map, _MRR_IDS))
                arr_cents = _money_metric_to_cents(_pick_metric(metric_map, _ARR_IDS))
                if arr_cents is None and mrr_cents is not None:
                    arr_cents = mrr_cents * 12

                active_subscriptions = _count_metric(
                    _pick_metric(metric_map, _ACTIVE_SUB_IDS)
                )
                active_trials = _count_metric(_pick_metric(metric_map, _ACTIVE_TRIAL_IDS))

                mrr_cents, arr_cents = _apply_fitfo_list_price_mrr(
                    active_subscriptions=active_subscriptions,
                    mrr_cents=mrr_cents,
                    arr_cents=arr_cents,
                )

                end = date.today()
                start = end - timedelta(days=6)
                revenue_7d_cents, revenue_error = _fetch_revenue_total(
                    secret,
                    project_id,
                    start=start,
                    end=end,
                )
                if revenue_error:
                    _LOG.info("RevenueCat 7d revenue skipped: %s", revenue_error)

                currency = str(overview_body.get("currency") or "USD").lower()

                return {
                    "available": True,
                    "configured": True,
                    "project_id": project_id,
                    "dashboard_url": _dashboard_url(project_id),
                    "active_subscriptions": active_subscriptions,
                    "active_trials": active_trials,
                    "mrr_cents": mrr_cents,
                    "arr_cents": arr_cents,
                    "revenue_7d_cents": revenue_7d_cents,
                    "currency": currency,
                    "source": "revenuecat_charts_v2",
                }

            _LOG.info(
                "RevenueCat Charts overview unavailable (%s); trying DB mirror",
                overview_error,
            )
        elif project_error:
            _LOG.info(
                "RevenueCat project resolution failed (%s); trying DB mirror",
                project_error,
            )

    mirror = _fetch_db_mirror_metrics()
    if mirror is not None:
        return mirror

    if secret:
        return _empty_metrics(
            configured=True,
            error="Charts API unavailable — set a V2 secret key with charts_metrics:overview:read",
        )

    return _empty_metrics(configured=False)


_ACTIVE_USER_OVERVIEW_IDS = frozenset(
    {"active_users", "customers_active", "active_customers"}
)


def _empty_active_user_metrics(*, configured: bool, error: Optional[str] = None) -> Dict[str, Any]:
    out: Dict[str, Any] = {
        "available": False,
        "configured": configured,
        "source": None,
        "mau": None,
        "prior_mau": None,
        "wau": None,
        "prior_wau": None,
        "dau": None,
        "prior_dau": None,
        "dau_mau_ratio": None,
        "prior_dau_mau_ratio": None,
        "latest_activity_date": None,
        "dau_series": [],
    }
    if error:
        out["error"] = error[:200]
    return out


def _chart_period_values(body: Mapping[str, Any]) -> list[tuple[str, int, bool]]:
    """Normalize a RevenueCat chart payload into (label, value, incomplete) rows."""
    periods = body.get("periods") or []
    values = body.get("values") or []
    if not isinstance(periods, list) or not isinstance(values, list):
        return []

    out: list[tuple[str, int, bool]] = []
    for index, period in enumerate(periods):
        if index >= len(values) or not isinstance(period, Mapping):
            continue
        raw = values[index]
        if isinstance(raw, list):
            raw = raw[0] if raw else None
        count = _count_metric(raw)
        if count is None:
            continue
        label = str(
            period.get("display_name")
            or period.get("start_date")
            or period.get("label")
            or index
        )
        incomplete = bool(period.get("incomplete"))
        out.append((label, count, incomplete))
    return out


def _usable_period_values(
    points: list[tuple[str, int, bool]], *, prefer_complete: bool = True
) -> list[int]:
    if prefer_complete:
        complete = [value for _, value, incomplete in points if not incomplete]
        if complete:
            return complete
    return [value for _, value, _ in points]


def _fetch_customers_active_chart(
    secret: str,
    project_id: str,
    *,
    start: date,
    end: date,
    resolution: str,
) -> tuple[Optional[Dict[str, Any]], Optional[str]]:
    url = (
        f"{RC_V2_API_BASE}/projects/{quote(project_id, safe='')}"
        f"/charts/customers_active"
    )
    try:
        with httpx.Client(timeout=httpx.Timeout(15.0, connect=5.0)) as client:
            response = client.get(
                url,
                headers=_auth_headers(secret),
                params={
                    "start_date": start.isoformat(),
                    "end_date": end.isoformat(),
                    "resolution": resolution,
                    "currency": "USD",
                },
            )
            response.raise_for_status()
            body = response.json()
    except httpx.HTTPStatusError as exc:
        detail = exc.response.text.strip()[:200] if exc.response is not None else ""
        message = f"customers_active/{resolution} HTTP {exc.response.status_code}"
        if detail:
            message = f"{message}: {detail}"
        return None, message
    except Exception as exc:
        return None, str(exc)[:200]

    if not isinstance(body, dict):
        return None, "customers_active response was not an object"
    return body, None


def _stickiness_ratio(dau: Optional[int], mau: Optional[int]) -> Optional[float]:
    if dau is None or mau is None or mau <= 0:
        return None
    return round(dau / mau, 3)


def get_revenuecat_active_user_metrics(*, days: int = 30) -> Dict[str, Any]:
    """MAU/WAU/DAU from RevenueCat's customers_active chart.

    RevenueCat counts App User IDs that communicated with the SDK during each
    period — the same signal that powers the dashboard's Active Users card.
    Used by the executive board instead of user_daily_activity (212), which
    only has history from whenever that migration landed.
    """
    secret = _v2_secret_api_key()
    if not secret:
        return _empty_active_user_metrics(configured=False)

    project_id, project_error = _resolve_project_id(secret)
    if not project_id:
        return _empty_active_user_metrics(configured=True, error=project_error)

    window = normalize_board_days(days)
    # RevenueCat daily charts are only used for sparklines; cap fetch size.
    chart_window = min(window, 365)
    end = date.today()
    start_day = end - timedelta(days=max(chart_window + 7, 45))
    start_week = end - timedelta(days=21)
    start_month = end - timedelta(days=75)

    day_body, day_error = _fetch_customers_active_chart(
        secret,
        project_id,
        start=start_day,
        end=end,
        resolution="day",
    )
    week_body, week_error = _fetch_customers_active_chart(
        secret,
        project_id,
        start=start_week,
        end=end,
        resolution="week",
    )
    month_body, month_error = _fetch_customers_active_chart(
        secret,
        project_id,
        start=start_month,
        end=end,
        resolution="month",
    )

    day_points = _chart_period_values(day_body or {})
    week_points = _chart_period_values(week_body or {})
    month_points = _chart_period_values(month_body or {})

    if not day_points and not week_points and not month_points:
        errors = ", ".join(
            err for err in (day_error, week_error, month_error) if err
        )
        return _empty_active_user_metrics(
            configured=True,
            error=errors or "customers_active returned no data",
        )

    day_values = _usable_period_values(day_points)
    week_values = _usable_period_values(week_points)
    month_values = _usable_period_values(month_points)

    dau = day_values[-1] if day_values else None
    prior_dau = day_values[-2] if len(day_values) >= 2 else None
    wau = week_values[-1] if week_values else None
    prior_wau = week_values[-2] if len(week_values) >= 2 else None
    mau = month_values[-1] if month_values else None
    prior_mau = month_values[-2] if len(month_values) >= 2 else None

    dau_mau_ratio = _stickiness_ratio(dau, mau)
    prior_dau_mau_ratio = _stickiness_ratio(prior_dau, prior_mau)

    dau_series = [
        {"label": label, "value": float(value)}
        for label, value, _incomplete in day_points[-chart_window:]
    ]

    latest_activity_date: Optional[str] = None
    if day_points:
        latest_label = day_points[-1][0]
        if len(latest_label) >= 10 and latest_label[4] == "-":
            latest_activity_date = latest_label[:10]
        else:
            latest_activity_date = end.isoformat()

    return {
        "available": any(value is not None for value in (mau, wau, dau)),
        "configured": True,
        "source": "revenuecat_charts_v2",
        "project_id": project_id,
        "mau": mau,
        "prior_mau": prior_mau,
        "wau": wau,
        "prior_wau": prior_wau,
        "dau": dau,
        "prior_dau": prior_dau,
        "dau_mau_ratio": dau_mau_ratio,
        "prior_dau_mau_ratio": prior_dau_mau_ratio,
        "latest_activity_date": latest_activity_date,
        "dau_series": dau_series,
    }
