"""Admin data board — Engagement depth: how much real training happens.

Not "did they come back" (board_retention owns that) — this is workout
volume, session quality, completion, workout sourcing, streaks, cardio,
progress-tracking adoption, exercise-catalogue gaps, and PRs.

All aggregation lives in the `board_engagement_metrics` SQL function
(sql/218_board_engagement.sql), which returns a single jsonb payload rather
than one 40-column row because of the metric count. This module calls that
RPC and reshapes the result into the flat contract the admin web board reads
— and degrades gracefully:

  * RPC missing (migration 218 not applied yet) -> a direct count of
    completed_workouts rows in the window is used as a coarse headline
    number (see `_fallback_headline_count`) so the card isn't empty, and the
    payload is marked `available: True, degraded: True` with a reason the
    UI shows as a warn Badge. Everything else in the payload is null/empty.
  * RPC present but errors, or returns something unusable -> `available:
    False` degraded dict (same shape, all fields null/zero), same as
    app.services.community_growth_metrics.
  * This function itself never raises.
"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List

from app.services import board_rpc, supabase_db
from app.services.board_window import normalize_board_days

logger = logging.getLogger(__name__)


def _num(value: Any) -> float | None:
    """Coerce a possibly-Decimal/str RPC value to a JSON-serialisable float."""
    if value is None:
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _int(value: Any) -> int:
    if value is None:
        return 0
    try:
        return int(value)
    except (TypeError, ValueError):
        try:
            return int(float(value))
        except (TypeError, ValueError):
            return 0


def _rows(value: Any) -> List[Dict[str, Any]]:
    if not isinstance(value, list):
        return []
    out: List[Dict[str, Any]] = []
    for item in value:
        if isinstance(item, dict) and "label" in item and "value" in item:
            out.append({"label": item.get("label"), "value": _num(item.get("value"))})
    return out


_EMPTY_HEADLINE: Dict[str, Any] = {
    "workouts_total": 0,
    "prior_workouts_total": 0,
    "active_loggers": 0,
    "prior_active_loggers": 0,
    "workouts_per_active_user_week": None,
    "prior_workouts_per_active_user_week": None,
    "median_duration_seconds": None,
    "prior_median_duration_seconds": None,
    "p90_duration_seconds": None,
    "median_sets_per_workout": None,
    "p90_sets_per_workout": None,
    "median_exercises_per_workout": None,
    "median_rest_seconds": None,
    "total_sets_logged": 0,
    "prior_total_sets_logged": 0,
    "total_volume_lbs": None,
    "prior_total_volume_lbs": None,
    "live_active_sessions": 0,
}

_DEGRADED: Dict[str, Any] = {
    "available": False,
    "degraded": False,
    "degraded_reason": None,
    "headline": dict(_EMPTY_HEADLINE),
    "daily_volume_series": [],
    "workouts_per_user_distribution": [],
    "sourcing_mix": [],
    "scheduled": {"created": 0, "completed": 0, "completion_pct": None},
    "streaks": {
        "streak_eligible_users": 0,
        "users_with_active_streak": 0,
        "active_streak_share_pct": None,
        "longest_streak_days_max": 0,
        "current_streak_distribution": [],
        "freezes_earned_in_window": 0,
        "freezes_consumed_in_window": 0,
        "freeze_balance_outstanding": 0,
        "rest_days_logged_in_window": 0,
    },
    "cardio": {
        "sessions_total": 0,
        "prior_sessions_total": 0,
        "gps_sessions": 0,
        "quicklog_sessions": 0,
        "total_distance_mi": None,
        "total_duration_min": 0,
    },
    "tracking": {
        "body_weight_users": 0,
        "body_weight_adoption_pct": None,
        "waist_users": 0,
        "waist_adoption_pct": None,
        "checkin_users": 0,
        "checkin_adoption_pct": None,
        "retention_trackers_pct": None,
        "retention_non_trackers_pct": None,
    },
    "catalogue": {
        "top_exercises": [],
        "unmatched_queries_seen_in_window": 0,
        "top_unmatched": [],
        "new_exercise_suggestions": 0,
    },
    "prs": {"prs_in_window": 0, "prior_prs_in_window": 0},
    "source": "supabase",
}


def _fallback_headline_count(window: int) -> int | None:
    """Direct count of completed_workouts in the window, pre-migration.

    Deliberately does not exclude rest_day / streak_freeze / admin-restore
    rows the way the RPC does (that filter lives in SQL; replicating jsonb
    tag matching through the PostgREST client isn't worth it for a stopgap
    number) — so this is a rough upper bound, not the precise figure. Good
    enough to prove the card isn't empty while migration 218 is pending.
    """
    try:
        cutoff = (datetime.now(timezone.utc) - timedelta(days=window)).isoformat()
        result = (
            supabase_db.get_supabase()
            .table("completed_workouts")
            .select("id", count="exact")
            .gte("completed_at", cutoff)
            .execute()
        )
        return int(result.count or 0)
    except Exception as exc:
        logger.warning("board_engagement fallback count failed: %s", exc)
        return None


def get_engagement_board(*, days: int = 30) -> Dict[str, Any]:
    """Engagement-depth metrics for the admin board. Never raises."""
    window = normalize_board_days(days)

    try:
        result = board_rpc.call("board_engagement_metrics", {"p_days": window})
    except Exception as exc:
        logger.warning("board_engagement_metrics RPC failed: %s", exc)
        if board_rpc.is_timeout_error(exc):
            return {
                **_DEGRADED,
                "days": window,
                "unavailable_reason": str(exc),
                "cache_negative": True,
            }
        fallback = _fallback_headline_count(window)
        if fallback is None:
            return {**_DEGRADED, "days": window, "unavailable_reason": str(exc)}
        payload = {**_DEGRADED, "days": window}
        payload["available"] = True
        payload["degraded"] = True
        payload["degraded_reason"] = (
            "Full engagement metrics need migration 218_board_engagement.sql. "
            "Showing a rough workout count in the meantime."
        )
        payload["headline"] = {**_EMPTY_HEADLINE, "workouts_total": fallback}
        return payload

    row: Any = result.data
    if isinstance(row, list):
        row = row[0] if row else None
    if not isinstance(row, dict):
        logger.warning("board_engagement_metrics RPC returned no usable row")
        return {**_DEGRADED, "days": window}

    headline = row.get("headline") or {}
    scheduled = row.get("scheduled") or {}
    streaks = row.get("streaks") or {}
    cardio = row.get("cardio") or {}
    tracking = row.get("tracking") or {}
    catalogue = row.get("catalogue") or {}
    prs = row.get("prs") or {}

    return {
        "available": True,
        "degraded": False,
        "degraded_reason": None,
        "headline": {
            "workouts_total": _int(headline.get("workouts_total")),
            "prior_workouts_total": _int(headline.get("prior_workouts_total")),
            "active_loggers": _int(headline.get("active_loggers")),
            "prior_active_loggers": _int(headline.get("prior_active_loggers")),
            "workouts_per_active_user_week": _num(headline.get("workouts_per_active_user_week")),
            "prior_workouts_per_active_user_week": _num(
                headline.get("prior_workouts_per_active_user_week")
            ),
            "median_duration_seconds": _num(headline.get("median_duration_seconds")),
            "prior_median_duration_seconds": _num(headline.get("prior_median_duration_seconds")),
            "p90_duration_seconds": _num(headline.get("p90_duration_seconds")),
            "median_sets_per_workout": _num(headline.get("median_sets_per_workout")),
            "p90_sets_per_workout": _num(headline.get("p90_sets_per_workout")),
            "median_exercises_per_workout": _num(headline.get("median_exercises_per_workout")),
            "median_rest_seconds": _num(headline.get("median_rest_seconds")),
            "total_sets_logged": _int(headline.get("total_sets_logged")),
            "prior_total_sets_logged": _int(headline.get("prior_total_sets_logged")),
            "total_volume_lbs": _num(headline.get("total_volume_lbs")),
            "prior_total_volume_lbs": _num(headline.get("prior_total_volume_lbs")),
            "live_active_sessions": _int(headline.get("live_active_sessions")),
        },
        "daily_volume_series": _rows(row.get("daily_volume_series")),
        "workouts_per_user_distribution": _rows(row.get("workouts_per_user_distribution")),
        "sourcing_mix": _rows(row.get("sourcing_mix")),
        "scheduled": {
            "created": _int(scheduled.get("created")),
            "completed": _int(scheduled.get("completed")),
            "completion_pct": _num(scheduled.get("completion_pct")),
        },
        "streaks": {
            "streak_eligible_users": _int(streaks.get("streak_eligible_users")),
            "users_with_active_streak": _int(streaks.get("users_with_active_streak")),
            "active_streak_share_pct": _num(streaks.get("active_streak_share_pct")),
            "longest_streak_days_max": _int(streaks.get("longest_streak_days_max")),
            "current_streak_distribution": _rows(streaks.get("current_streak_distribution")),
            "freezes_earned_in_window": _int(streaks.get("freezes_earned_in_window")),
            "freezes_consumed_in_window": _int(streaks.get("freezes_consumed_in_window")),
            "freeze_balance_outstanding": _int(streaks.get("freeze_balance_outstanding")),
            "rest_days_logged_in_window": _int(streaks.get("rest_days_logged_in_window")),
        },
        "cardio": {
            "sessions_total": _int(cardio.get("sessions_total")),
            "prior_sessions_total": _int(cardio.get("prior_sessions_total")),
            "gps_sessions": _int(cardio.get("gps_sessions")),
            "quicklog_sessions": _int(cardio.get("quicklog_sessions")),
            "total_distance_mi": _num(cardio.get("total_distance_mi")),
            "total_duration_min": _int(cardio.get("total_duration_min")),
        },
        "tracking": {
            "body_weight_users": _int(tracking.get("body_weight_users")),
            "body_weight_adoption_pct": _num(tracking.get("body_weight_adoption_pct")),
            "waist_users": _int(tracking.get("waist_users")),
            "waist_adoption_pct": _num(tracking.get("waist_adoption_pct")),
            "checkin_users": _int(tracking.get("checkin_users")),
            "checkin_adoption_pct": _num(tracking.get("checkin_adoption_pct")),
            "retention_trackers_pct": _num(tracking.get("retention_trackers_pct")),
            "retention_non_trackers_pct": _num(tracking.get("retention_non_trackers_pct")),
        },
        "catalogue": {
            "top_exercises": _rows(catalogue.get("top_exercises")),
            "unmatched_queries_seen_in_window": _int(catalogue.get("unmatched_queries_seen_in_window")),
            "top_unmatched": _rows(catalogue.get("top_unmatched")),
            "new_exercise_suggestions": _int(catalogue.get("new_exercise_suggestions")),
        },
        "prs": {
            "prs_in_window": _int(prs.get("prs_in_window")),
            "prior_prs_in_window": _int(prs.get("prior_prs_in_window")),
        },
        "source": "supabase",
        "days": window,
    }
