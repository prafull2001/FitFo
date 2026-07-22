"""App usage metrics for admin dashboards (WAU, total users, version adoption)."""

from __future__ import annotations

import logging
from typing import Any, Dict

from app.services import user_app_activity
from app.services.supabase_db import fetch_total_user_count, get_supabase

logger = logging.getLogger(__name__)


def get_app_usage_metrics() -> Dict[str, Any]:
    """Return weekly active users and totals from the main FitFo app database."""
    supa = get_supabase()
    version_adoption = user_app_activity.get_app_version_adoption(days=30)
    try:
        result = supa.rpc("admin_app_usage_metrics", {}).execute()
    except Exception as exc:
        logger.warning("admin_app_usage_metrics RPC failed: %s", exc)
        total_users: int | None
        try:
            total_users = fetch_total_user_count()
        except Exception:
            total_users = None
        return {
            "weekly_active_users": None,
            "prior_weekly_active_users": None,
            "total_users": total_users,
            "available": False,
            "source": "supabase",
            "version_adoption": version_adoption,
        }

    row = (result.data or [{}])[0] if isinstance(result.data, list) else result.data
    if not isinstance(row, dict):
        row = {}

    wau = row.get("weekly_active_users")
    prior = row.get("prior_weekly_active_users")
    total = row.get("total_users")

    if total is None:
        try:
            total = fetch_total_user_count()
        except Exception:
            total = None

    return {
        "weekly_active_users": int(wau) if wau is not None else None,
        "prior_weekly_active_users": int(prior) if prior is not None else None,
        "total_users": int(total) if total is not None else None,
        "available": wau is not None and total is not None,
        "source": "supabase",
        "version_adoption": version_adoption,
    }
