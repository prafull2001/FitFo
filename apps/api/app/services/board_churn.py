"""Admin data board — Churn & retention loss.

Calls the `board_churn_metrics` SQL function (sql/216_board_churn.sql), which
does all the aggregation: stated cancellation reasons + verbatim comments,
voluntary vs involuntary churn, logo + revenue churn with prior-period
deltas, survival/tenure-at-churn, silent (usage) churn among current payers,
a ranked at-risk user list, the win-back pool, and pause-vs-cancel counts.

This module never raises. Three tiers, worst case first:

  1. RPC missing (migration 216 not applied yet) or errors -> fall back to
     the EXISTING `admin_churn.list_churn_board()` (a working, non-RPC
     Python aggregation) so the section still renders real data. Marked
     ``available: True, degraded: True`` with a reason.
  2. RPC present and returns a usable row -> full payload, ``degraded: False``.
  3. Both the RPC and the fallback fail -> ``available: False`` zeroed dict,
     same shape as everything else, so the frontend never has to special-case
     a missing key.
"""

from __future__ import annotations

import logging
from typing import Any, Dict, List, Optional

from app.services import board_rpc
from app.services.supabase_db import get_supabase
from app.services.board_window import normalize_board_days

logger = logging.getLogger(__name__)


def _int(value: Any) -> int:
    try:
        return int(value) if value is not None else 0
    except (TypeError, ValueError):
        return 0


def _num(value: Any) -> Optional[float]:
    """Cast a Postgres numeric (which may arrive as Decimal/str) to float."""
    if value is None:
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _list(value: Any) -> List[Any]:
    return value if isinstance(value, list) else []


def _obj(value: Any) -> Dict[str, Any]:
    return value if isinstance(value, dict) else {}


# Fully-zeroed shape shared by every failure path so the frontend interface
# never has to special-case a missing key — only `available`/`degraded` and
# the `*_reason` strings change.
_EMPTY: Dict[str, Any] = {
    "days": 30,
    "window_start": None,
    "window_end": None,
    "active_subscribers_now": None,
    "churned_users_window": None,
    "logo_churn_rate": None,
    "prior_churned_users_window": None,
    "prior_logo_churn_rate": None,
    "pro_voluntary_window": None,
    "pro_involuntary_window": None,
    "coaching_voluntary_window": None,
    "coaching_involuntary_window": None,
    "prior_voluntary_window": None,
    "prior_involuntary_window": None,
    "pro_in_grace_now": None,
    "coaching_past_due_now": None,
    "gross_revenue_churn_cents": None,
    "net_revenue_churn_cents": None,
    "prior_gross_revenue_churn_cents": None,
    "median_tenure_days": None,
    "tenure_buckets": {},
    "tenure_sample_size": 0,
    "paying_users_total": None,
    "silent_churn_14d": None,
    "silent_churn_28d": None,
    "silent_churn_60d": None,
    "reasons": [],
    "reasons_submissions_total": 0,
    "comments": [],
    "comments_total": 0,
    "at_risk": [],
    "at_risk_total": 0,
    "winback": {},
    "winback_total": 0,
    "pauses_available": False,
    "pauses_active": 0,
    "pauses_resumed": 0,
    "pauses_expired": 0,
    "pauses_canceled": 0,
    "pauses_total": 0,
    "source": None,
    "degraded": False,
    "degraded_reason": None,
}


def _rpc_payload(row: Dict[str, Any], *, days: int) -> Dict[str, Any]:
    return {
        "available": True,
        "days": _int(row.get("days")) or days,
        "window_start": row.get("window_start"),
        "window_end": row.get("window_end"),
        "active_subscribers_now": _int(row.get("active_subscribers_now")),
        "churned_users_window": _int(row.get("churned_users_window")),
        "logo_churn_rate": _num(row.get("logo_churn_rate")),
        "prior_churned_users_window": _int(row.get("prior_churned_users_window")),
        "prior_logo_churn_rate": _num(row.get("prior_logo_churn_rate")),
        "pro_voluntary_window": _int(row.get("pro_voluntary_window")),
        "pro_involuntary_window": _int(row.get("pro_involuntary_window")),
        "coaching_voluntary_window": _int(row.get("coaching_voluntary_window")),
        "coaching_involuntary_window": _int(row.get("coaching_involuntary_window")),
        "prior_voluntary_window": _int(row.get("prior_voluntary_window")),
        "prior_involuntary_window": _int(row.get("prior_involuntary_window")),
        "pro_in_grace_now": _int(row.get("pro_in_grace_now")),
        "coaching_past_due_now": _int(row.get("coaching_past_due_now")),
        "gross_revenue_churn_cents": _num(row.get("gross_revenue_churn_cents")) or 0.0,
        "net_revenue_churn_cents": _num(row.get("net_revenue_churn_cents")) or 0.0,
        "prior_gross_revenue_churn_cents": _num(row.get("prior_gross_revenue_churn_cents")) or 0.0,
        "median_tenure_days": _num(row.get("median_tenure_days")),
        "tenure_buckets": _obj(row.get("tenure_buckets")),
        "tenure_sample_size": _int(row.get("tenure_sample_size")),
        "paying_users_total": _int(row.get("paying_users_total")),
        "silent_churn_14d": _int(row.get("silent_churn_14d")),
        "silent_churn_28d": _int(row.get("silent_churn_28d")),
        "silent_churn_60d": _int(row.get("silent_churn_60d")),
        "reasons": _list(row.get("reasons")),
        "reasons_submissions_total": _int(row.get("reasons_submissions_total")),
        "comments": _list(row.get("comments")),
        "comments_total": _int(row.get("comments_total")),
        "at_risk": _list(row.get("at_risk")),
        "at_risk_total": _int(row.get("at_risk_total")),
        "winback": _obj(row.get("winback")),
        "winback_total": _int(row.get("winback_total")),
        "pauses_available": bool(row.get("pauses_available")),
        "pauses_active": _int(row.get("pauses_active")),
        "pauses_resumed": _int(row.get("pauses_resumed")),
        "pauses_expired": _int(row.get("pauses_expired")),
        "pauses_canceled": _int(row.get("pauses_canceled")),
        "pauses_total": _int(row.get("pauses_total")),
        "source": "board_churn_metrics",
        "degraded": False,
        "degraded_reason": None,
    }


def _fallback_payload(*, days: int) -> Dict[str, Any]:
    """Best-effort render from the existing admin_churn.list_churn_board()
    before migration 216 has landed. Reuses its reason rollup, and turns its
    per-event rows into a reduced at-risk / comments view. Coarser than the
    RPC (no logo/revenue churn rate, no survival curve, no streak signal —
    those need the SQL aggregation this fallback doesn't have), but real
    data rather than a blank card.
    """
    from app.services.admin_churn import list_churn_board

    board = list_churn_board(product="all", days=days, limit=200, offset=0, include_pending=True)
    summary = board.get("summary") or {}
    items = board.get("items") or []

    reasons = [
        {
            "code": r.get("code"),
            "label": r.get("label"),
            "count": _int(r.get("count")),
            "share": None,
        }
        for r in (summary.get("reason_breakdown") or [])[:20]
    ]

    comments = [
        {
            "id": it.get("id"),
            "created_at": it.get("churned_at"),
            "product": it.get("product"),
            "reason_code": it.get("reason_code"),
            "comment": it.get("reason"),
        }
        for it in items
        if it.get("reason")
    ][:50]

    at_risk: List[Dict[str, Any]] = []
    for it in items:
        if not it.get("user_id") or it.get("churn_stage") != "pending":
            # Only "pending" (cancel requested, access not lost yet) reads as
            # "at risk" here — anything else in this feed already churned.
            continue
        hist = it.get("history") or {}
        at_risk.append(
            {
                "user_id": it.get("user_id"),
                "username": it.get("username"),
                "product": it.get("product"),
                "risk_score": None,
                "workout_count": _int(hist.get("workout_count")),
                "days_since_workout": hist.get("days_since_workout"),
                "current_streak_days": None,
                "reasons": [hist.get("hint")] if hist.get("hint") else [],
            }
        )

    return {
        **_EMPTY,
        "available": True,
        "degraded": True,
        "degraded_reason": (
            "board_churn_metrics SQL function (migration 216) is not deployed yet; "
            "showing a reduced view built from the existing admin_churn.list_churn_board() "
            "fallback instead (no logo/revenue churn rate, survival curve, or streak signal)."
        ),
        "days": days,
        "churned_users_window": _int(summary.get("pro_churned")) + _int(summary.get("coaching_churned")),
        "reasons": reasons,
        "reasons_submissions_total": _int(summary.get("with_reason")),
        "comments": comments,
        "comments_total": len(comments),
        "at_risk": at_risk[:100],
        "at_risk_total": len(at_risk),
        "source": "admin_churn_fallback",
    }


def get_churn_board(*, days: int = 30) -> Dict[str, Any]:
    """Churn & retention loss board section. Never raises."""
    window = normalize_board_days(days)

    try:
        result = board_rpc.call("board_churn_metrics", {"p_days": window})
        row: Any = result.data
        if isinstance(row, list):
            row = row[0] if row else None
        if isinstance(row, dict):
            return _rpc_payload(row, days=window)
        logger.warning("board_churn_metrics RPC returned no usable row")
    except Exception as exc:  # noqa: BLE001 — RPC missing/erroring falls through to fallback
        logger.info("board_churn_metrics RPC unavailable (%s); falling back to admin_churn", exc)
        if board_rpc.is_timeout_error(exc):
            return {
                **_EMPTY,
                "available": False,
                "days": window,
                "unavailable_reason": str(exc),
                "cache_negative": True,
            }

    try:
        return _fallback_payload(days=window)
    except Exception as exc:  # noqa: BLE001 — this function is contractually non-raising
        logger.exception("board_churn fallback crashed")
        return {
            **_EMPTY,
            "available": False,
            "days": window,
            "unavailable_reason": (
                f"board_churn_metrics RPC (migration 216) is unavailable and the "
                f"admin_churn fallback also failed: {type(exc).__name__}: {exc}"
            ),
        }
