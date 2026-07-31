"""Growth & acquisition metrics for the admin data board.

Answers where users come from and whether they ever start using the product:
signup volume, the activation funnel, time-to-first-workout, signup-method
mix, acquisition-surface mix, referral-loop health (K-factor), platform mix,
and week-over-week growth. All aggregation lives in the
`board_growth_metrics` SQL function (sql/214_board_growth.sql); this module
just calls the RPC and degrades gracefully — including when migration 214
hasn't landed yet, so the admin dashboard still renders. See that migration's
header comment for the attribution caveats (signup-method and
acquisition-surface classification are best-effort; there is no true
"invites sent" signal so K-factor is computed from accepted referrals only).

Never raises: every public entry point returns a plain dict.
"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List

from app.services import board_rpc, supabase_db
from app.services.board_window import normalize_board_days

logger = logging.getLogger(__name__)

_ARRAY_FIELDS = (
    "signups_daily",
    "signups_weekly",
    "funnel",
    "signup_method_mix",
    "acquisition_mix",
    "platform_mix",
    "bottlenecks",
)

_NUMERIC_FIELDS = (
    "onboarded_rate_pct",
    "prior_onboarded_rate_pct",
    "activated_rate_pct",
    "prior_activated_rate_pct",
    "median_hours_to_first_workout",
    "prior_median_hours_to_first_workout",
    "p90_hours_to_first_workout",
    "never_worked_out_share_pct",
    "k_factor",
    "prior_k_factor",
    "referral_share_pct",
    "prior_referral_share_pct",
    "wow_growth_pct",
    "compounding_weekly_growth_pct",
)

_INT_FIELDS = (
    "signups_total",
    "prior_signups_total",
    "unattributed_users",
    "referred_signups_window",
    "referring_users_window",
)

_DEGRADED_ARRAYS: Dict[str, List[Any]] = {key: [] for key in _ARRAY_FIELDS}
_DEGRADED_NUMERICS: Dict[str, None] = {key: None for key in _NUMERIC_FIELDS}
_DEGRADED_INTS: Dict[str, int] = {key: 0 for key in _INT_FIELDS}

_DEGRADED_BASE: Dict[str, Any] = {
    "available": False,
    **_DEGRADED_INTS,
    **_DEGRADED_ARRAYS,
    **_DEGRADED_NUMERICS,
    "source": "supabase",
}


def _to_float(value: Any) -> float | None:
    """Cast Decimal/str/int -> float, or None. Never raises."""
    if value is None:
        return None
    try:
        result = float(value)
    except (TypeError, ValueError):
        return None
    return result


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


def _to_list(value: Any) -> List[Any]:
    if isinstance(value, list):
        return value
    return []


def _num(value: Any) -> float:
    try:
        return float(value)
    except (TypeError, ValueError):
        return 0.0


def _compute_bottlenecks(funnel: List[Any]) -> List[str]:
    """Turn the funnel's step-to-step counts into concrete callout copy.

    Pure post-processing of numbers the RPC already aggregated (not a new
    aggregate query), so it lives here rather than in SQL: for each
    consecutive step pair, the drop-off is `(prev - cur) / prev`. The two or
    three worst drops are phrased as work items, e.g. "Onboarding complete →
    First workout logged loses 61% (12 users) — the biggest single drop in
    the funnel." Steps with no prior population (prev == 0) are skipped
    rather than divided by zero.
    """
    if not isinstance(funnel, list) or len(funnel) < 2:
        return []

    pairs: list[tuple[float, float, str, str]] = []
    for i in range(1, len(funnel)):
        prev_step = funnel[i - 1] if isinstance(funnel[i - 1], dict) else {}
        cur_step = funnel[i] if isinstance(funnel[i], dict) else {}
        prev_value = _num(prev_step.get("value"))
        cur_value = _num(cur_step.get("value"))
        if prev_value <= 0:
            continue
        drop_pct = max(0.0, (prev_value - cur_value) / prev_value * 100.0)
        lost = max(0.0, prev_value - cur_value)
        prev_label = str(prev_step.get("label") or "?")
        cur_label = str(cur_step.get("label") or "?")
        pairs.append((drop_pct, lost, prev_label, cur_label))

    pairs.sort(key=lambda p: (-p[0], -p[1]))

    ordinals = [
        "the biggest single drop in the funnel",
        "the second-biggest drop in the funnel",
        "the third-biggest drop in the funnel",
    ]
    bottlenecks: List[str] = []
    for idx, (drop_pct, lost, prev_label, cur_label) in enumerate(pairs[:3]):
        if drop_pct < 1.0:
            continue
        ordinal = ordinals[idx] if idx < len(ordinals) else f"the #{idx + 1} drop in the funnel"
        bottlenecks.append(
            f"{prev_label} → {cur_label} loses {drop_pct:.0f}% "
            f"({int(round(lost))} users) — {ordinal}."
        )
    return bottlenecks


def _degraded_headline_fallback(*, days: int) -> Dict[str, Any]:
    """Direct-table fallback for the single headline number (new signups in
    the window) so something real renders before migration 214 is applied.

    Marked `degraded: True` — this is a stopgap, not the full section: every
    other field (funnel, mixes, K-factor, etc.) needs the RPC and stays at
    its zeroed/None default until the migration lands.
    """
    payload = {**_DEGRADED_BASE, "days": days}
    try:
        supa = supabase_db.get_supabase()
        window_start = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
        result = (
            supa.table("profiles")
            .select("id", count="exact")
            .gte("created_at", window_start)
            .execute()
        )
        count = getattr(result, "count", None)
        if count is None:
            count = len(result.data or [])
        payload["signups_total"] = _to_int(count)
        payload["available"] = True
        payload["degraded"] = True
        payload["degraded_reason"] = (
            "board_growth_metrics SQL function is not deployed yet "
            "(migration 214_board_growth.sql). Showing a direct count of new "
            "signups only; the rest of this section (funnel, acquisition mix, "
            "referral loop, etc.) needs that migration applied."
        )
    except Exception as exc:  # pragma: no cover - defensive
        logger.warning("board_growth headline fallback query failed: %s", exc)
        payload["unavailable_reason"] = (
            "board_growth_metrics RPC is missing and the direct signups "
            f"fallback also failed: {exc}"
        )
    return payload


def get_growth_board(*, days: int = 30) -> Dict[str, Any]:
    """Growth & acquisition board payload. Never raises.

    On success, returns `available: True` with every metric the RPC
    produces. On any failure (migration 214 not applied, RPC error,
    malformed response) this falls back to a direct-count headline number
    (marked `degraded: True`) so the KPI tile still shows something real,
    with every other field zeroed out and `available` reflecting whether
    even that fallback worked.
    """
    window = normalize_board_days(days)

    try:
        result = board_rpc.call("board_growth_metrics", {"p_days": window})
    except Exception as exc:
        logger.warning("board_growth_metrics RPC failed: %s", exc)
        if board_rpc.is_timeout_error(exc):
            return {
                **_DEGRADED_BASE,
                "days": window,
                "available": False,
                "unavailable_reason": str(exc),
                "cache_negative": True,
            }
        return _degraded_headline_fallback(days=window)

    row: Any = result.data
    if isinstance(row, list):
        row = row[0] if row else None
    if not isinstance(row, dict):
        logger.warning("board_growth_metrics RPC returned no usable row")
        return _degraded_headline_fallback(days=window)

    try:
        payload: Dict[str, Any] = {
            "available": True,
            "days": window,
            "source": "supabase",
        }
        for key in _INT_FIELDS:
            payload[key] = _to_int(row.get(key))
        for key in _ARRAY_FIELDS:
            payload[key] = _to_list(row.get(key))
        for key in _NUMERIC_FIELDS:
            payload[key] = _to_float(row.get(key))
        payload["bottlenecks"] = _compute_bottlenecks(payload["funnel"])
        return payload
    except Exception as exc:  # pragma: no cover - defensive, should not happen
        logger.warning("board_growth_metrics response parsing failed: %s", exc)
        return _degraded_headline_fallback(days=window)
