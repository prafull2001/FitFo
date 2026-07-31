"""Admin data board — coaching operations, PER COACH.

Aggregation lives in the `board_coaching_metrics` SQL function
(sql/220_board_coaching.sql); this module calls that RPC and degrades
gracefully at every failure point, per app/routers/admin_board.py's contract:
section modules must never raise.

Three response shapes:
  * Full ({"available": True}) — migration 220 is live, the RPC returned a
    usable row.
  * Degraded ({"available": True, "degraded": True, "degraded_reason": ...})
    — migration 220 hasn't landed (or the RPC call failed) but we could still
    piece together a minimal per-coach table straight from coaching_coaches /
    coaching_clients / coaching_transactions, so the section renders
    *something* instead of a blank "not available" card. There is no existing
    multi-coach rollup in app/services/coaching_analytics.py to call as a
    ready-made fallback — that module's build_coach_analytics() is scoped to
    one coach and expects pre-fetched client/enrichment lists from its
    caller, not a standalone entry point — so the degraded path here is a
    deliberately small, independent reconstruction of just "coach name +
    active clients + lifetime GMV", not the full metric set.
  * Unavailable ({"available": False, "unavailable_reason": ...}) — even the
    degraded fallback failed (e.g. coaching_coaches itself is unreachable).
"""

from __future__ import annotations

import logging
from typing import Any, Dict, List, Optional

from app.services import board_rpc
from app.services.coaching_db import get_coaching_supabase
from app.services.coaching_platform_coach import is_platform_coach
from app.services.board_window import normalize_board_days

logger = logging.getLogger(__name__)

_UNAVAILABLE_REASON = (
    "Coaching operations board not available yet — apply migration "
    "220_board_coaching.sql (board_coaching_metrics RPC) to enable it."
)


def _int(value: Any, default: int = 0) -> int:
    if value is None:
        return default
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def _num(value: Any) -> Optional[float]:
    """Cast a Decimal/str/float/None to a plain float, or None. Never raises."""
    if value is None:
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _list(value: Any) -> List[Dict[str, Any]]:
    """A jsonb array column, defensively coerced to a plain list of dicts."""
    if isinstance(value, list):
        return [row for row in value if isinstance(row, dict)]
    return []


def _empty_payload() -> Dict[str, Any]:
    return {
        "available": False,
        "unavailable_reason": _UNAVAILABLE_REASON,
        "company": {},
        "funnel": {},
        "client_health": {},
        "ai_assist": {},
        "tool_usage": [],
        "leaderboard_revenue": [],
        "leaderboard_quality": [],
        "coach_table": [],
        "coach_table_total": 0,
        "at_risk_clients": [],
    }


def _degraded_fallback(window: int, reason: str) -> Dict[str, Any]:
    """Best-effort per-coach table built from plain table reads (no RPC).

    Deliberately minimal: coach name/handle, active client count, and
    lifetime GMV from coaching_transactions. Never raises — any failure here
    just falls through to the fully-unavailable payload.
    """
    try:
        supa = get_coaching_supabase()
        coaches = (
            supa.table("coaching_coaches")
            .select("id, name, brand_name, handle, active")
            .execute()
            .data
            or []
        )
        if not coaches:
            return _empty_payload()

        clients = (
            supa.table("coaching_clients")
            .select("coach_id, status")
            .execute()
            .data
            or []
        )
        active_by_coach: Dict[str, int] = {}
        for c in clients:
            if c.get("status") == "active":
                cid = str(c.get("coach_id") or "")
                active_by_coach[cid] = active_by_coach.get(cid, 0) + 1

        txns = (
            supa.table("coaching_transactions")
            .select("coach_id, gross_cents")
            .execute()
            .data
            or []
        )
        gmv_by_coach: Dict[str, int] = {}
        for t in txns:
            cid = str(t.get("coach_id") or "")
            gmv_by_coach[cid] = gmv_by_coach.get(cid, 0) + _int(t.get("gross_cents"))

        rows = []
        for c in coaches:
            if is_platform_coach({**c, "coach_id": c.get("id")}):
                continue
            cid = str(c.get("id") or "")
            rows.append(
                {
                    "coach_id": cid,
                    "coach_name": c.get("brand_name") or c.get("name") or c.get("handle") or "Unknown",
                    "handle": c.get("handle"),
                    "active": bool(c.get("active")),
                    "active_clients": active_by_coach.get(cid, 0),
                    "new_clients_window": None,
                    "churned_clients_window": None,
                    "retention_rate_pct": None,
                    "mrr_cents": None,
                    "gmv_cents": gmv_by_coach.get(cid, 0),
                    "arpu_cents": None,
                    "median_response_seconds": None,
                    "pct_answered_24h": None,
                    "checkins_submitted_window": None,
                    "checkins_reviewed_window": None,
                    "checkins_reviewed_rate_pct": None,
                    "programs_assigned_window": None,
                    "programs_on_time_pct": None,
                    "adherence_avg_pct": None,
                    "workout_completion_rate_pct": None,
                    "testimonials_submitted_window": None,
                    "testimonials_published_window": None,
                    "payout_owed_cents": None,
                    "payout_paid_cents_window": None,
                    "delivery_health_score": None,
                }
            )
        rows.sort(key=lambda r: r["active_clients"], reverse=True)

        payload = _empty_payload()
        payload.update(
            {
                "available": True,
                "degraded": True,
                "degraded_reason": reason,
                "coach_table": rows[:300],
                "coach_table_total": len(rows),
            }
        )
        return _exclude_platform_coach(payload)
    except Exception:
        logger.warning("board_coaching degraded fallback also failed", exc_info=True)
        return _empty_payload()


def _recompute_company_from_coaches(
    coach_rows: List[Dict[str, Any]], company: Dict[str, Any]
) -> Dict[str, Any]:
    """Rebuild headline coach counts from the per-coach table (excludes platform coach)."""
    active_rows = [r for r in coach_rows if r.get("active")]
    client_counts = [int(r.get("active_clients") or 0) for r in active_rows]
    sorted_counts = sorted(client_counts)
    median_clients: Optional[float] = None
    if sorted_counts:
        mid = len(sorted_counts) // 2
        if len(sorted_counts) % 2 == 1:
            median_clients = float(sorted_counts[mid])
        else:
            median_clients = (sorted_counts[mid - 1] + sorted_counts[mid]) / 2.0

    churned_total = sum(int(r.get("churned_clients_window") or 0) for r in coach_rows)
    active_clients_total = sum(int(r.get("active_clients") or 0) for r in coach_rows)
    churn_denom = active_clients_total + churned_total
    churn_rate = (
        round(100.0 * churned_total / churn_denom, 1) if churn_denom > 0 else None
    )

    return {
        **company,
        "total_coaches": len(coach_rows),
        "active_coaches": len(active_rows),
        "coaches_zero_clients": sum(
            1 for r in active_rows if int(r.get("active_clients") or 0) == 0
        ),
        "active_coaching_clients": active_clients_total,
        "new_clients_total": sum(int(r.get("new_clients_window") or 0) for r in coach_rows),
        "churned_clients_total": churned_total,
        "coaching_mrr_cents": sum(int(r.get("mrr_cents") or 0) for r in coach_rows),
        "median_clients_per_coach": median_clients,
        "client_churn_rate_pct": churn_rate,
    }


def _exclude_platform_coach(payload: Dict[str, Any]) -> Dict[str, Any]:
    """Drop FitFo Pro platform coach from coaching ops metrics."""
    coach_rows = [
        r for r in (payload.get("coach_table") or []) if not is_platform_coach(r)
    ]
    platform_ids = {
        str(r.get("coach_id"))
        for r in (payload.get("coach_table") or [])
        if is_platform_coach(r) and r.get("coach_id")
    }

    at_risk = [
        r
        for r in (payload.get("at_risk_clients") or [])
        if str(r.get("coach_id") or "") not in platform_ids
    ]
    leaderboard_revenue = [
        r
        for r in (payload.get("leaderboard_revenue") or [])
        if not is_platform_coach({"label": r.get("label"), "coach_name": r.get("label")})
    ]
    leaderboard_quality = [
        r
        for r in (payload.get("leaderboard_quality") or [])
        if not is_platform_coach({"label": r.get("label"), "coach_name": r.get("label")})
    ]

    company = payload.get("company") or {}
    if isinstance(company, dict) and coach_rows:
        company = _recompute_company_from_coaches(coach_rows, company)

    coaches_index = [
        {
            "coach_id": r.get("coach_id"),
            "coach_name": r.get("coach_name"),
            "handle": r.get("handle"),
            "active": r.get("active"),
            "active_clients": r.get("active_clients"),
        }
        for r in coach_rows
    ]

    return {
        **payload,
        "company": company,
        "coach_table": coach_rows,
        "coach_table_total": len(coach_rows),
        "at_risk_clients": at_risk,
        "leaderboard_revenue": leaderboard_revenue,
        "leaderboard_quality": leaderboard_quality,
        "coaches_index": coaches_index,
        "excludes_platform_coach": True,
    }


def get_coaching_board(*, days: int = 30) -> Dict[str, Any]:
    """Coaching operations — company rollups + a per-coach operating table.

    Never raises. Calls board_coaching_metrics(p_days) (sql/220); on any
    failure (RPC missing because the migration hasn't shipped, transient DB
    error, malformed response) falls back to a minimal degraded payload built
    from plain table reads, and only returns available=False if that also
    fails.
    """
    window = normalize_board_days(days)

    try:
        result = board_rpc.call("board_coaching_metrics", {"p_days": window})
    except Exception as exc:
        logger.warning("board_coaching_metrics RPC failed: %s", exc)
        if board_rpc.is_timeout_error(exc):
            return {
                "available": False,
                "days": window,
                "unavailable_reason": str(exc),
                "cache_negative": True,
            }
        return _degraded_fallback(window, f"RPC unavailable ({type(exc).__name__}); {_UNAVAILABLE_REASON}")

    row: Any = result.data
    if isinstance(row, list):
        row = row[0] if row else None
    if not isinstance(row, dict):
        logger.warning("board_coaching_metrics RPC returned no usable row")
        return _degraded_fallback(window, _UNAVAILABLE_REASON)

    # Migration 220 guards two objects from 036's PARKED multi-tier block
    # (coaching_tier_configs, coaching_clients.tier_changed_at) behind
    # to_regclass / undefined_column probes, and reports whether each resolved
    # as a key on every coach row. Hoist them to the payload root: they are
    # constant across rows, and the UI has to say "0 churned because we cannot
    # see cancellation timestamps" rather than let a structural blind spot read
    # as good news.
    _coach_raw = _list(row.get("coach_table_json"))
    _flag_src = _coach_raw[0] if _coach_raw and isinstance(_coach_raw[0], dict) else {}
    tier_pricing_available = _flag_src.get("coaching_tier_pricing_available")
    client_churn_timing_available = _flag_src.get("client_churn_timing_available")

    coach_rows = []
    for r in _coach_raw:
        coach_rows.append(
            {
                "coach_id": r.get("coach_id"),
                "coach_name": r.get("coach_name"),
                "handle": r.get("handle"),
                "active": bool(r.get("active")) if r.get("active") is not None else None,
                "active_clients": _int(r.get("active_clients")),
                "new_clients_window": _int(r.get("new_clients_window")),
                "churned_clients_window": _int(r.get("churned_clients_window")),
                "retention_rate_pct": _num(r.get("retention_rate_pct")),
                "mrr_cents": _int(r.get("mrr_cents")),
                # How much of this coach's roster the MRR figure actually
                # covers. Most active entitlements carry no offer_id, so
                # their price is unknown rather than zero — without these
                # two counts the MRR column reads as a confident low number.
                "priced_clients": _int(r.get("priced_clients")),
                "unpriced_clients": _int(r.get("unpriced_clients")),
                "gmv_cents": _int(r.get("gmv_cents")),
                "arpu_cents": _num(r.get("arpu_cents")),
                "median_response_seconds": _num(r.get("median_response_seconds")),
                "pct_answered_24h": _num(r.get("pct_answered_24h")),
                "checkins_submitted_window": _int(r.get("checkins_submitted_window")),
                "checkins_reviewed_window": _int(r.get("checkins_reviewed_window")),
                "checkins_reviewed_rate_pct": _num(r.get("checkins_reviewed_rate_pct")),
                "programs_assigned_window": _int(r.get("programs_assigned_window")),
                "programs_on_time_pct": _num(r.get("programs_on_time_pct")),
                "adherence_avg_pct": _num(r.get("adherence_avg_pct")),
                "workout_completion_rate_pct": _num(r.get("workout_completion_rate_pct")),
                "testimonials_submitted_window": _int(r.get("testimonials_submitted_window")),
                "testimonials_published_window": _int(r.get("testimonials_published_window")),
                "payout_owed_cents": _int(r.get("payout_owed_cents")),
                "payout_paid_cents_window": _int(r.get("payout_paid_cents_window")),
                "delivery_health_score": _num(r.get("delivery_health_score")),
            }
        )

    at_risk_rows = []
    for r in _list(row.get("at_risk_json")):
        at_risk_rows.append(
            {
                "client_id": r.get("client_id"),
                "coach_id": r.get("coach_id"),
                "coach_name": r.get("coach_name"),
                "client_username": r.get("client_username"),
                "days_since_contact": r.get("days_since_contact"),
            }
        )

    leaderboard_revenue = [
        {"label": r.get("label"), "value": _num(r.get("value")) or 0, "sub": r.get("sub")}
        for r in _list(row.get("leaderboard_revenue_json"))
    ]
    leaderboard_quality = [
        {"label": r.get("label"), "value": _num(r.get("value")) or 0, "sub": r.get("sub")}
        for r in _list(row.get("leaderboard_quality_json"))
    ]
    tool_usage = [
        {"label": r.get("label"), "value": _int(r.get("value"))}
        for r in _list(row.get("tool_usage_json"))
    ]

    payload = {
        "available": True,
        "days": _int(row.get("window_days"), window),
        # False => that metric family is structurally blind, not genuinely zero.
        "tier_pricing_available": tier_pricing_available,
        "client_churn_timing_available": client_churn_timing_available,
        "company": {
            "total_coaches": _int(row.get("total_coaches")),
            "active_coaches": _int(row.get("active_coaches")),
            "coaches_zero_clients": _int(row.get("coaches_zero_clients")),
            "prior_coaches_zero_clients": _int(row.get("prior_coaches_zero_clients")),
            "active_coaching_clients": _int(row.get("active_coaching_clients")),
            "prior_active_coaching_clients": _int(row.get("prior_active_coaching_clients")),
            "new_clients_total": _int(row.get("new_clients_total")),
            "prior_new_clients_total": _int(row.get("prior_new_clients_total")),
            "churned_clients_total": _int(row.get("churned_clients_total")),
            "prior_churned_clients_total": _int(row.get("prior_churned_clients_total")),
            "coaching_mrr_cents": _int(row.get("coaching_mrr_cents")),
            "prior_coaching_mrr_cents": _int(row.get("prior_coaching_mrr_cents")),
            "client_churn_rate_pct": _num(row.get("client_churn_rate_pct")),
            "prior_client_churn_rate_pct": _num(row.get("prior_client_churn_rate_pct")),
            "median_clients_per_coach": _num(row.get("median_clients_per_coach")),
            "prior_median_clients_per_coach": _num(row.get("prior_median_clients_per_coach")),
            "median_response_seconds": _num(row.get("median_response_seconds")),
            "prior_median_response_seconds": _num(row.get("prior_median_response_seconds")),
        },
        "funnel": {
            "applications_total": _int(row.get("funnel_applications_total")),
            "approved_total": _int(row.get("funnel_approved_total")),
            "onboarded_total": _int(row.get("funnel_onboarded_total")),
            "first_client_total": _int(row.get("funnel_first_client_total")),
            "first_payout_total": _int(row.get("funnel_first_payout_total")),
        },
        "client_health": {
            "clients_no_intake": _int(row.get("clients_no_intake")),
            "clients_no_program": _int(row.get("clients_no_program")),
            "clients_at_risk_total": _int(row.get("clients_at_risk_total")),
        },
        "ai_assist": {
            "legacy_program_generations_window": _int(row.get("legacy_program_generations_window")),
            "v2_runs_window": _int(row.get("v2_runs_window")),
            "v2_runs_completed_window": _int(row.get("v2_runs_completed_window")),
            "v2_runs_failed_window": _int(row.get("v2_runs_failed_window")),
            "v2_failure_rate_pct": _num(row.get("v2_failure_rate_pct")),
            "automation_runs_window": _int(row.get("automation_runs_window")),
            "automation_runs_failed_window": _int(row.get("automation_runs_failed_window")),
            "automation_failure_rate_pct": _num(row.get("automation_failure_rate_pct")),
            "ai_coach_sessions_window": _int(row.get("ai_coach_sessions_window")),
            "ai_coach_messages_window": _int(row.get("ai_coach_messages_window")),
        },
        "tool_usage": tool_usage,
        "leaderboard_revenue": leaderboard_revenue,
        "leaderboard_quality": leaderboard_quality,
        "coach_table": coach_rows,
        "coach_table_total": _int(row.get("coach_table_total"), len(coach_rows)),
        "at_risk_clients": at_risk_rows,
    }
    return _exclude_platform_coach(payload)
