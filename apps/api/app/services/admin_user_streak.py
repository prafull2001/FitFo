"""Admin tools to inspect and manually adjust workout streaks."""

from __future__ import annotations

import logging
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Set

from app.services.supabase_db import create_completed_workout, fetch_streak_leaderboard, get_supabase
from app.services.user_activity import local_calendar_date

_LOG = logging.getLogger(__name__)

ADMIN_STREAK_NOTE = "admin_streak_adjust"
ADMIN_STREAK_TITLE = "Streak adjustment (admin)"
MAX_TARGET_STREAK_DAYS = 730


class AdminStreakError(Exception):
    def __init__(self, code: str, message: str = "") -> None:
        super().__init__(message or code)
        self.code = code


def _resolve_timezone_name(profile: dict[str, Any]) -> str:
    raw = str(profile.get("timezone") or "").strip()
    return raw or "UTC"


def _streak_entry_for_user(user_id: str) -> dict[str, Any]:
    rows = fetch_streak_leaderboard(user_id, limit=1)
    for row in rows:
        if str(row.get("user_id") or "") == user_id:
            return row
    return {
        "current_streak_days": 0,
        "longest_streak_days": 0,
        "total_workouts": 0,
    }


def _workout_days_in_timezone(user_id: str, timezone_name: str) -> Set[date]:
    supa = get_supabase()
    result = (
        supa.table("completed_workouts")
        .select("completed_at")
        .eq("user_id", user_id)
        .not_.is_("completed_at", "null")
        .order("completed_at", desc=False)
        .limit(2000)
        .execute()
    )
    days: Set[date] = set()
    for row in result.data or []:
        if not isinstance(row, dict):
            continue
        moment_raw = row.get("completed_at")
        if not moment_raw:
            continue
        moment = datetime.fromisoformat(str(moment_raw).replace("Z", "+00:00"))
        if moment.tzinfo is None:
            moment = moment.replace(tzinfo=timezone.utc)
        days.add(local_calendar_date(moment=moment, timezone_name=timezone_name))
    return days


def compute_active_streak_days(workout_days: Set[date], today: date) -> List[date]:
    """Consecutive workout days ending today or yesterday (matches streak_leaderboard)."""
    if not workout_days:
        return []
    last_day = max(workout_days)
    if last_day < today - timedelta(days=1):
        return []
    chain: List[date] = []
    cursor = last_day
    while cursor in workout_days:
        chain.append(cursor)
        cursor -= timedelta(days=1)
    return list(reversed(chain))


def dates_for_target_streak(end_day: date, target_days: int) -> List[date]:
    if target_days <= 0:
        return []
    return [end_day - timedelta(days=offset) for offset in range(target_days - 1, -1, -1)]


def _completed_at_for_local_day(day: date, timezone_name: str) -> str:
    from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

    raw = (timezone_name or "").strip() or "UTC"
    try:
        tz = ZoneInfo(raw)
    except (ZoneInfoNotFoundError, KeyError):
        tz = ZoneInfo("UTC")
    local_noon = datetime(day.year, day.month, day.day, 12, 0, 0, tzinfo=tz)
    return local_noon.astimezone(timezone.utc).isoformat()


def _list_admin_streak_rows(user_id: str) -> List[dict[str, Any]]:
    supa = get_supabase()
    result = (
        supa.table("completed_workouts")
        .select("id, completed_at, notes")
        .eq("user_id", user_id)
        .ilike("notes", f"%{ADMIN_STREAK_NOTE}%")
        .order("completed_at", desc=True)
        .limit(500)
        .execute()
    )
    return [row for row in (result.data or []) if isinstance(row, dict)]


def get_streak_overview(user_id: str) -> Dict[str, Any]:
    supa = get_supabase()
    profile_result = (
        supa.table("profiles")
        .select("id, username, full_name, timezone")
        .eq("id", user_id)
        .limit(1)
        .execute()
    )
    profile_rows = profile_result.data or []
    if not profile_rows:
        raise AdminStreakError("user_not_found")
    profile = profile_rows[0]
    timezone_name = _resolve_timezone_name(profile)
    today = local_calendar_date(timezone_name=timezone_name)
    workout_days = _workout_days_in_timezone(user_id, timezone_name)
    streak_entry = _streak_entry_for_user(user_id)
    admin_rows = _list_admin_streak_rows(user_id)

    return {
        "user_id": user_id,
        "username": profile.get("username"),
        "full_name": profile.get("full_name"),
        "timezone": timezone_name,
        "local_today": today.isoformat(),
        "current_streak_days": int(streak_entry.get("current_streak_days") or 0),
        "longest_streak_days": int(streak_entry.get("longest_streak_days") or 0),
        "total_workouts": int(streak_entry.get("total_workouts") or 0),
        "admin_adjustment_count": len(admin_rows),
        "active_streak_days": [day.isoformat() for day in compute_active_streak_days(workout_days, today)],
    }


def adjust_streak(
    user_id: str,
    *,
    target_current_days: int,
    reason: Optional[str] = None,
) -> Dict[str, Any]:
    if target_current_days < 0 or target_current_days > MAX_TARGET_STREAK_DAYS:
        raise AdminStreakError(
            "invalid_target",
            f"target_current_days must be between 0 and {MAX_TARGET_STREAK_DAYS}",
        )

    overview_before = get_streak_overview(user_id)
    current = int(overview_before["current_streak_days"])
    timezone_name = str(overview_before["timezone"])
    today = date.fromisoformat(str(overview_before["local_today"]))
    workout_days = _workout_days_in_timezone(user_id, timezone_name)

    if target_current_days == current:
        return {
            **overview_before,
            "previous_current_streak_days": current,
            "adjusted_dates": [],
            "removed_workout_ids": [],
            "changed": False,
        }

    note = ADMIN_STREAK_NOTE if not reason else f"{ADMIN_STREAK_NOTE}: {reason.strip()}"
    inserted_dates: List[str] = []
    removed_ids: List[str] = []

    if target_current_days > current:
        active = compute_active_streak_days(workout_days, today)
        end_day = active[-1] if active else today
        required = set(dates_for_target_streak(end_day, target_current_days))
        missing = sorted(required - workout_days)
        for day in missing:
            create_completed_workout(
                user_id,
                title=ADMIN_STREAK_TITLE,
                exercises=[],
                notes=note,
                completed_at=_completed_at_for_local_day(day, timezone_name),
            )
            inserted_dates.append(day.isoformat())
            workout_days.add(day)
    else:
        active = compute_active_streak_days(workout_days, today)
        if target_current_days == 0:
            drop_days = set(active)
        else:
            keep_days = set(active[-target_current_days:])
            drop_days = {day for day in active if day not in keep_days}

        if not drop_days:
            raise AdminStreakError(
                "cannot_reduce",
                "No admin streak adjustments to remove for this target.",
            )

        admin_rows = _list_admin_streak_rows(user_id)
        for row in admin_rows:
            if len(drop_days) <= 0:
                break
            completed_raw = row.get("completed_at")
            if not completed_raw:
                continue
            moment = datetime.fromisoformat(str(completed_raw).replace("Z", "+00:00"))
            if moment.tzinfo is None:
                moment = moment.replace(tzinfo=timezone.utc)
            row_day = local_calendar_date(moment=moment, timezone_name=timezone_name)
            if row_day not in drop_days:
                continue
            workout_id = str(row.get("id") or "")
            if not workout_id:
                continue
            get_supabase().table("completed_workouts").delete().eq("id", workout_id).execute()
            removed_ids.append(workout_id)
            drop_days.discard(row_day)

        if removed_ids == []:
            raise AdminStreakError(
                "cannot_reduce",
                "Cannot lower streak: missing days are real workouts, not admin adjustments.",
            )

    overview_after = get_streak_overview(user_id)
    return {
        **overview_after,
        "previous_current_streak_days": current,
        "adjusted_dates": inserted_dates,
        "removed_workout_ids": removed_ids,
        "changed": True,
    }
