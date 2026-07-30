"""User-facing rest-day check-in that preserves workout streaks."""

from __future__ import annotations

from datetime import date, datetime, time, timezone
from typing import Any
from zoneinfo import ZoneInfo

from app.services.admin_user_streak import ADMIN_STREAK_TAG
from app.services.supabase_db import (
    create_completed_workout,
    get_profile_timezone,
    list_completed_workouts,
)

# Owned by app/services/streak_freeze.py, defined here (not there) so that
# module can import it without creating a circular import (streak_freeze
# already imports timezone helpers from this module).
STREAK_FREEZE_TAG = "streak_freeze"

REST_DAY_TAG = "rest_day"
REST_DAY_TITLE = "Rest day"
REST_DAY_WORKOUT_PLAN = {
    "title": REST_DAY_TITLE,
    "workout_type": "rest_day",
    "muscle_groups": [],
    "equipment": [],
    "blocks": [],
    "notes": None,
}


class RestDayError(Exception):
    def __init__(self, code: str, message: str = "") -> None:
        super().__init__(message or code)
        self.code = code


def _resolve_zone(tz_name: str | None) -> ZoneInfo:
    cleaned = (tz_name or "").strip() or "UTC"
    try:
        return ZoneInfo(cleaned)
    except Exception:
        return ZoneInfo("UTC")


def _parse_completed_at(value: Any) -> datetime | None:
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
    return parsed.astimezone(timezone.utc)


def _local_day_from_completed_at(value: Any, tz: ZoneInfo) -> date | None:
    moment = _parse_completed_at(value)
    if moment is None:
        return None
    return moment.astimezone(tz).date()


def _completed_at_for_local_day(day: date, tz: ZoneInfo) -> str:
    local_noon = datetime.combine(day, time(hour=12, minute=0), tzinfo=tz)
    return local_noon.astimezone(timezone.utc).isoformat()


def _tags_list(row: dict[str, Any]) -> list[str]:
    raw = row.get("tags") or []
    if isinstance(raw, list):
        return [str(t) for t in raw]
    return []


def is_rest_day_row(row: dict[str, Any]) -> bool:
    tags = _tags_list(row)
    if REST_DAY_TAG in tags:
        return True
    plan = row.get("workout_plan") or {}
    if isinstance(plan, dict) and plan.get("workout_type") == "rest_day":
        return True
    return False


def is_real_workout_row(row: dict[str, Any]) -> bool:
    tags = _tags_list(row)
    if REST_DAY_TAG in tags or ADMIN_STREAK_TAG in tags or STREAK_FREEZE_TAG in tags:
        return False
    plan = row.get("workout_plan") or {}
    if isinstance(plan, dict):
        wtype = plan.get("workout_type")
        if wtype in ("rest_day", "admin_streak_restore", STREAK_FREEZE_TAG):
            return False
    return True


def _rows_for_local_day(
    rows: list[dict[str, Any]], *, day: date, tz: ZoneInfo
) -> list[dict[str, Any]]:
    return [
        row
        for row in rows
        if _local_day_from_completed_at(row.get("completed_at"), tz) == day
    ]


def log_rest_day(user_id: str) -> dict[str, Any]:
    tz = _resolve_zone(get_profile_timezone(user_id))
    today = datetime.now(timezone.utc).astimezone(tz).date()
    rows = list_completed_workouts(user_id)
    today_rows = _rows_for_local_day(rows, day=today, tz=tz)

    for row in today_rows:
        if is_rest_day_row(row):
            return row
    for row in today_rows:
        if is_real_workout_row(row):
            raise RestDayError(
                "real_workout_exists",
                "A workout is already logged for today.",
            )

    completed_at = _completed_at_for_local_day(today, tz)
    return create_completed_workout(
        user_id,
        title=REST_DAY_TITLE,
        description="Rest day — streak check-in.",
        summary="Rest day",
        exercises=[],
        workout_plan=dict(REST_DAY_WORKOUT_PLAN),
        notes=REST_DAY_TAG,
        tags=[REST_DAY_TAG],
        started_at=completed_at,
        completed_at=completed_at,
    )
