"""Community & virality metrics for the admin data board.

The social graph, feed, challenges, DMs, and moderation load: feed velocity
and health, creator concentration, the friend graph (including the retention
lift of having friends — presented as a correlation, not a cause), DMs,
challenges + the freemium creates/joins ceiling, leaderboard/streak social
loops, workout groups, community programming adoption, moderation backlog,
and aggregate (never per-user) location opt-in.

All the aggregation lives in the `board_community_metrics` SQL function
(sql/221_board_community.sql); this module calls that RPC, casts every value
to a JSON-safe type, and folds in `community_growth_metrics` (212) — reaction
latency, % reacted within an hour, reactions/active user/week, and DAU/MAU —
rather than recomputing any of that here. It never raises:

  * If the RPC itself is missing (migration 221 not applied), this returns
    `available: False` with a reason naming migration 221, mirroring every
    other board section's degraded shape.
  * If the RPC exists but individual sub-blocks depend on migrations that
    haven't landed yet (210: comments/DMs/location/public-challenge columns),
    those sub-blocks come back as `None`/empty with their own
    `*_available` flag (`comments_available`, `dm_available`,
    `location_available`) set by the SQL function itself — the top-level
    `available` stays True because the section as a whole still renders.
  * `community_growth_metrics` (212) is called separately and merged under
    `feed_health`; if that RPC is itself missing, it returns its own
    `available: False` shape (from app.services.community_growth_metrics),
from app.services.board_window import normalize_board_days
    which this module passes through untouched rather than papering over.
"""

from __future__ import annotations

import logging
from typing import Any, Dict, List, Optional

from app.services import community_growth_metrics, freemium_limits
from app.services.supabase_db import get_supabase

logger = logging.getLogger(__name__)


def _num(value: Any) -> Optional[float]:
    """Cast a Supabase numeric/Decimal-ish value to a plain float."""
    if value is None:
        return None
    try:
        out = float(value)
    except (TypeError, ValueError):
        return None
    return out if out == out else None  # filter NaN


def _int(value: Any) -> Optional[int]:
    if value is None:
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _bool(value: Any) -> Optional[bool]:
    if value is None:
        return None
    return bool(value)


def _series(value: Any) -> List[Dict[str, Any]]:
    """Normalize a jsonb `[{label, value}, ...]` column into a clean list."""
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


def _moderation_queue(value: Any) -> List[Dict[str, Any]]:
    """Normalize the moderation-queue jsonb column. Ids/reasons only — no
    message content, no PII beyond the user ids a moderator needs to act."""
    if not isinstance(value, list):
        return []
    out: List[Dict[str, Any]] = []
    for row in value:
        if not isinstance(row, dict):
            continue
        out.append(
            {
                "id": row.get("id"),
                "type": row.get("type"),
                "reason": row.get("reason"),
                "reporter_user_id": row.get("reporter_user_id"),
                "reported_user_id": row.get("reported_user_id"),
                "created_at": row.get("created_at"),
                "age_hours": _num(row.get("age_hours")),
            }
        )
    return out


_DEGRADED: Dict[str, Any] = {
    "available": False,
    "unavailable_reason": (
        "Community board metrics need migration 221 (board_community_metrics) "
        "applied to Supabase."
    ),
    "source": "supabase",
}


def _row_to_payload(row: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "available": True,
        "source": "supabase",
        "days": _int(row.get("days")),
        "window_start": row.get("window_start"),
        "prior_window_start": row.get("prior_window_start"),
        # Feed velocity
        "posts_total": _int(row.get("posts_total")),
        "prior_posts_total": _int(row.get("prior_posts_total")),
        "comments_total": _int(row.get("comments_total")),
        "prior_comments_total": _int(row.get("prior_comments_total")),
        "reactions_total": _int(row.get("reactions_total")),
        "prior_reactions_total": _int(row.get("prior_reactions_total")),
        "comments_available": _bool(row.get("comments_available")),
        "posts_series": _series(row.get("posts_series")),
        "reaction_kind_mix": _series(row.get("reaction_kind_mix")),
        # Feed health (zero-engagement; everything else comes from feed_health below)
        "zero_engagement_share": _num(row.get("zero_engagement_share")),
        "prior_zero_engagement_share": _num(row.get("prior_zero_engagement_share")),
        # Creator concentration
        "total_posters_alltime": _int(row.get("total_posters_alltime")),
        "total_users_alltime": _int(row.get("total_users_alltime")),
        "lurker_ratio": _num(row.get("lurker_ratio")),
        "window_posters": _int(row.get("window_posters")),
        "top1pct_post_share": _num(row.get("top1pct_post_share")),
        "top10pct_post_share": _num(row.get("top10pct_post_share")),
        # Social graph
        "friend_requests_sent": _int(row.get("friend_requests_sent")),
        "prior_friend_requests_sent": _int(row.get("prior_friend_requests_sent")),
        "friend_requests_accepted": _int(row.get("friend_requests_accepted")),
        "prior_friend_requests_accepted": _int(row.get("prior_friend_requests_accepted")),
        "friend_accept_rate": _num(row.get("friend_accept_rate")),
        "prior_friend_accept_rate": _num(row.get("prior_friend_accept_rate")),
        "median_friends_per_user": _num(row.get("median_friends_per_user")),
        "share_users_1plus_friend": _num(row.get("share_users_1plus_friend")),
        "share_users_3plus_friend": _num(row.get("share_users_3plus_friend")),
        "retention_rate_friends_1plus": _num(row.get("retention_rate_friends_1plus")),
        "retention_rate_friends_0": _num(row.get("retention_rate_friends_0")),
        # DMs
        "dm_available": _bool(row.get("dm_available")),
        "dm_threads_started": _int(row.get("dm_threads_started")),
        "prior_dm_threads_started": _int(row.get("prior_dm_threads_started")),
        "dm_messages_total": _int(row.get("dm_messages_total")),
        "prior_dm_messages_total": _int(row.get("prior_dm_messages_total")),
        "dm_reply_rate": _num(row.get("dm_reply_rate")),
        "prior_dm_reply_rate": _num(row.get("prior_dm_reply_rate")),
        "dm_median_reply_latency_seconds": _num(row.get("dm_median_reply_latency_seconds")),
        "dm_dead_thread_share": _num(row.get("dm_dead_thread_share")),
        "prior_dm_dead_thread_share": _num(row.get("prior_dm_dead_thread_share")),
        # Challenges
        "challenges_created": _int(row.get("challenges_created")),
        "prior_challenges_created": _int(row.get("prior_challenges_created")),
        "challenges_joined": _int(row.get("challenges_joined")),
        "prior_challenges_joined": _int(row.get("prior_challenges_joined")),
        "challenges_completed": _int(row.get("challenges_completed")),
        "prior_challenges_completed": _int(row.get("prior_challenges_completed")),
        "challenge_completion_rate": _num(row.get("challenge_completion_rate")),
        "prior_challenge_completion_rate": _num(row.get("prior_challenge_completion_rate")),
        "median_challenge_participants": _num(row.get("median_challenge_participants")),
        "challenge_join_per_create_ratio": _num(row.get("challenge_join_per_create_ratio")),
        "verification_proofs_submitted": _int(row.get("verification_proofs_submitted")),
        "prior_verification_proofs_submitted": _int(
            row.get("prior_verification_proofs_submitted")
        ),
        "peer_vote_participation_rate": _num(row.get("peer_vote_participation_rate")),
        "free_challenge_creates_cap": _int(row.get("free_challenge_creates_cap")),
        "free_challenge_joins_cap": _int(row.get("free_challenge_joins_cap")),
        "users_at_create_cap": _int(row.get("users_at_create_cap")),
        "users_at_join_cap": _int(row.get("users_at_join_cap")),
        # Leaderboards & streaks as social loops
        "friend_overtakes_sent": _int(row.get("friend_overtakes_sent")),
        "prior_friend_overtakes_sent": _int(row.get("prior_friend_overtakes_sent")),
        "overtake_next_day_workout_rate": _num(row.get("overtake_next_day_workout_rate")),
        "leaderboard_eligible_users": _int(row.get("leaderboard_eligible_users")),
        # Groups
        "group_sessions_created": _int(row.get("group_sessions_created")),
        "prior_group_sessions_created": _int(row.get("prior_group_sessions_created")),
        "group_sessions_multi_user_share": _num(row.get("group_sessions_multi_user_share")),
        "median_group_participants": _num(row.get("median_group_participants")),
        "group_messages_total": _int(row.get("group_messages_total")),
        "prior_group_messages_total": _int(row.get("prior_group_messages_total")),
        # Community programming
        "programming_intakes": _int(row.get("programming_intakes")),
        "prior_programming_intakes": _int(row.get("prior_programming_intakes")),
        "active_user_programs": _int(row.get("active_user_programs")),
        "weekly_checkins_total": _int(row.get("weekly_checkins_total")),
        "prior_weekly_checkins_total": _int(row.get("prior_weekly_checkins_total")),
        "change_requests_total": _int(row.get("change_requests_total")),
        "prior_change_requests_total": _int(row.get("prior_change_requests_total")),
        "change_requests_backlog": _int(row.get("change_requests_backlog")),
        # Moderation load
        "open_reports_total": _int(row.get("open_reports_total")),
        "median_resolution_hours": _num(row.get("median_resolution_hours")),
        "oldest_unresolved_hours": _num(row.get("oldest_unresolved_hours")),
        "moderator_applications_pending": _int(row.get("moderator_applications_pending")),
        "moderation_schema_gap": _bool(row.get("moderation_schema_gap")),
        "moderation_queue": _moderation_queue(row.get("moderation_queue")),
        # Location pins (aggregate only)
        "location_available": _bool(row.get("location_available")),
        "location_opt_in_rate": _num(row.get("location_opt_in_rate")),
        "location_regions": _series(row.get("location_regions")),
    }


def _feed_health(window: int) -> Dict[str, Any]:
    """Reuse community_growth_metrics (212) rather than recomputing it."""
    try:
        return community_growth_metrics.get_community_growth_metrics(days=window)
    except Exception as exc:  # belt-and-braces: this call is contractually non-raising too
        logger.warning("board_community: community_growth_metrics call failed: %s", exc)
        return {"available": False, "days": window}


def get_community_board(*, days: int = 30) -> Dict[str, Any]:
    """Community & virality board payload. Never raises.

    Returns the full `board_community_metrics` row plus a nested
    `feed_health` object (from `community_growth_metrics`) on success. If the
    RPC is missing (migration 221 not applied) or Supabase is unreachable,
    returns `available: False` naming migration 221, like every other board
    section's degraded shape.
    """
    window = normalize_board_days(days)

    try:
        supa = get_supabase()
    except Exception as exc:
        logger.warning("board_community: Supabase client unavailable: %s", exc)
        return {**_DEGRADED, "days": window, "feed_health": {"available": False, "days": window}}

    try:
        result = supa.rpc(
            "board_community_metrics",
            {
                "p_days": window,
                "p_free_creates": freemium_limits.FREE_CHALLENGE_CREATES,
                "p_free_joins": freemium_limits.FREE_CHALLENGE_JOINS,
            },
        ).execute()
        row: Any = result.data
        if isinstance(row, list):
            row = row[0] if row else None
        if not isinstance(row, dict):
            raise ValueError("board_community_metrics RPC returned no usable row")

        payload = _row_to_payload(row)
        payload["feed_health"] = _feed_health(window)
        return payload
    except Exception as exc:
        logger.warning("board_community_metrics RPC failed: %s", exc)
        return {**_DEGRADED, "days": window, "feed_health": _feed_health(window)}
