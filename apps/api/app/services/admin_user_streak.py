"""Admin tools to inspect and restore workout streaks for a user."""

from __future__ import annotations

import logging
from datetime import date, datetime, time, timedelta, timezone
from typing import Any
from zoneinfo import ZoneInfo

from app.services.supabase_db import (
    ProfileNotFoundError,
    create_completed_workout,
    get_profile_timezone,
    get_supabase,
)

_LOG = logging.getLogger(__name__)

ADMIN_STREAK_TAG = "admin_streak_restore"
ADMIN_STREAK_TITLE = "Streak restore (admin)"
# Keep a full WorkoutPlan shape — mobile title helpers assume `blocks` exists.
ADMIN_STREAK_WORKOUT_PLAN = {
    "title": ADMIN_STREAK_TITLE,
    "workout_type": "admin_streak_restore",
    "muscle_groups": [],
    "equipment": [],
    "blocks": [],
    "notes": None,
}


class AdminStreakError(Exception):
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


def _local_now(tz: ZoneInfo) -> datetime:
    return datetime.now(timezone.utc).astimezone(tz)


def workout_days_from_rows(
    rows: list[dict[str, Any]],
    tz: ZoneInfo,
) -> set[date]:
    days: set[date] = set()
    for row in rows:
        local_day = _local_day_from_completed_at(row.get("completed_at"), tz)
        if local_day is not None:
            days.add(local_day)
    return days


def streak_stats(workout_days: set[date], today: date) -> dict[str, int]:
    if not workout_days:
        return {"current_days": 0, "longest_days": 0}

    sorted_days = sorted(workout_days)
    longest = 1
    run = 1
    for index in range(1, len(sorted_days)):
        if (sorted_days[index] - sorted_days[index - 1]).days == 1:
            run += 1
        else:
            longest = max(longest, run)
            run = 1
    longest = max(longest, run)

    current = 0
    if sorted_days[-1] >= today - timedelta(days=1):
        cursor = sorted_days[-1]
        while cursor in workout_days:
            current += 1
            cursor = cursor - timedelta(days=1)

    return {"current_days": current, "longest_days": longest}


def active_streak_days(workout_days: set[date], today: date) -> list[date]:
    """Consecutive workout days ending today or yesterday."""
    if not workout_days:
        return []
    last_day = max(workout_days)
    if last_day < today - timedelta(days=1):
        return []
    chain: list[date] = []
    cursor = last_day
    while cursor in workout_days:
        chain.append(cursor)
        cursor -= timedelta(days=1)
    return list(reversed(chain))


def _add_day_if_extends_streak_by_one(
    workout_days: set[date],
    *,
    day: date,
    today: date,
    target_days: int,
) -> bool:
    if day in workout_days:
        return False
    before = streak_stats(workout_days, today)["current_days"]
    if before >= target_days:
        return False
    trial = set(workout_days)
    trial.add(day)
    after = streak_stats(trial, today)["current_days"]
    if after == before + 1 and after <= target_days:
        workout_days.add(day)
        return True
    return False


def days_to_backfill_for_target_streak(
    workout_days: set[date],
    *,
    today: date,
    target_days: int,
) -> list[date]:
    """Pick days to backfill so the current streak becomes exactly target_days."""
    if target_days <= 0:
        return []

    current = streak_stats(workout_days, today)["current_days"]
    if current >= target_days:
        return []

    simulated = set(workout_days)
    missing: list[date] = []

    while streak_stats(simulated, today)["current_days"] < target_days:
        active = active_streak_days(simulated, today)
        added = False

        if active:
            forward = active[-1] + timedelta(days=1)
            while forward <= today:
                if _add_day_if_extends_streak_by_one(
                    simulated,
                    day=forward,
                    today=today,
                    target_days=target_days,
                ):
                    missing.append(forward)
                    added = True
                    break
                forward += timedelta(days=1)

        if not added and active:
            backward = active[0] - timedelta(days=1)
            if _add_day_if_extends_streak_by_one(
                simulated,
                day=backward,
                today=today,
                target_days=target_days,
            ):
                missing.append(backward)
                added = True

        if not added:
            raise AdminStreakError(
                "cannot_reach_target",
                f"Cannot set streak to {target_days} days without exceeding it.",
            )

    return sorted(missing)


def missing_days_for_target_streak(
    workout_days: set[date],
    *,
    target_days: int,
    anchor_day: date,
) -> list[date]:
    return days_to_backfill_for_target_streak(
        workout_days,
        today=anchor_day,
        target_days=target_days,
    )


def _completed_at_for_local_day(day: date, tz: ZoneInfo) -> str:
    local_noon = datetime.combine(day, time(hour=12, minute=0), tzinfo=tz)
    return local_noon.astimezone(timezone.utc).isoformat()


def _load_profile_row(user_id: str) -> dict[str, Any]:
    supa = get_supabase()
    result = (
        supa.table("profiles")
        .select("id, username, full_name, timezone")
        .eq("id", user_id)
        .limit(1)
        .execute()
    )
    if not result.data:
        raise ProfileNotFoundError(user_id)
    return result.data[0]


def _load_completed_workout_rows(user_id: str) -> list[dict[str, Any]]:
    supa = get_supabase()
    result = (
        supa.table("completed_workouts")
        .select("id, completed_at, title, notes, tags")
        .eq("user_id", user_id)
        .order("completed_at", desc=False)
        .limit(1000)
        .execute()
    )
    return result.data or []


def get_streak_overview(user_id: str) -> dict[str, Any]:
    profile = _load_profile_row(user_id)
    tz = _resolve_zone(profile.get("timezone") or get_profile_timezone(user_id))
    rows = _load_completed_workout_rows(user_id)
    workout_days = workout_days_from_rows(rows, tz)
    today = _local_now(tz).date()
    streak = streak_stats(workout_days, today)
    suggested_target = max(streak["longest_days"], streak["current_days"], 1)

    return {
        "user_id": user_id,
        "timezone": str(tz.key),
        "today_local": today.isoformat(),
        "streak": streak,
        "workout_day_count": len(workout_days),
        "suggested_target_days": suggested_target,
        "recent_workout_days": sorted(workout_days)[-14:],
    }


def preview_streak_restore(user_id: str, *, target_days: int) -> dict[str, Any]:
    if target_days < 1 or target_days > 365:
        raise AdminStreakError(
            "invalid_target_days",
            "target_days must be between 1 and 365.",
        )

    profile = _load_profile_row(user_id)
    tz = _resolve_zone(profile.get("timezone") or get_profile_timezone(user_id))
    rows = _load_completed_workout_rows(user_id)
    workout_days = workout_days_from_rows(rows, tz)
    today = _local_now(tz).date()
    before = streak_stats(workout_days, today)
    missing_days = days_to_backfill_for_target_streak(
        workout_days,
        today=today,
        target_days=target_days,
    )
    after_days = set(workout_days)
    after_days.update(missing_days)
    after = streak_stats(after_days, today)

    return {
        "user_id": user_id,
        "timezone": str(tz.key),
        "target_days": target_days,
        "before": before,
        "after": after,
        "days_to_backfill": [day.isoformat() for day in missing_days],
        "backfill_count": len(missing_days),
    }


def restore_streak(
    user_id: str,
    *,
    target_days: int,
    note: str | None = None,
) -> dict[str, Any]:
    preview = preview_streak_restore(user_id, target_days=target_days)
    missing_iso = preview.get("days_to_backfill") or []
    if not missing_iso:
        return {
            **preview,
            "restored": False,
            "message": "No backfill needed — streak already meets that target.",
            "created_workout_ids": [],
        }

    profile = _load_profile_row(user_id)
    tz = _resolve_zone(profile.get("timezone") or get_profile_timezone(user_id))
    admin_note = (note or "").strip()
    notes = ADMIN_STREAK_TAG
    if admin_note:
        notes = f"{ADMIN_STREAK_TAG}: {admin_note}"

    created_ids: list[str] = []
    for day_str in missing_iso:
        day = date.fromisoformat(day_str)
        completed_at = _completed_at_for_local_day(day, tz)
        row = create_completed_workout(
            user_id,
            title=ADMIN_STREAK_TITLE,
            description="Backfilled by FitFo admin to restore a workout streak.",
            summary="Admin streak restore",
            exercises=[],
            workout_plan=dict(ADMIN_STREAK_WORKOUT_PLAN),
            notes=notes,
            tags=[ADMIN_STREAK_TAG],
            started_at=completed_at,
            completed_at=completed_at,
        )
        workout_id = str(row.get("id") or "").strip()
        if workout_id:
            created_ids.append(workout_id)

    after_preview = preview_streak_restore(user_id, target_days=target_days)
    _LOG.info(
        "admin streak restore user=%s target_days=%s backfilled=%s",
        user_id,
        target_days,
        len(created_ids),
    )

    return {
        **after_preview,
        "restored": True,
        "message": (
            f"Restored streak to {target_days} days "
            f"by backfilling {len(created_ids)} day"
            f"{'' if len(created_ids) == 1 else 's'}."
        ),
        "created_workout_ids": created_ids,
    }
