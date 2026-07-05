"""Live RevenueCat Charts API metrics for the admin business dashboard."""

from __future__ import annotations

import logging
import os
from datetime import date, timedelta
from typing import Any, Dict, Iterable, Mapping, Optional
from urllib.parse import quote

import httpx

_LOG = logging.getLogger(__name__)

RC_V2_API_BASE = "https://api.revenuecat.com/v2"

# Overview metric ids we normalize into dashboard fields.
_MRR_IDS = frozenset({"mrr", "monthly_recurring_revenue"})
_ARR_IDS = frozenset({"arr", "annual_recurring_revenue"})
_ACTIVE_SUB_IDS = frozenset(
    {"active_subscriptions", "actives", "active_subscriptions_count"}
)
_ACTIVE_TRIAL_IDS = frozenset({"active_trials", "trials"})


def _v2_secret_api_key() -> str:
    for name in (
        "REVENUECAT_V2_SECRET_API_KEY",
        "REVENUECAT_CHARTS_SECRET_API_KEY",
    ):
        value = (os.environ.get(name) or "").strip()
        if value:
            return value
    return ""


def _project_id() -> str:
    return (os.environ.get("REVENUECAT_PROJECT_ID") or "").strip()


def is_configured() -> bool:
    return bool(_v2_secret_api_key() and _project_id())


def _empty_metrics(*, configured: bool, error: Optional[str] = None) -> Dict[str, Any]:
    out: Dict[str, Any] = {
        "available": False,
        "configured": configured,
        "project_id": _project_id() or None,
        "dashboard_url": _dashboard_url(),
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


def _dashboard_url() -> Optional[str]:
    project_id = _project_id()
    if not project_id:
        return None
    return f"https://app.revenuecat.com/projects/{quote(project_id, safe='')}/overview"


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


def get_revenuecat_business_metrics() -> Dict[str, Any]:
    """Pull FitFo app subscription metrics from RevenueCat Charts API v2."""
    project_id = _project_id()
    secret = _v2_secret_api_key()
    if not secret or not project_id:
        return _empty_metrics(configured=False)

    overview_body, overview_error = _fetch_overview(secret, project_id)
    if overview_error or overview_body is None:
        return _empty_metrics(configured=True, error=overview_error or "overview failed")

    metric_map = _metric_map(overview_body.get("metrics") or [])
    mrr_cents = _money_metric_to_cents(_pick_metric(metric_map, _MRR_IDS))
    arr_cents = _money_metric_to_cents(_pick_metric(metric_map, _ARR_IDS))
    if arr_cents is None and mrr_cents is not None:
        arr_cents = mrr_cents * 12

    active_subscriptions = _count_metric(_pick_metric(metric_map, _ACTIVE_SUB_IDS))
    active_trials = _count_metric(_pick_metric(metric_map, _ACTIVE_TRIAL_IDS))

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
        "dashboard_url": _dashboard_url(),
        "active_subscriptions": active_subscriptions,
        "active_trials": active_trials,
        "mrr_cents": mrr_cents,
        "arr_cents": arr_cents,
        "revenue_7d_cents": revenue_7d_cents,
        "currency": currency,
        "source": "revenuecat_charts_v2",
    }
