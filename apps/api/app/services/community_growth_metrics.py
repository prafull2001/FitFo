"""Read-only growth metrics for the free community feed.

Re-instruments the feed as a growth surface rather than only a paid-coaching
conversion funnel: post -> first-reaction latency, % of posts reacted to
within an hour, reactions given per active user per week, and DAU/MAU. The
aggregation lives in the `community_growth_metrics` SQL function
(sql/212_community_growth_metrics.sql); this module just calls the RPC and
degrades gracefully — including when the migration has not landed yet, so
the admin dashboard still renders.
"""

from __future__ import annotations

import logging
from typing import Any, Dict

from app.services import supabase_db

logger = logging.getLogger(__name__)

_DEGRADED: Dict[str, Any] = {
    "available": False,
    "posts_total": 0,
    "posts_with_reaction_1h": 0,
    "pct_posts_reacted_1h": None,
    "median_first_reaction_seconds": None,
    "p90_first_reaction_seconds": None,
    "reactions_total": 0,
    "reacting_users": 0,
    "reactions_per_active_user_week": None,
    "dau": 0,
    "mau": 0,
    "dau_mau_ratio": None,
    "source": "supabase",
}


def get_community_growth_metrics(*, days: int = 30) -> Dict[str, Any]:
    """Feed growth metrics: reaction latency, reactions/active user, DAU/MAU.

    Never raises. On any failure (RPC missing because migration 212 hasn't
    been applied, table missing, transient DB error, malformed response) this
    returns a zeroed-out dict with `available: False` instead of propagating,
    so admin_business.py's payload always serializes.
    """
    window = max(1, min(int(days or 30), 365))
    try:
        result = (
            supabase_db.get_supabase()
            .rpc("community_growth_metrics", {"p_days": window})
            .execute()
        )
    except Exception as exc:
        logger.warning("community_growth_metrics RPC failed: %s", exc)
        return {**_DEGRADED, "days": window}

    row: Any = result.data
    if isinstance(row, list):
        row = row[0] if row else None
    if not isinstance(row, dict):
        logger.warning("community_growth_metrics RPC returned no usable row")
        return {**_DEGRADED, "days": window}

    def _int(key: str) -> int:
        value = row.get(key)
        try:
            return int(value) if value is not None else 0
        except (TypeError, ValueError):
            return 0

    return {
        "available": True,
        "posts_total": _int("posts_total"),
        "posts_with_reaction_1h": _int("posts_with_reaction_1h"),
        "pct_posts_reacted_1h": row.get("pct_posts_reacted_1h"),
        "median_first_reaction_seconds": row.get("median_first_reaction_seconds"),
        "p90_first_reaction_seconds": row.get("p90_first_reaction_seconds"),
        "reactions_total": _int("reactions_total"),
        "reacting_users": _int("reacting_users"),
        "reactions_per_active_user_week": row.get("reactions_per_active_user_week"),
        "dau": _int("dau"),
        "mau": _int("mau"),
        "dau_mau_ratio": row.get("dau_mau_ratio"),
        "source": "supabase",
        "days": window,
    }
