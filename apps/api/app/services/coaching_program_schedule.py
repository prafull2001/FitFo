"""Sync coach-assigned programs onto a linked member's FitFo calendar."""

from __future__ import annotations

import copy
import logging
import re
from datetime import date, timedelta
from typing import Any, Dict, List, Mapping, Optional

from app.services import coaching_programs, swim_program, supabase_db
from app.services.coaching_db import get_coaching_supabase

_LOG = logging.getLogger(__name__)

DEFAULT_SCHEDULE_TIME_MINUTES = 7 * 60
_WEEKDAY_SLUGS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
COACHING_BADGE_LABEL = "Coaching"
_WEEK_META_RE = re.compile(r"\s*Week\s+(\d+)")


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


def _is_schedulable_workout(workout: Mapping[str, Any]) -> bool:
    """Lift days need exercises; swim days keep exercises empty on purpose."""
    if swim_program.is_swim_workout(workout):
        return True
    return bool(workout.get("exercises"))


def coaching_workout_to_plan(
    workout: Mapping[str, Any],
    *,
    program_name: str,
    week_number: int,
) -> Dict[str, Any]:
    """Convert a coaching_programs week workout into a FitFo workout_plan."""
    title = str(workout.get("name") or f"Week {week_number} session").strip()
    coach_note = str(workout.get("note")).strip() if workout.get("note") else None

    if swim_program.is_swim_workout(workout):
        swim = swim_program.swim_payload(workout) or {}
        distance = swim.get("total_distance")
        unit = "m" if swim.get("unit") == "m" else "yd"
        minutes = int(swim.get("estimated_minutes") or 45)
        meta_bits: List[str] = []
        if isinstance(distance, (int, float)) and distance > 0:
            meta_bits.append(f"{int(distance):,} {unit}")
        if minutes > 0:
            meta_bits.append(f"{minutes} min")
        return {
            "title": title,
            "workout_type": "swim",
            "estimated_minutes": max(20, min(150, minutes)),
            "muscle_groups": [],
            "equipment": [],
            "blocks": [{"name": title, "exercises": []}],
            "notes": f"{program_name} · Week {week_number}",
            "coach_note": coach_note,
            "swim": swim,
            "meta_left": " · ".join(meta_bits) if meta_bits else "Swim session",
        }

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
    return {
        "title": title,
        "workout_type": "hypertrophy",
        "estimated_minutes": max(30, min(90, len(exercises) * 8)),
        "muscle_groups": [],
        "equipment": [],
        "blocks": [{"name": title, "exercises": exercises}],
        "notes": f"{program_name} · Week {week_number}",
        "coach_note": coach_note,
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


def _workout_weekday(workout: Mapping[str, Any]) -> Optional[int]:
    """Return a workout's intended weekday index (0=Mon..6=Sun) if present."""
    value = workout.get("weekday")
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        idx = int(value)
        return idx if 0 <= idx <= 6 else None
    return None


def _program_week_dates(
    workouts: List[Mapping[str, Any]], anchor: date
) -> List[date]:
    """Place each training workout on its intended weekday so the program's
    rest-day spacing is preserved (e.g. Mon/Wed/Fri leaves Tue/Thu as rest),
    instead of packing every session onto back-to-back days.

    The first training day is anchored to ``anchor`` and later sessions keep
    their relative weekday gaps, so nothing is ever scheduled before the
    program's start date regardless of which weekday it begins on. Falls back to
    the legacy consecutive Mon–Fri packing when weekday metadata is missing.
    """
    weekdays = [_workout_weekday(w) for w in workouts]
    if not weekdays or any(wd is None for wd in weekdays):
        return _next_dates(anchor, len(workouts))
    base = min(wd for wd in weekdays if wd is not None)
    return [anchor + timedelta(days=(wd - base)) for wd in weekdays]  # type: ignore[operator]


def _monday_of_week(day: date) -> date:
    """Python weekday: Mon=0 … Sun=6."""
    return day - timedelta(days=day.weekday())


def _absolute_weekday_dates(weekdays: List[int], anchor: date) -> List[date]:
    """Place each session on Mon–Sun of the calendar week containing ``anchor``."""
    monday = _monday_of_week(anchor)
    return [monday + timedelta(days=wd) for wd in weekdays]


def _training_day_number(workout: Mapping[str, Any], index: int) -> int:
    value = workout.get("day")
    if isinstance(value, bool):
        return index + 1
    if isinstance(value, (int, float)):
        return int(value)
    return index + 1


def resolve_assignment_weekdays(
    workouts: List[Mapping[str, Any]],
    assignments: List[Mapping[str, Any]],
) -> List[int]:
    """Validate athlete day picks and return weekdays aligned to ``workouts`` order.

    Raises ``ValueError`` with a short message on invalid input.
    """
    if not workouts:
        raise ValueError("No training workouts to schedule.")
    if len(assignments) != len(workouts):
        raise ValueError(
            f"Expected {len(workouts)} day assignments, got {len(assignments)}."
        )

    by_day: Dict[int, int] = {}
    seen_weekdays: set[int] = set()
    for raw in assignments:
        if not isinstance(raw, Mapping):
            raise ValueError("Invalid assignment.")
        try:
            day_num = int(raw.get("day"))  # type: ignore[arg-type]
            weekday = int(raw.get("weekday"))  # type: ignore[arg-type]
        except (TypeError, ValueError) as exc:
            raise ValueError("Each assignment needs day and weekday integers.") from exc
        if weekday < 0 or weekday > 6:
            raise ValueError("weekday must be 0 (Mon) through 6 (Sun).")
        if day_num in by_day:
            raise ValueError(f"Duplicate assignment for day {day_num}.")
        if weekday in seen_weekdays:
            raise ValueError("Each workout needs a different day of the week.")
        by_day[day_num] = weekday
        seen_weekdays.add(weekday)

    ordered: List[int] = []
    for index, workout in enumerate(workouts):
        day_num = _training_day_number(workout, index)
        if day_num not in by_day:
            raise ValueError(f"Missing assignment for day {day_num}.")
        ordered.append(by_day[day_num])
    return ordered


def _row_week_number(meta_right: Any) -> Optional[int]:
    if not meta_right:
        return None
    match = _WEEK_META_RE.match(str(meta_right))
    return int(match.group(1)) if match else None


def _cancel_existing_week_rows(
    profile_id: str, week_number: int, *, floor_iso: str
) -> None:
    """Cancel any still-scheduled coaching rows for this program week so a
    re-sync replaces them instead of stacking duplicates on the same dates.

    Scoped to the specific week (matched via the ``Week N`` meta tag) so
    regenerating a later week never wipes earlier weeks already on the calendar.
    """
    try:
        rows = supabase_db.list_scheduled_workouts(profile_id, start_date=floor_iso)
    except Exception:  # noqa: BLE001 - cancellation is best-effort
        _LOG.exception("coaching sync: could not list rows for profile %s", profile_id)
        return
    for row in rows:
        if row.get("badge_label") != COACHING_BADGE_LABEL:
            continue
        if row.get("status") != "scheduled":
            continue
        if _row_week_number(row.get("meta_right")) != week_number:
            continue
        row_id = row.get("id")
        if not row_id:
            continue
        try:
            supabase_db.update_scheduled_workout(
                str(row_id), user_id=profile_id, fields={"status": "cancelled"}
            )
        except Exception:  # noqa: BLE001 - one stale row shouldn't block the sync
            _LOG.exception("coaching sync: could not cancel row %s", row_id)


def schedule_program_week(
    *,
    profile_id: str,
    program: Mapping[str, Any],
    week_number: int = 1,
    start_date: Optional[date] = None,
    coach_name: Optional[str] = None,
    assignments: Optional[List[Mapping[str, Any]]] = None,
) -> List[Dict[str, Any]]:
    """Put one program week's training days on the member's calendar.

    When ``assignments`` is provided (``[{day, weekday}, …]``), place each
    training workout on that absolute weekday in the anchor week. Otherwise use
    program weekday metadata / Mon–Fri packing.
    """
    weeks = program.get("weeks") or []
    if not weeks or week_number < 1:
        return []
    week_index = min(week_number, len(weeks)) - 1
    week = weeks[week_index] if isinstance(weeks[week_index], dict) else {}
    workouts = [
        w
        for w in (week.get("workouts") or [])
        if isinstance(w, dict) and _is_schedulable_workout(w)
    ]
    if not workouts:
        return []

    anchor = start_date or date.today()
    program_start = program.get("start_date")
    if program_start:
        try:
            anchor = date.fromisoformat(str(program_start)[:10]) + timedelta(
                days=7 * (week_number - 1)
            )
        except ValueError:
            if week_number > 1:
                anchor = anchor + timedelta(days=7 * (week_number - 1))
    elif week_number > 1:
        anchor = anchor + timedelta(days=7 * (week_number - 1))

    if assignments is not None:
        weekdays = resolve_assignment_weekdays(workouts, list(assignments))
        dates = _absolute_weekday_dates(weekdays, anchor)
        _persist_workout_weekdays(program, week_number, workouts, weekdays)
        # Keep local workout copies in sync for plan titles / meta below.
        for workout, weekday in zip(workouts, weekdays):
            workout["weekday"] = weekday
    else:
        dates = _program_week_dates(workouts, anchor)
    program_name = str(program.get("name") or "Coaching program")
    created: List[Dict[str, Any]] = []

    # Idempotency: clear this week's existing scheduled rows before writing new
    # ones so repeated syncs (assign, program edit, manual schedule, weekly
    # generation) never stack duplicate workouts onto the same calendar dates.
    floor_iso = min(dates).isoformat() if dates else anchor.isoformat()
    # Also scan from the Monday of the anchor week so edit/reschedule can
    # cancel rows that moved earlier in the same calendar week.
    week_floor = _monday_of_week(anchor).isoformat()
    if week_floor < floor_iso:
        floor_iso = week_floor
    _cancel_existing_week_rows(profile_id, week_number, floor_iso=floor_iso)

    for index, (workout, scheduled_for) in enumerate(zip(workouts, dates)):
        plan = coaching_workout_to_plan(
            workout, program_name=program_name, week_number=week_number
        )
        day_num = _training_day_number(workout, index)
        meta_right = f"Week {week_number} · Day {day_num}"
        meta_left = str(
            plan.get("meta_left")
            or f"{len(plan['blocks'][0]['exercises'])} exercises"
        )
        row = supabase_db.create_scheduled_workout(
            profile_id,
            scheduled_for=scheduled_for.isoformat(),
            scheduled_time_minutes=DEFAULT_SCHEDULE_TIME_MINUTES,
            title=str(plan["title"]),
            description=coaching_workout_description(
                coach_name, meta_right=meta_right
            ),
            meta_left=meta_left,
            meta_right=meta_right,
            badge_label=COACHING_BADGE_LABEL,
            workout_plan=plan,
        )
        created.append(row)

    return created


def _persist_workout_weekdays(
    program: Mapping[str, Any],
    week_number: int,
    workouts: List[Mapping[str, Any]],
    weekdays: List[int],
) -> None:
    """Write athlete weekday picks onto the program JSON so Hub 'Do this now' matches."""
    program_id = str(program.get("id") or "").strip()
    if not program_id or len(workouts) != len(weekdays):
        return
    weeks = copy.deepcopy(list(program.get("weeks") or []))
    if not weeks or week_number < 1:
        return
    week_index = min(week_number, len(weeks)) - 1
    week = weeks[week_index] if isinstance(weeks[week_index], dict) else {}
    week_workouts = [
        dict(w) if isinstance(w, dict) else w for w in (week.get("workouts") or [])
    ]
    by_day = {
        _training_day_number(w, i): wd
        for i, (w, wd) in enumerate(zip(workouts, weekdays))
        if isinstance(w, dict)
    }
    for index, workout in enumerate(week_workouts):
        if not isinstance(workout, dict):
            continue
        day_num = _training_day_number(workout, index)
        if day_num in by_day:
            workout["weekday"] = by_day[day_num]
    week_copy = dict(week)
    week_copy["workouts"] = week_workouts
    weeks[week_index] = week_copy
    try:
        coaching_programs.update_program(program_id, {"weeks": weeks})
    except Exception:  # noqa: BLE001 - calendar rows still win via scheduled_day fallback
        _LOG.exception(
            "coaching schedule: failed to persist weekdays for program %s week %s",
            program_id,
            week_number,
        )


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
