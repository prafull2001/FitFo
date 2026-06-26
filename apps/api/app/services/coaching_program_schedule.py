"""Sync coach-assigned programs onto a linked member's FitFo calendar."""

from __future__ import annotations

import logging
import re
from datetime import date, timedelta
from typing import Any, Dict, List, Mapping, Optional

from app.services import supabase_db
from app.services.coaching_db import get_coaching_supabase

_LOG = logging.getLogger(__name__)

DEFAULT_SCHEDULE_TIME_MINUTES = 7 * 60
_WEEKDAY_SLUGS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")


def _parse_int(value: Any, default: int = 3) -> int:
    if value is None:
        return default
    if isinstance(value, (int, float)):
        return max(1, min(10, int(value)))
    match = re.search(r"\d+", str(value))
    return max(1, min(10, int(match.group()))) if match else default


def _parse_reps(value: Any, default: int = 10) -> int:
    if value is None:
        return default
    if isinstance(value, (int, float)):
        return max(1, int(value))
    match = re.search(r"\d+", str(value))
    return max(1, int(match.group())) if match else default


def _coach_first_name(coach_name: Optional[str]) -> str:
    trimmed = (coach_name or "").strip()
    if not trimmed:
        return "Your coach"
    return trimmed.split()[0]


def coaching_workout_description(
    coach_name: Optional[str],
    *,
    meta_right: str,
) -> str:
    first = _coach_first_name(coach_name)
    return f"Your coach {first} gave you this · {meta_right}"


def coaching_workout_to_plan(
    workout: Mapping[str, Any],
    *,
    program_name: str,
    week_number: int,
) -> Dict[str, Any]:
    """Convert a coaching_programs week workout into a FitFo workout_plan."""
    exercises = []
    for row in workout.get("exercises") or []:
        if not isinstance(row, dict):
            continue
        name = str(row.get("name") or "").strip()
        if not name:
            continue
        exercises.append(
            {
                "name": name,
                "sets": _parse_int(row.get("sets")),
                "reps": _parse_reps(row.get("reps")),
                "duration_sec": None,
                "rest_sec": 90,
                "notes": (str(row.get("notes")).strip() if row.get("notes") else None),
            }
        )
    title = str(workout.get("name") or f"Week {week_number} session").strip()
    return {
        "title": title,
        "workout_type": "hypertrophy",
        "estimated_minutes": max(30, min(90, len(exercises) * 8)),
        "muscle_groups": [],
        "equipment": [],
        "blocks": [{"name": title, "exercises": exercises}],
        "notes": f"{program_name} · Week {week_number}",
    }


def _next_dates(start: date, count: int) -> List[date]:
    dates: List[date] = []
    cursor = start
    while len(dates) < count:
        if cursor.weekday() < 5:  # Mon–Fri default training days
            dates.append(cursor)
        cursor += timedelta(days=1)
        if (cursor - start).days > count * 4:
            break
    while len(dates) < count:
        dates.append(start + timedelta(days=len(dates)))
    return dates[:count]


def schedule_program_week(
    *,
    profile_id: str,
    program: Mapping[str, Any],
    week_number: int = 1,
    start_date: Optional[date] = None,
    coach_name: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """Put one program week's training days on the member's calendar."""
    weeks = program.get("weeks") or []
    if not weeks or week_number < 1:
        return []
    week_index = min(week_number, len(weeks)) - 1
    week = weeks[week_index] if isinstance(weeks[week_index], dict) else {}
    workouts = [
        w for w in (week.get("workouts") or []) if isinstance(w, dict) and (w.get("exercises") or [])
    ]
    if not workouts:
        return []

    anchor = start_date or date.today()
    program_start = program.get("start_date")
    if program_start and week_number == 1:
        try:
            anchor = date.fromisoformat(str(program_start)[:10])
        except ValueError:
            pass
    elif week_number > 1:
        anchor = anchor + timedelta(days=7 * (week_number - 1))

    dates = _next_dates(anchor, len(workouts))
    program_name = str(program.get("name") or "Coaching program")
    program_id = str(program.get("id") or "")
    created: List[Dict[str, Any]] = []

    for workout, scheduled_for in zip(workouts, dates):
        plan = coaching_workout_to_plan(
            workout, program_name=program_name, week_number=week_number
        )
        day_num = workout.get("day")
        meta_right = f"Week {week_number}"
        if day_num is not None:
            meta_right = f"Week {week_number} · Day {day_num}"
        row = supabase_db.create_scheduled_workout(
            profile_id,
            scheduled_for=scheduled_for.isoformat(),
            scheduled_time_minutes=DEFAULT_SCHEDULE_TIME_MINUTES,
            title=str(plan["title"]),
            description=coaching_workout_description(
                coach_name, meta_right=meta_right
            ),
            meta_left=f"{len(plan['blocks'][0]['exercises'])} exercises",
            meta_right=meta_right,
            badge_label="Coaching",
            workout_plan=plan,
        )
        created.append(row)


def _coach_display_name(coach_id: Optional[str]) -> Optional[str]:
    if not coach_id:
        return None
    rows = (
        get_coaching_supabase()
        .table("coaching_coaches")
        .select("name, brand_name")
        .eq("id", coach_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    coach = rows[0] if rows else None
    if not coach:
        return None
    return str(coach.get("brand_name") or coach.get("name") or "").strip() or None


def sync_calendar_for_client_program(client_id: str, program: Mapping[str, Any]) -> int:
    """After assign, schedule week 1 on the linked FitFo profile calendar."""
    rows = (
        get_coaching_supabase()
        .table("coaching_clients")
        .select("profile_id, coach_id")
        .eq("id", client_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    client = rows[0] if rows else None
    profile_id = client.get("profile_id") if client else None
    if not profile_id:
        return 0
    coach_name = _coach_display_name(client.get("coach_id") if client else None)
    try:
        created = schedule_program_week(
            profile_id=str(profile_id),
            program=program,
            week_number=1,
            coach_name=coach_name,
        )
        return len(created)
    except Exception as exc:  # noqa: BLE001 - assignment must succeed even if calendar sync fails
        _LOG.info("coaching calendar sync skipped for client %s: %s", client_id, exc)
        return 0
