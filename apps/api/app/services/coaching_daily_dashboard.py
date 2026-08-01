"""Client daily coaching dashboard aggregator.

Read-only composition of existing coaching sources of truth for Hub Slice 1.
Does not invent new write models or extend legacy check-in / messaging tables.
"""

from __future__ import annotations

import json
import logging
import re
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, List, Mapping, Optional, Tuple

from app.services import (
    coaching_checkins,
    coaching_client,
    coaching_nutrition_service,
    coaching_program_schedule,
    swim_program,
    supabase_db,
)
from app.services.coaching_db import get_coaching_supabase
from app.services.coaching_entitlements import require_entitlement

ON_TRACK_RATIO = 0.9
PROTEIN_BEHIND_RATIO = 0.7
_LOG = logging.getLogger(__name__)
_WEEK_DAY_META_RE = re.compile(r"Week\s+(\d+)(?:\s*·\s*Day\s+(\d+))?", re.I)
_COACHING_BADGE = "Coaching"


def _today(today: Optional[date] = None) -> date:
    return today or datetime.now(timezone.utc).date()


def _parse_session_meta(notes: Any) -> Dict[str, Any]:
    if not notes:
        return {}
    if isinstance(notes, dict):
        return notes
    text = str(notes).strip()
    if not text.startswith("{"):
        return {}
    try:
        parsed = json.loads(text)
    except (TypeError, ValueError, json.JSONDecodeError):
        return {}
    return parsed if isinstance(parsed, dict) else {}


def _workout_day(workout: Dict[str, Any], index: int) -> int:
    raw = workout.get("day")
    try:
        day = int(raw)
        if day > 0:
            return day
    except (TypeError, ValueError):
        pass
    return index + 1


def _workout_weekday(workout: Mapping[str, Any]) -> Optional[int]:
    """Program weekday index: 0=Mon … 6=Sun."""
    value = workout.get("weekday")
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        idx = int(value)
        return idx if 0 <= idx <= 6 else None
    return None


def _is_trainable(workout: Dict[str, Any]) -> bool:
    # Swim sessions keep exercises[] empty on purpose and carry content under
    # `swim`. Treat them as trainable so they don't resolve as rest days.
    if swim_program.is_swim_workout(workout):
        return True
    exercises = workout.get("exercises") or []
    return isinstance(exercises, list) and len(exercises) > 0


def _program_week_anchor(
    program: Optional[Mapping[str, Any]],
    week_number: int,
    *,
    today: date,
) -> date:
    """Mirror ``schedule_program_week`` anchor math for packed Mon–Fri placement."""
    start_raw = (program or {}).get("start_date")
    if start_raw:
        try:
            start = date.fromisoformat(str(start_raw)[:10])
            return start + timedelta(days=7 * max(0, week_number - 1))
        except ValueError:
            pass
    if week_number > 1:
        return today + timedelta(days=7 * (week_number - 1))
    return today


def _choose_packed_trainable_for_date(
    workouts: List[Dict[str, Any]],
    *,
    anchor: date,
    today: date,
) -> Optional[Tuple[int, Dict[str, Any]]]:
    """Match today to Mon–Fri packing used when weekday metadata is missing."""
    trainable: List[Tuple[int, Dict[str, Any]]] = []
    for idx, workout in enumerate(workouts):
        if isinstance(workout, dict) and _is_trainable(workout):
            trainable.append((idx, workout))
    if not trainable:
        return None
    dates = coaching_program_schedule._next_dates(anchor, len(trainable))
    for (idx, workout), scheduled_for in zip(trainable, dates):
        if scheduled_for == today:
            return idx, workout
    return None


def _workout_summary(workout: Dict[str, Any], *, day: int) -> Dict[str, Any]:
    summary: Dict[str, Any] = {
        "name": workout.get("name") or f"Day {day}",
        "day": day,
        "exercise_count": len(workout.get("exercises") or []),
        "focus": workout.get("focus") or workout.get("notes"),
    }
    if swim_program.is_swim_workout(workout):
        swim = swim_program.swim_payload(workout) or {}
        summary["kind"] = "swim"
        summary["exercise_count"] = len(swim.get("blocks") or [])
        summary["focus"] = summary.get("focus") or swim.get("rationale")
        summary["swim"] = {
            "total_distance": swim.get("total_distance"),
            "unit": swim.get("unit") or "yd",
            "estimated_minutes": swim.get("estimated_minutes"),
            "target_rpe": swim.get("target_rpe"),
        }
    return summary


def _normalize_workout_name(value: Any) -> str:
    return str(value or "").strip().lower()


def _workout_names_match(plan_name: Any, session_title: Any) -> bool:
    plan = _normalize_workout_name(plan_name)
    title = _normalize_workout_name(session_title)
    if not plan or not title:
        return False
    if plan == title:
        return True
    # FitFo library titles often prefix the brand ("Fitfo Upper A").
    if title.endswith(plan) or plan.endswith(title):
        return True
    if len(plan) >= 4 and plan in title:
        return True
    return False


def _session_completed_for(
    sessions: List[Dict[str, Any]],
    *,
    week_number: int,
    day: int,
    workout_name: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    name_fallback: Optional[Dict[str, Any]] = None
    for session in sessions:
        if not session.get("completed_at"):
            continue
        meta = _parse_session_meta(session.get("notes"))
        session_week = meta.get("week")
        session_day = meta.get("day")
        if session_day is None:
            session_day = session.get("day")
        try:
            session_week_i = int(session_week) if session_week is not None else week_number
            session_day_i = int(session_day) if session_day is not None else None
        except (TypeError, ValueError):
            continue
        if session_week_i == week_number and session_day_i == day:
            return session
        if (
            name_fallback is None
            and workout_name
            and session_week_i == week_number
            and _workout_names_match(workout_name, meta.get("name"))
        ):
            name_fallback = session
    return name_fallback


def _index_workouts_by_calendar_key(
    workouts: List[Any],
) -> Tuple[Dict[int, Tuple[int, Dict[str, Any]]], bool]:
    """Map calendar weekday → workout.

    Prefer explicit ``weekday`` (0=Mon). When the week has no weekday metadata,
    fall back to legacy ``day`` as Mon=1…Sun=7 (older templates).
    """
    by_weekday: Dict[int, Tuple[int, Dict[str, Any]]] = {}
    has_weekday_meta = False
    for idx, workout in enumerate(workouts):
        if not isinstance(workout, dict):
            continue
        wd = _workout_weekday(workout)
        if wd is not None:
            has_weekday_meta = True
            by_weekday[wd] = (idx, workout)

    if has_weekday_meta:
        return by_weekday, True

    by_day: Dict[int, Tuple[int, Dict[str, Any]]] = {}
    for idx, workout in enumerate(workouts):
        if not isinstance(workout, dict):
            continue
        # Legacy: day number treated as Mon=1…Sun=7
        by_day[_workout_day(workout, idx)] = (idx, workout)
    return by_day, False


def resolve_today_workout(
    program: Optional[Dict[str, Any]],
    current_week: Optional[int],
    sessions: List[Dict[str, Any]],
    *,
    today: Optional[date] = None,
    scheduled_day: Optional[int] = None,
) -> Dict[str, Any]:
    """Pick today's workout card state from the active program week.

    Uses assigned ``weekday`` (0=Mon) when present so Edit schedule drives
    "Do this now". ``scheduled_day`` (program day N from the calendar row)
    wins when the member already booked a coaching session for today.
    """
    if not program:
        return {
            "state": "unavailable",
            "reason": "no_program",
            "workout": None,
            "week_number": None,
            "day": None,
            "session_id": None,
        }

    weeks = program.get("weeks") or []
    if not weeks:
        return {
            "state": "unavailable",
            "reason": "empty_program",
            "workout": None,
            "week_number": None,
            "day": None,
            "session_id": None,
        }

    week_number = max(1, min(len(weeks), int(current_week or 1)))
    week = weeks[week_number - 1] or {}
    workouts = list(week.get("workouts") or [])
    if not workouts:
        return {
            "state": "rest",
            "reason": "no_workouts_this_week",
            "workout": None,
            "week_number": week_number,
            "day": None,
            "session_id": None,
            "phase": week.get("theme") or week.get("label"),
        }

    today_d = _today(today)
    by_key, uses_weekday_meta = _index_workouts_by_calendar_key(workouts)
    calendar_key = today_d.weekday() if uses_weekday_meta else today_d.weekday() + 1

    chosen: Optional[Tuple[int, Dict[str, Any]]] = None

    # Calendar booking for today (meta "Week N · Day D") overrides program weekday.
    if scheduled_day is not None:
        for idx, workout in enumerate(workouts):
            if not isinstance(workout, dict):
                continue
            if _workout_day(workout, idx) == scheduled_day:
                chosen = (idx, workout)
                break

    if chosen is None and calendar_key in by_key:
        chosen = by_key[calendar_key]

    # Swim weeks often omit weekday metadata and keep exercises[]. Without a
    # calendar row, fall back to the same Mon–Fri packing the scheduler uses.
    if (
        chosen is None
        and not uses_weekday_meta
        and swim_program.is_swim_program(program)
    ):
        chosen = _choose_packed_trainable_for_date(
            [w for w in workouts if isinstance(w, dict)],
            anchor=_program_week_anchor(program, week_number, today=today_d),
            today=today_d,
        )

    # No lift booked today — do not "catch up" to the next unfinished session.
    # Cardio / recovery are layered on in enrich_today_focus.
    if chosen is None:
        return {
            "state": "rest",
            "kind": "recovery",
            "reason": "no_lift_today",
            "workout": None,
            "week_number": week_number,
            "day": None,
            "session_id": None,
            "phase": week.get("theme") or week.get("label"),
        }

    idx, workout = chosen
    day = _workout_day(workout, idx)
    phase = week.get("theme") or week.get("label")
    summary = _workout_summary(workout, day=day)
    workout_kind = "swim" if swim_program.is_swim_workout(workout) else "workout"

    if not _is_trainable(workout):
        return {
            "state": "rest",
            "kind": "recovery",
            "reason": "rest_day",
            "workout": summary,
            "week_number": week_number,
            "day": day,
            "session_id": None,
            "phase": phase,
        }

    completed = _session_completed_for(
        sessions,
        week_number=week_number,
        day=day,
        workout_name=summary.get("name"),
    )
    if completed:
        return {
            "state": "completed",
            "kind": workout_kind,
            "reason": None,
            "workout": summary,
            "week_number": week_number,
            "day": day,
            "session_id": completed.get("id"),
            "phase": phase,
        }

    return {
        "state": "ready",
        "kind": workout_kind,
        "reason": None,
        "workout": summary,
        "week_number": week_number,
        "day": day,
        "session_id": None,
        "phase": phase,
    }


def _cardio_session_for_weekday(
    program: Optional[Mapping[str, Any]],
    week_number: Optional[int],
    weekday: int,
) -> Optional[Dict[str, Any]]:
    if not program or week_number is None:
        return None
    weeks = program.get("weeks") or []
    if not weeks:
        return None
    idx = max(1, min(len(weeks), int(week_number))) - 1
    week = weeks[idx] if isinstance(weeks[idx], dict) else {}
    for raw in week.get("cardio") or []:
        if not isinstance(raw, dict):
            continue
        try:
            wd = int(raw.get("weekday"))
        except (TypeError, ValueError):
            continue
        if wd != weekday:
            continue
        modality = str(raw.get("modality") or "").strip()
        if not modality:
            continue
        try:
            duration = int(raw.get("duration_min") or 0)
        except (TypeError, ValueError):
            duration = 0
        return {
            "id": str(raw.get("id") or "").strip() or None,
            "weekday": wd,
            "modality": modality,
            "duration_min": duration if duration > 0 else 20,
            "notes": str(raw.get("notes") or "").strip() or None,
        }
    return None


def _cardio_logged_today(
    client_id: str,
    *,
    cardio: Mapping[str, Any],
    week_number: Optional[int],
    today: date,
) -> bool:
    day_iso = today.isoformat()
    source_id = str(cardio.get("id") or "").strip()
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_cardio_logs")
            .select("id, date, source_cardio_id, program_week, modality")
            .eq("client_id", client_id)
            .eq("date", day_iso)
            .limit(20)
            .execute()
            .data
            or []
        )
    except Exception:
        _LOG.debug("daily dashboard: cardio logs lookup failed", exc_info=True)
        return False

    modality = str(cardio.get("modality") or "").strip().lower()
    for row in rows:
        row_source = str(row.get("source_cardio_id") or "").strip()
        if source_id and row_source == source_id:
            row_week = row.get("program_week")
            if row_week is None or week_number is None or int(row_week) == int(week_number):
                return True
        # Same-day modality match when the log predates source_cardio_id.
        if modality and str(row.get("modality") or "").strip().lower() == modality:
            return True
    return False


def enrich_today_focus(
    today_workout: Dict[str, Any],
    *,
    program: Optional[Mapping[str, Any]],
    current_week: Optional[int],
    client_id: str,
    today: Optional[date] = None,
) -> Dict[str, Any]:
    """Layer cardio / recovery onto a calendar-aligned lift result."""
    today_d = _today(today)
    out = dict(today_workout or {})
    state = str(out.get("state") or "")
    phase = out.get("phase")
    week_number = out.get("week_number") or current_week

    if state in {"ready", "continue"} and out.get("kind") not in {"cardio", "swim"}:
        out["kind"] = "workout"
        return out
    if state in {"ready", "continue"} and out.get("kind") == "swim":
        return out

    # Locked future lift still allows today's cardio to surface as the action.
    if state == "locked" and out.get("kind") not in {"cardio", "swim"}:
        out["kind"] = "workout"

    cardio = _cardio_session_for_weekday(program, week_number, today_d.weekday())
    cardio_done = (
        _cardio_logged_today(
            client_id, cardio=cardio, week_number=week_number, today=today_d
        )
        if cardio and client_id
        else False
    )

    lift_done = state == "completed"
    lift_idle = state in {"rest", "unavailable", "locked"} or not state
    # Completed/ready swim owns the day; don't replace it with cardio.
    if out.get("kind") == "swim" and state in {"ready", "continue", "completed", "locked"}:
        return out

    if cardio and not cardio_done and (lift_idle or lift_done):
        modality = str(cardio["modality"])
        mins = int(cardio["duration_min"])
        return {
            "state": "ready",
            "kind": "cardio",
            "reason": None,
            "workout": {
                "name": modality,
                "day": None,
                "exercise_count": None,
                "focus": f"{mins} min",
            },
            "cardio": cardio,
            "week_number": week_number,
            "day": None,
            "session_id": None,
            "phase": phase,
        }

    if lift_done:
        if out.get("kind") != "swim":
            out["kind"] = "workout"
        if cardio:
            out["cardio"] = {**cardio, "completed": True}
        return out

    # No lift + cardio done (or no cardio) → recover / log macros.
    out["state"] = "rest"
    out["kind"] = "recovery"
    out["reason"] = "cardio_done" if (cardio and cardio_done) else (
        out.get("reason") or "recovery_day"
    )
    if cardio:
        out["cardio"] = {**cardio, "completed": bool(cardio_done)}
    if not out.get("workout"):
        out["workout"] = None
    return out


def _scheduled_program_day_for_date(
    profile_id: str,
    on_date: date,
    *,
    week_number: Optional[int] = None,
) -> Optional[int]:
    """Program day N from today's Coaching calendar booking, if any."""
    schedule = _coaching_schedule_by_date(
        profile_id,
        week_number=week_number,
        start=on_date,
        end=on_date,
    )
    return schedule.get(on_date)


def _coaching_schedule_by_date(
    profile_id: str,
    *,
    week_number: Optional[int],
    start: date,
    end: date,
) -> Dict[date, int]:
    """Map calendar dates → program day for Coaching badge rows in a range."""
    try:
        rows = supabase_db.list_scheduled_workouts(
            profile_id,
            start_date=start.isoformat(),
            end_date=end.isoformat(),
        )
    except Exception:
        _LOG.debug("daily dashboard: could not list scheduled workouts", exc_info=True)
        return {}

    out: Dict[date, int] = {}
    for row in rows or []:
        if str(row.get("badge_label") or "").strip() != _COACHING_BADGE:
            continue
        if str(row.get("status") or "").strip() != "scheduled":
            continue
        day_iso = str(row.get("scheduled_for") or "")[:10]
        try:
            when = date.fromisoformat(day_iso)
        except ValueError:
            continue
        if when < start or when > end:
            continue
        match = _WEEK_DAY_META_RE.search(str(row.get("meta_right") or ""))
        if not match or match.group(2) is None:
            continue
        row_week = int(match.group(1))
        if week_number is not None and row_week != int(week_number):
            continue
        day = int(match.group(2))
        if day >= 1 and when not in out:
            out[when] = day
    return out


def _program_week_workouts(
    program: Optional[Mapping[str, Any]],
    week_number: Optional[int],
) -> Tuple[Optional[Dict[str, Any]], List[Dict[str, Any]], Optional[int]]:
    if not program or week_number is None:
        return None, [], None
    weeks = program.get("weeks") or []
    if not weeks:
        return None, [], None
    safe_week = max(1, min(len(weeks), int(week_number)))
    week = weeks[safe_week - 1] if isinstance(weeks[safe_week - 1], dict) else {}
    workouts = [w for w in (week.get("workouts") or []) if isinstance(w, dict)]
    return week, workouts, safe_week


def _workout_summary_for_day(
    program: Optional[Mapping[str, Any]],
    week_number: Optional[int],
    day: int,
) -> Optional[Dict[str, Any]]:
    week, workouts, safe_week = _program_week_workouts(program, week_number)
    if not week or safe_week is None:
        return None
    for idx, workout in enumerate(workouts):
        if _workout_day(workout, idx) != day:
            continue
        if not _is_trainable(workout):
            return None
        summary = _workout_summary(workout, day=day)
        summary["phase"] = week.get("theme") or week.get("label")
        summary["week_number"] = safe_week
        return summary
    return None


def _locked_until_payload(
    *,
    available_on: date,
    summary: Mapping[str, Any],
    week_number: int,
    day: int,
    phase: Any,
) -> Dict[str, Any]:
    return {
        "state": "locked",
        "kind": "workout",
        "reason": "not_until_date",
        "available_on": available_on.isoformat(),
        "workout": {
            "name": summary.get("name"),
            "day": day,
            "exercise_count": summary.get("exercise_count"),
            "focus": summary.get("focus"),
        },
        "week_number": week_number,
        "day": day,
        "session_id": None,
        "phase": phase or summary.get("phase"),
    }


def _next_weekday_date(from_day: date, weekday: int) -> date:
    """Next calendar date on ``weekday`` (0=Mon) strictly after ``from_day``."""
    delta = (weekday - from_day.weekday()) % 7
    if delta == 0:
        delta = 7
    return from_day + timedelta(days=delta)


def gate_today_workout_to_schedule(
    today_workout: Dict[str, Any],
    *,
    profile_id: str,
    program: Optional[Mapping[str, Any]],
    current_week: Optional[int],
    sessions: List[Dict[str, Any]],
    today: date,
) -> Dict[str, Any]:
    """Ensure "Do this now" only fires for a workout actually booked today.

    When the athlete has Coaching calendar rows for the week, those dates win.
    A lift marked ready by legacy day→weekday mapping is downgraded to
    ``locked`` (or rest) if today isn't on the calendar.
    """
    out = dict(today_workout or {})
    week_number = out.get("week_number") or current_week
    if week_number is None:
        return out

    # Look ahead two weeks so weekend locks still resolve.
    schedule = _coaching_schedule_by_date(
        profile_id,
        week_number=int(week_number),
        start=today - timedelta(days=1),
        end=today + timedelta(days=14),
    )

    if schedule:
        if today in schedule:
            scheduled_day = schedule[today]
            if out.get("day") == scheduled_day and out.get("state") in {
                "ready",
                "completed",
                "rest",
                "continue",
            }:
                return out
            return resolve_today_workout(
                program if isinstance(program, dict) else None,
                current_week,
                sessions,
                today=today,
                scheduled_day=scheduled_day,
            )

        # Calendar says nothing today — never keep a false "ready" lift.
        if out.get("state") == "ready" and out.get("kind") != "cardio":
            out = {
                "state": "rest",
                "kind": "recovery",
                "reason": "no_lift_today",
                "workout": None,
                "week_number": week_number,
                "day": None,
                "session_id": None,
                "phase": out.get("phase"),
            }

        upcoming = sorted((d, day) for d, day in schedule.items() if d > today)
        if not upcoming:
            return out

        next_date, next_day = upcoming[0]
        if _session_completed_for(
            sessions, week_number=int(week_number), day=next_day
        ):
            return out

        summary = _workout_summary_for_day(program, int(week_number), next_day)
        if not summary:
            return out

        if out.get("state") in {"rest", "locked"} or out.get("kind") == "recovery":
            return _locked_until_payload(
                available_on=next_date,
                summary=summary,
                week_number=int(week_number),
                day=next_day,
                phase=out.get("phase"),
            )
        return out

    # No calendar rows — if program weekdays point at a future session, preview it locked.
    if out.get("state") not in {"rest"} and out.get("kind") != "recovery":
        return out

    week, workouts, safe_week = _program_week_workouts(program, week_number)
    if not week or safe_week is None:
        return out

    candidates: List[Tuple[date, int, Dict[str, Any]]] = []
    for idx, workout in enumerate(workouts):
        if not _is_trainable(workout):
            continue
        wd = _workout_weekday(workout)
        if wd is None:
            continue
        day_num = _workout_day(workout, idx)
        if _session_completed_for(sessions, week_number=safe_week, day=day_num):
            continue
        when = _next_weekday_date(today, wd) if wd != today.weekday() else today
        if when <= today:
            continue
        candidates.append((when, day_num, workout))

    if not candidates:
        return out

    candidates.sort(key=lambda row: row[0])
    when, day_num, workout = candidates[0]
    summary = {
        "name": workout.get("name") or f"Day {day_num}",
        "day": day_num,
        "exercise_count": len(workout.get("exercises") or []),
        "focus": workout.get("focus") or workout.get("notes"),
        "phase": week.get("theme") or week.get("label"),
    }
    return _locked_until_payload(
        available_on=when,
        summary=summary,
        week_number=safe_week,
        day=day_num,
        phase=out.get("phase"),
    )


def _target_row(
    key: str,
    *,
    current: Optional[float],
    target: Optional[float],
    unit: str,
) -> Optional[Dict[str, Any]]:
    if target is None:
        return None
    try:
        target_f = float(target)
    except (TypeError, ValueError):
        return None
    if target_f <= 0:
        return None
    try:
        current_f = float(current or 0)
    except (TypeError, ValueError):
        current_f = 0.0
    progress = min(1.0, max(0.0, current_f / target_f))
    return {
        "key": key,
        "current": round(current_f, 1) if current_f != int(current_f) else int(current_f),
        "target": round(target_f, 1) if target_f != int(target_f) else int(target_f),
        "unit": unit,
        "progress": round(progress, 3),
        "on_track": progress >= ON_TRACK_RATIO or current_f >= target_f,
    }


def build_daily_targets(nutrition: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    if not nutrition:
        return {"available": False, "items": [], "reason": "unavailable"}

    targets = nutrition.get("targets") or {}
    today = nutrition.get("today") or {}
    totals = today.get("totals") or {}

    items: List[Dict[str, Any]] = []
    for key, current, target, unit in (
        ("calories", totals.get("calories"), targets.get("calories"), "kcal"),
        ("protein", totals.get("protein_g"), targets.get("protein_g"), "g"),
        ("steps", today.get("steps"), targets.get("steps"), "steps"),
        ("water", today.get("water_oz"), targets.get("water_oz"), "oz"),
    ):
        row = _target_row(key, current=current, target=target, unit=unit)
        if row:
            items.append(row)

    # Optional cardio — only when a real weekly target exists on the snapshot.
    cardio_target = targets.get("cardio_minutes") or targets.get("cardio_minutes_per_day")
    cardio_current = today.get("cardio_minutes")
    cardio = _target_row(
        "cardio",
        current=cardio_current,
        target=cardio_target,
        unit="min",
    )
    if cardio:
        items.append(cardio)

    if not items:
        return {"available": False, "items": [], "reason": "no_targets"}

    return {"available": True, "items": items, "reason": None}


def resolve_next_action(
    *,
    today_workout: Dict[str, Any],
    daily_targets: Dict[str, Any],
    checkin_status: Optional[Dict[str, Any]],
    plan_building: bool,
    has_food_logs: bool,
) -> Dict[str, Any]:
    if plan_building:
        return {
            "key": "review_updated_plan",
            "label": "Review updated plan",
            "subtitle": "Your coach is updating your training",
        }

    state = today_workout.get("state")
    kind = str(today_workout.get("kind") or "workout")
    if state == "ready" and kind == "cardio":
        cardio = today_workout.get("cardio") or {}
        name = (
            (today_workout.get("workout") or {}).get("name")
            or cardio.get("modality")
            or "cardio"
        )
        mins = cardio.get("duration_min")
        return {
            "key": "start_cardio",
            "label": "Start cardio",
            "subtitle": f"{name}" + (f" · {mins} min" if mins else ""),
        }
    if state == "ready" and kind == "swim":
        name = (today_workout.get("workout") or {}).get("name") or "today's swim"
        return {
            "key": "start_swim",
            "label": "Start swim",
            "subtitle": str(name),
        }
    if state == "ready":
        name = (today_workout.get("workout") or {}).get("name") or "today's workout"
        return {
            "key": "start_workout",
            "label": "Start workout",
            "subtitle": str(name),
        }
    if state == "locked":
        name = (today_workout.get("workout") or {}).get("name") or "Next workout"
        available = today_workout.get("available_on")
        subtitle = str(name)
        if available:
            try:
                when = date.fromisoformat(str(available)[:10])
                subtitle = f"{name} · {when.strftime('%a')} {when.day}"
            except ValueError:
                subtitle = f"{name} · {available}"
        return {
            "key": "open_plan",
            "label": "View plan",
            "subtitle": subtitle,
        }
    if state == "continue":
        return {
            "key": "continue_workout",
            "label": "Continue workout",
            "subtitle": (today_workout.get("workout") or {}).get("name"),
        }

    items = {row["key"]: row for row in daily_targets.get("items") or []}
    protein = items.get("protein")
    if protein and float(protein.get("progress") or 0) < PROTEIN_BEHIND_RATIO:
        return {
            "key": "finish_protein",
            "label": "Finish protein target",
            "subtitle": f"{protein.get('current')} / {protein.get('target')} {protein.get('unit')}",
        }

    if daily_targets.get("available") and not has_food_logs:
        recovery = state == "rest" or kind == "recovery"
        return {
            "key": "log_meal",
            "label": "Log macros" if recovery else "Log meal",
            "subtitle": (
                "Recover today — keep protein and calories on track"
                if recovery
                else "No food logged yet today"
            ),
        }

    if checkin_status and not checkin_status.get("submitted_this_period", checkin_status.get("submitted_this_week")):
        if checkin_status.get("can_submit_new", True):
            return {
                "key": "complete_checkin",
                "label": "Complete weekly check-in",
                "subtitle": checkin_status.get("frequency_label") or "Check-in due",
            }

    return {
        "key": "on_track",
        "label": "You're on track",
        "subtitle": "Keep logging and training",
    }


def _week_workout_progress(
    program: Optional[Dict[str, Any]],
    current_week: Optional[int],
    sessions: List[Dict[str, Any]],
) -> Dict[str, Any]:
    if not program:
        return {"available": False, "planned": 0, "completed": 0, "adherence_pct": None}
    weeks = program.get("weeks") or []
    if not weeks:
        return {"available": False, "planned": 0, "completed": 0, "adherence_pct": None}
    week_number = max(1, min(len(weeks), int(current_week or 1)))
    week = weeks[week_number - 1] or {}
    workouts = [w for w in (week.get("workouts") or []) if isinstance(w, dict)]
    trainable = [w for w in workouts if _is_trainable(w)]
    planned = len(trainable) or len(workouts)
    done_days = set()
    for idx, workout in enumerate(trainable or workouts):
        day = _workout_day(workout, idx)
        if _session_completed_for(sessions, week_number=week_number, day=day):
            done_days.add(day)
    completed = min(len(done_days), planned)
    pct = round(100 * completed / planned) if planned else None
    return {
        "available": True,
        "planned": planned,
        "completed": completed,
        "adherence_pct": pct,
        "week_number": week_number,
    }


def _avg(values: List[float]) -> Optional[float]:
    if not values:
        return None
    return round(sum(values) / len(values), 1)


def build_weekly_progress(
    *,
    program: Optional[Dict[str, Any]],
    current_week: Optional[int],
    sessions: List[Dict[str, Any]],
    nutrition_days: List[Dict[str, Any]],
    weight_logs: List[Dict[str, Any]],
    checkin_status: Optional[Dict[str, Any]],
) -> Dict[str, Any]:
    workouts = _week_workout_progress(program, current_week, sessions)

    cal_ratios: List[float] = []
    protein_ratios: List[float] = []
    step_vals: List[float] = []
    for day in nutrition_days:
        targets = day.get("targets") or {}
        totals = day.get("totals") or {}
        cal_t = targets.get("calories")
        pro_t = targets.get("protein_g")
        try:
            if cal_t and float(cal_t) > 0:
                cal_ratios.append(min(1.2, float(totals.get("calories") or 0) / float(cal_t)))
            if pro_t and float(pro_t) > 0:
                protein_ratios.append(min(1.2, float(totals.get("protein_g") or 0) / float(pro_t)))
        except (TypeError, ValueError):
            pass
        try:
            steps = float(day.get("steps") or 0)
            if steps > 0:
                step_vals.append(steps)
        except (TypeError, ValueError):
            pass

    nutrition_adherence = None
    if cal_ratios or protein_ratios:
        combined = cal_ratios + protein_ratios
        nutrition_adherence = round(100 * (sum(combined) / len(combined)))

    weights = []
    for row in weight_logs:
        try:
            weights.append(float(row.get("weight_lbs")))
        except (TypeError, ValueError):
            continue
    latest_weight = weights[0] if weights else None
    weight_trend = None
    if len(weights) >= 2:
        delta = weights[0] - weights[-1]
        weight_trend = {
            "direction": "down" if delta < -0.2 else "up" if delta > 0.2 else "flat",
            "delta_lbs": round(delta, 1),
        }

    checkin = None
    if checkin_status:
        submitted = bool(
            checkin_status.get("submitted_this_period", checkin_status.get("submitted_this_week"))
        )
        checkin = {
            "due": not submitted and bool(checkin_status.get("can_submit_new", True)),
            "submitted": submitted,
            "days_left": checkin_status.get("days_left"),
            "label": checkin_status.get("frequency_label"),
        }

    return {
        "workouts": workouts,
        "nutrition_adherence_pct": nutrition_adherence,
        "avg_steps": _avg(step_vals),
        "latest_weight_lbs": latest_weight,
        "weight_trend": weight_trend,
        "checkin": checkin,
    }


def _primary_goal(client_id: str) -> Optional[str]:
    res = (
        get_coaching_supabase()
        .table("coaching_intake_responses")
        .select("primary_goal, goals, completed_at")
        .eq("client_id", client_id)
        .order("completed_at", desc=True)
        .limit(1)
        .execute()
    )
    rows = res.data or []
    if not rows:
        return None
    row = rows[0]
    goal = str(row.get("primary_goal") or "").strip()
    if goal:
        return goal
    goals = row.get("goals")
    if isinstance(goals, list) and goals:
        return str(goals[0]).strip() or None
    return None


def _latest_coach_update(coach_id: str) -> Optional[Dict[str, Any]]:
    """Latest announcement snippet for the header; empty when none."""
    res = (
        get_coaching_supabase()
        .table("coaching_chat_messages")
        .select("id, content, created_at, chat_kind, sender_is_coach")
        .eq("coach_id", coach_id)
        .eq("chat_kind", "announcement")
        .eq("sender_is_coach", True)
        .order("created_at", desc=True)
        .limit(1)
        .execute()
    )
    rows = res.data or []
    if not rows:
        return None
    row = rows[0]
    content = str(row.get("content") or "").strip()
    if not content:
        return None
    return {
        "id": row.get("id"),
        "kind": "announcement",
        "preview": content[:160],
        "created_at": row.get("created_at"),
    }


def _nutrition_week_days(client_id: str, week_start_d: date) -> List[Dict[str, Any]]:
    """Build up to 7 day summaries from logs/targets without requiring gte support."""
    targets_row = (
        get_coaching_supabase()
        .table("coaching_nutrition_targets")
        .select("calories, protein_g, carbs_g, fat_g, water_oz, steps")
        .eq("client_id", client_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    targets = targets_row[0] if targets_row else {}

    food_rows = (
        get_coaching_supabase()
        .table("coaching_nutrition_logs")
        .select("date, calories, protein_g")
        .eq("client_id", client_id)
        .order("date", desc=True)
        .limit(200)
        .execute()
        .data
        or []
    )
    steps_rows = (
        get_coaching_supabase()
        .table("coaching_steps_logs")
        .select("date, steps")
        .eq("client_id", client_id)
        .order("date", desc=True)
        .limit(30)
        .execute()
        .data
        or []
    )

    week_dates = {(week_start_d + timedelta(days=i)).isoformat() for i in range(7)}
    by_date: Dict[str, Dict[str, Any]] = {
        d: {"date": d, "targets": targets, "totals": {"calories": 0, "protein_g": 0}, "steps": 0}
        for d in week_dates
    }
    for row in food_rows:
        d = str(row.get("date") or "")[:10]
        if d not in by_date:
            continue
        by_date[d]["totals"]["calories"] += int(row.get("calories") or 0)
        by_date[d]["totals"]["protein_g"] += int(row.get("protein_g") or 0)
    for row in steps_rows:
        d = str(row.get("date") or "")[:10]
        if d not in by_date:
            continue
        by_date[d]["steps"] = int(row.get("steps") or 0)

    return [by_date[d] for d in sorted(week_dates)]


def _weight_logs(client_id: str) -> List[Dict[str, Any]]:
    return (
        get_coaching_supabase()
        .table("coaching_weight_logs")
        .select("date, weight_lbs")
        .eq("client_id", client_id)
        .order("date", desc=True)
        .limit(14)
        .execute()
        .data
        or []
    )


def get_daily_dashboard(
    profile_id: str,
    *,
    coach_id: Optional[str] = None,
    today: Optional[date] = None,
) -> Dict[str, Any]:
    """Aggregate Hub daily coaching command-center payload."""
    today_d = _today(today)

    if coach_id:
        ent = require_entitlement(profile_id, coach_id)
        client = coaching_client.get_client_by_profile(profile_id, coach_id=coach_id)
        if not client:
            # Entitlement may exist before roster link finishes.
            client = {"id": ent.get("client_id"), "coach_id": coach_id}
    else:
        client = coaching_client.ensure_client_for_profile(profile_id)
        if not client:
            return {
                "linked": False,
                "available": False,
                "reason": "not_linked",
                "header": None,
                "today_workout": None,
                "daily_targets": {"available": False, "items": [], "reason": "not_linked"},
                "next_action": None,
                "weekly_progress": None,
            }

    client_id = str(client.get("id") or "")
    resolved_coach_id = str(coach_id or client.get("coach_id") or "")
    if not client_id:
        return {
            "linked": False,
            "available": False,
            "reason": "not_linked",
            "header": None,
            "today_workout": None,
            "daily_targets": {"available": False, "items": [], "reason": "not_linked"},
            "next_action": None,
            "weekly_progress": None,
        }

    program = coaching_client._client_visible_program(client_id)
    current_week = coaching_client._current_week(program)
    plan_delivery = None
    try:
        from app.services import coaching_plan_delivery as delivery_svc

        plan_delivery = delivery_svc.get_plan_delivery(client_id)
    except Exception:
        plan_delivery = None

    sessions = (
        get_coaching_supabase()
        .table("coaching_workout_sessions")
        .select("id, day, completed_at, notes, started_at")
        .eq("client_id", client_id)
        .order("completed_at", desc=True)
        .limit(40)
        .execute()
        .data
        or []
    )

    scheduled_day = _scheduled_program_day_for_date(profile_id, today_d, week_number=current_week)
    today_workout = gate_today_workout_to_schedule(
        resolve_today_workout(
            program,
            current_week,
            sessions,
            today=today_d,
            scheduled_day=scheduled_day,
        ),
        profile_id=profile_id,
        program=program,
        current_week=current_week,
        sessions=sessions,
        today=today_d,
    )
    today_workout = enrich_today_focus(
        today_workout,
        program=program,
        current_week=current_week,
        client_id=client_id,
        today=today_d,
    )
    phase = today_workout.get("phase")
    if phase is None and program:
        weeks = program.get("weeks") or []
        if weeks and current_week:
            week = weeks[min(len(weeks), max(1, current_week)) - 1] or {}
            phase = week.get("theme") or week.get("label")

    nutrition = None
    nutrition_error = None
    try:
        nutrition = coaching_nutrition_service.get_client_nutrition(
            client_id, on_date=today_d.isoformat()
        )
    except Exception as exc:
        nutrition_error = str(exc)

    daily_targets = build_daily_targets(nutrition)
    if nutrition_error and not daily_targets.get("available"):
        daily_targets = {"available": False, "items": [], "reason": "error"}

    checkin_status = None
    latest_review = None
    if resolved_coach_id:
        try:
            checkin_status = coaching_checkins.get_status(
                profile_id, resolved_coach_id, today=today_d
            )
            latest_review = checkin_status.get("latest_review")
        except Exception:
            checkin_status = None
            latest_review = None

    plan_building = False
    if plan_delivery:
        status = plan_delivery.get("status")
        plan_building = status in ("queued", "generating", "pending_review") and not (
            program and plan_delivery.get("change_pending")
        )

    has_food_logs = bool(((nutrition or {}).get("today") or {}).get("logs"))
    next_action = resolve_next_action(
        today_workout=today_workout,
        daily_targets=daily_targets,
        checkin_status=checkin_status,
        plan_building=plan_building,
        has_food_logs=has_food_logs,
    )

    # Prefer reviewing coach feedback when a completed review is waiting.
    if latest_review and latest_review.get("reviewed_at"):
        next_action = {
            "key": "view_weekly_review",
            "label": "Your weekly review is ready",
            "subtitle": "See coach feedback and what changed",
        }

    week_start_d = coaching_checkins.week_start(today_d)
    weekly_progress = build_weekly_progress(
        program=program,
        current_week=current_week,
        sessions=sessions,
        nutrition_days=_nutrition_week_days(client_id, week_start_d),
        weight_logs=_weight_logs(client_id),
        checkin_status=checkin_status,
    )

    coach = coaching_client._coach_public(resolved_coach_id) if resolved_coach_id else None
    latest_update = _latest_coach_update(resolved_coach_id) if resolved_coach_id else None

    header = {
        "coach": coach,
        "program_name": (program or {}).get("name"),
        "current_week": current_week,
        "total_weeks": len((program or {}).get("weeks") or []) or None,
        "phase": phase,
        "primary_goal": _primary_goal(client_id),
        "latest_coach_update": latest_update,
        "plan_delivery_status": (plan_delivery or {}).get("status"),
        "latest_review": latest_review,
    }

    return {
        "linked": True,
        "available": True,
        "date": today_d.isoformat(),
        "client_id": client_id,
        "coach_id": resolved_coach_id or None,
        "header": header,
        "today_workout": today_workout,
        "daily_targets": daily_targets,
        "next_action": next_action,
        "weekly_progress": weekly_progress,
    }
