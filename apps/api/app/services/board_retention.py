"""Retention & cohorts for the admin data board.

Who is still here weeks after they signed up: weekly/monthly signup-cohort
retention heatmaps, classic D1/D7/D14/D30/D60/D90 retention, a first-week-
behaviour "aha moment" split, an unbounded retention decay curve,
resurrection, streak survival, streak-freeze consumption, and MAU
engagement-depth bands.

All aggregation lives in the `board_retention_metrics` SQL function
(sql/215_board_retention.sql) — this module just calls the RPC, coerces
Decimals to floats so the payload always JSON-serialises, and degrades
gracefully when the migration hasn't landed yet (or any other failure),
returning ``{"available": False, ...}`` instead of raising. Section modules
on this board are contractually non-raising (see admin_board.py's docstring)
because a blank admin page is worse than a card that says "not available yet".

Primary activity signal: public.completed_workouts (real workouts only —
synthetic rest_day/admin_streak_restore/streak_freeze rows excluded). That
table has existed since launch, so every number built on it is honest from
day one. Secondary signal: public.user_daily_activity (app opens), which only
has history from whenever migration 212 was applied — returned separately as
`app_open_retention`, alongside `app_open_history_start` so the UI can be
explicit about where that signal's history begins. The two are never
blended into one number; see sql/215_board_retention.sql's header comment
for the full rationale.
"""

from __future__ import annotations

import logging
from decimal import Decimal
from typing import Any, Dict

from app.services import board_rpc
from app.services.board_window import normalize_board_days

logger = logging.getLogger(__name__)

_DEGRADED: Dict[str, Any] = {
    "available": False,
    "total_users": 0,
    "mau_total": 0,
    "app_open_history_start": None,
    "weekly_cohorts": [],
    "monthly_cohorts": [],
    "classic_retention": {},
    "first_week_behavior": [],
    "rolling_retention_curve": [],
    "resurrection": {"dormant_users": 0, "resurrected_users": 0, "resurrection_rate_pct": None},
    "streak_distribution": [],
    "streak_survival": {
        "users_with_streak": 0,
        "survival_7d_pct": None,
        "survival_14d_pct": None,
        "survival_30d_pct": None,
    },
    "freeze_stats": {
        "earned_total": 0,
        "consumed_total": 0,
        "consumed_in_window": 0,
        "consumption_rate_pct": None,
    },
    "power_user_bands": [],
    "app_open_retention": {},
    "source": "supabase",
}


def _clean(value: Any) -> Any:
    """Recursively coerce Decimals (and anything Decimal-like) to float/int.

    The Supabase client decodes RPC JSON via the stdlib `json` module, which
    never produces Decimal, but this is cheap insurance against a client
    change or a driver swap upstream, and it's the one rule the task calls
    out explicitly: every returned number must be JSON-serialisable.
    """
    if isinstance(value, Decimal):
        as_float = float(value)
        return int(as_float) if as_float.is_integer() else as_float
    if isinstance(value, dict):
        return {k: _clean(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_clean(v) for v in value]
    return value


def _int(row: Dict[str, Any], key: str) -> int:
    value = row.get(key)
    try:
        return int(value) if value is not None else 0
    except (TypeError, ValueError):
        return 0


def get_retention_board(*, days: int = 30) -> Dict[str, Any]:
    """Retention & cohorts board payload. Never raises.

    On any failure (RPC missing because migration 215 hasn't been applied,
    table missing, transient DB error, malformed response) this returns a
    zeroed-out dict with `available: False` so admin_board.py's envelope
    always serialises and the section renders `Unavailable` instead of
    blanking the page.
    """
    window = normalize_board_days(days)
    try:
        result = board_rpc.call("board_retention_metrics", {"p_days": window})
    except Exception as exc:
        logger.warning(
            "board_retention_metrics RPC failed (has sql/215_board_retention.sql "
            "been applied?): %s",
            exc,
        )
        return {
            **_DEGRADED,
            "days": window,
            "unavailable_reason": str(exc),
            "cache_negative": board_rpc.is_timeout_error(exc),
        }

    row: Any = result.data
    if isinstance(row, list):
        row = row[0] if row else None
    if not isinstance(row, dict):
        logger.warning("board_retention_metrics RPC returned no usable row")
        return {**_DEGRADED, "days": window}

    try:
        payload = {
            "available": True,
            "days": window,
            "total_users": _int(row, "total_users"),
            "mau_total": _int(row, "mau_total"),
            "app_open_history_start": row.get("app_open_history_start"),
            "weekly_cohorts": _clean(row.get("weekly_cohorts")) or [],
            "monthly_cohorts": _clean(row.get("monthly_cohorts")) or [],
            "classic_retention": _clean(row.get("classic_retention")) or {},
            "first_week_behavior": _clean(row.get("first_week_behavior")) or [],
            "rolling_retention_curve": _clean(row.get("rolling_retention_curve")) or [],
            "resurrection": _clean(row.get("resurrection"))
            or _DEGRADED["resurrection"],
            "streak_distribution": _clean(row.get("streak_distribution")) or [],
            "streak_survival": _clean(row.get("streak_survival"))
            or _DEGRADED["streak_survival"],
            "freeze_stats": _clean(row.get("freeze_stats")) or _DEGRADED["freeze_stats"],
            "power_user_bands": _clean(row.get("power_user_bands")) or [],
            "app_open_retention": _clean(row.get("app_open_retention")) or {},
            "source": "supabase",
        }
    except Exception:
        logger.exception("board_retention_metrics RPC returned malformed data")
        return {**_DEGRADED, "days": window}

    return payload
