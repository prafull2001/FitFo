"""User activity counters for push notification personalization.

Used by services/notification_scheduler.py to render copy like "You've imported
8 workouts and logged 12 sessions." inside the 48h pre-charge reminder.

Each call is a single COUNT against Supabase. Cheap; no caching needed at
current trial volume.
"""

from __future__ import annotations

import logging
from datetime import date, datetime, timedelta, timezone
from typing import Any, Optional

from app.services.supabase_db import get_supabase

_LOG = logging.getLogger(__name__)


def _to_iso(value: Optional[datetime]) -> Optional[str]:
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.isoformat()


def count_saved_workouts_since(user_id: str, since: Optional[datetime]) -> int:
    """How many TikTok/Instagram imports the user saved since ``since``.

    If ``since`` is None, counts all-time.
    """
    if not user_id:
        return 0
    supa = get_supabase()
    query = (
        supa.table("saved_workouts")
        .select("id", count="exact")
        .eq("user_id", user_id)
    )
    if since is not None:
        query = query.gte("created_at", _to_iso(since))
    try:
        result = query.execute()
    except Exception as exc:
        _LOG.warning("count_saved_workouts_since failed user=%s: %s", user_id, exc)
        return 0
    return int(result.count or 0)


def count_completed_workouts_since(user_id: str, since: Optional[datetime]) -> int:
    """How many sessions the user logged as complete since ``since``."""
    if not user_id:
        return 0
    supa = get_supabase()
    query = (
        supa.table("completed_workouts")
        .select("id", count="exact")
        .eq("user_id", user_id)
    )
    if since is not None:
        query = query.gte("completed_at", _to_iso(since))
    try:
        result = query.execute()
    except Exception as exc:
        _LOG.warning("count_completed_workouts_since failed user=%s: %s", user_id, exc)
        return 0
    return int(result.count or 0)


def count_upcoming_scheduled_workouts(user_id: str) -> int:
    """Scheduled workouts on or after today (UTC date)."""
    if not user_id:
        return 0
    supa = get_supabase()
    today = datetime.now(timezone.utc).date().isoformat()
    query = (
        supa.table("scheduled_workouts")
        .select("id", count="exact")
        .eq("user_id", user_id)
        .eq("status", "scheduled")
        .gte("scheduled_for", today)
    )
    try:
        result = query.execute()
    except Exception as exc:
        _LOG.warning("count_upcoming_scheduled_workouts failed user=%s: %s", user_id, exc)
        return 0
    return int(result.count or 0)


def _parse_row_timestamp(value: Any) -> Optional[datetime]:
    raw = str(value or "").strip()
    if not raw:
        return None
    if raw.endswith("Z"):
        raw = f"{raw[:-1]}+00:00"
    try:
        parsed = datetime.fromisoformat(raw)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed


def get_last_activity_at(user_id: str) -> Optional[datetime]:
    """Most recent saved-workout create or session completion."""
    if not user_id:
        return None
    supa = get_supabase()
    latest: Optional[datetime] = None

    for table, column in (
        ("completed_workouts", "completed_at"),
        ("saved_workouts", "created_at"),
    ):
        try:
            result = (
                supa.table(table)
                .select(column)
                .eq("user_id", user_id)
                .order(column, desc=True)
                .limit(1)
                .execute()
            )
        except Exception as exc:
            _LOG.warning("get_last_activity_at %s failed user=%s: %s", table, user_id, exc)
            continue
        rows = result.data or []
        if not rows:
            continue
        parsed = _parse_row_timestamp(rows[0].get(column))
        if parsed is None:
            continue
        if latest is None or parsed > latest:
            latest = parsed
    return latest


def local_calendar_date(
    *,
    moment: Optional[datetime] = None,
    timezone_name: Optional[str] = None,
) -> date:
    """Return the local calendar date for ``moment`` in ``timezone_name``."""
    from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

    when = moment or datetime.now(timezone.utc)
    if when.tzinfo is None:
        when = when.replace(tzinfo=timezone.utc)
    raw = (timezone_name or "").strip() or "UTC"
    try:
        tz = ZoneInfo(raw)
    except (ZoneInfoNotFoundError, KeyError):
        tz = ZoneInfo("UTC")
    return when.astimezone(tz).date()


def has_completed_workout_on_local_date(
    user_id: str,
    *,
    local_date: Optional[date] = None,
    timezone_name: Optional[str] = None,
) -> bool:
    """True when the user logged at least one completed workout on that local day."""
    if not user_id:
        return False
    from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

    day = local_date or local_calendar_date(timezone_name=timezone_name)
    raw = (timezone_name or "").strip() or "UTC"
    try:
        tz = ZoneInfo(raw)
    except (ZoneInfoNotFoundError, KeyError):
        tz = ZoneInfo("UTC")

    start_local = datetime(day.year, day.month, day.day, 0, 0, 0, tzinfo=tz)
    end_local = start_local + timedelta(days=1)
    start_utc = start_local.astimezone(timezone.utc)
    end_utc = end_local.astimezone(timezone.utc)

    try:
        result = (
            get_supabase()
            .table("completed_workouts")
            .select("id", count="exact")
            .eq("user_id", user_id)
            .gte("completed_at", start_utc.isoformat())
            .lt("completed_at", end_utc.isoformat())
            .limit(1)
            .execute()
        )
    except Exception as exc:
        _LOG.warning("has_completed_workout_on_local_date failed user=%s: %s", user_id, exc)
        return False
    return int(result.count or 0) > 0


def build_engagement_context(user_id: str) -> "EngagementContext":
    from app.services.engagement_notifications import EngagementContext

    return EngagementContext(
        saved_count=count_saved_workouts_since(user_id, None),
        completed_count=count_completed_workouts_since(user_id, None),
        scheduled_count=count_upcoming_scheduled_workouts(user_id),
    )
