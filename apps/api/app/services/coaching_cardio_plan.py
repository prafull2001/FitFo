"""Client APIs for program-prescribed cardio (schedule weekdays + log timer)."""

from __future__ import annotations

import copy
import logging
from datetime import date, timedelta
from typing import Any, Dict, List, Mapping, Optional

from app.services import cardio_logs, coaching_programs
from app.services.coaching_db import get_coaching_supabase
from app.services.coaching_program_schedule import _monday_of_week

_LOG = logging.getLogger(__name__)

_MIN_DURATION = 5
_MAX_DURATION = 180


def _active_program_for_profile(profile_id: str) -> tuple[Dict[str, Any], Dict[str, Any]]:
    from app.services.coaching_client import get_client_by_profile

    client = get_client_by_profile(profile_id)
    if not client:
        raise PermissionError("not_linked")
    program = coaching_programs._active_program(client["id"])
    if not program:
        raise LookupError("no_program")
    return client, program


def _week_dict(program: Mapping[str, Any], week_number: int) -> tuple[int, Dict[str, Any]]:
    weeks = list(program.get("weeks") or [])
    if not weeks or week_number < 1:
        raise ValueError("invalid_week")
    week_index = min(week_number, len(weeks)) - 1
    week = weeks[week_index]
    if not isinstance(week, dict):
        raise ValueError("invalid_week")
    return week_index, week


def schedule_cardio_week(
    *,
    profile_id: str,
    week_number: int,
    assignments: List[Mapping[str, Any]],
) -> Dict[str, Any]:
    """Remap weekdays on ``weeks[week].cardio[]`` for the member's active program."""
    client, program = _active_program_for_profile(profile_id)
    week_index, week = _week_dict(program, week_number)
    cardio = [dict(row) for row in (week.get("cardio") or []) if isinstance(row, dict)]
    if not cardio:
        raise ValueError("no_cardio")

    by_id = {str(row.get("id") or "").strip(): row for row in cardio if row.get("id")}
    if len(assignments) != len(cardio):
        raise ValueError("assignments_length_mismatch")

    used: set[int] = set()
    for raw in assignments:
        cid = str(raw.get("id") or "").strip()
        if cid not in by_id:
            raise ValueError(f"unknown_cardio_id:{cid}")
        try:
            weekday = int(raw.get("weekday"))
        except (TypeError, ValueError) as exc:
            raise ValueError("invalid_weekday") from exc
        if weekday < 0 or weekday > 6:
            raise ValueError("invalid_weekday")
        if weekday in used:
            raise ValueError("duplicate_weekday")
        used.add(weekday)
        by_id[cid]["weekday"] = weekday

    ordered: List[Dict[str, Any]] = []
    for row in cardio:
        cid = str(row.get("id") or "").strip()
        ordered.append(by_id.get(cid) or row)

    weeks = copy.deepcopy(list(program.get("weeks") or []))
    week_copy = dict(weeks[week_index])
    week_copy["cardio"] = ordered
    weeks[week_index] = week_copy

    updated = coaching_programs.update_program(str(program["id"]), {"weeks": weeks})
    if not updated:
        raise RuntimeError("program_update_failed")
    return {
        "week": week_number,
        "cardio": ordered,
        "client_id": client["id"],
    }


def _session_date_for_week(
    *,
    program: Mapping[str, Any],
    week_number: int,
    weekday: int,
    today: Optional[date] = None,
) -> date:
    today = today or date.today()
    anchor = today
    program_start = program.get("start_date")
    if program_start and week_number == 1:
        try:
            anchor = date.fromisoformat(str(program_start)[:10])
        except ValueError:
            pass
    elif week_number > 1:
        anchor = today + timedelta(days=7 * (week_number - 1))
    monday = _monday_of_week(anchor)
    return monday + timedelta(days=int(weekday))


def log_prescribed_cardio(
    *,
    profile_id: str,
    modality: str,
    duration_min: int,
    notes: Optional[str] = None,
    source_cardio_id: Optional[str] = None,
    program_week: Optional[int] = None,
    log_date: Optional[str] = None,
    distance: Optional[float] = None,
    distance_unit: Optional[str] = None,
    intensity: Optional[str] = None,
    calories: Optional[int] = None,
    avg_hr: Optional[int] = None,
    metrics: Optional[Dict[str, Any]] = None,
    route: Optional[List[List[float]]] = None,
) -> Dict[str, Any]:
    """Insert a coaching_cardio_logs row from the Plan timer."""
    client, program = _active_program_for_profile(profile_id)
    client_id = str(client["id"])

    modality_clean = str(modality or "").strip()[:80]
    if not modality_clean:
        raise ValueError("modality_required")
    try:
        mins = int(duration_min)
    except (TypeError, ValueError) as exc:
        raise ValueError("invalid_duration") from exc
    if mins < 1:
        raise ValueError("invalid_duration")
    mins = min(mins, _MAX_DURATION * 2)  # allow overrun past goal

    the_date = (log_date or date.today().isoformat())[:10]
    try:
        date.fromisoformat(the_date)
    except ValueError as exc:
        raise ValueError("invalid_date") from exc

    row: Dict[str, Any] = {
        "client_id": client_id,
        "date": the_date,
        "modality": modality_clean,
        "duration_min": mins,
        "notes": (str(notes).strip()[:2000] if notes else None),
    }
    if distance is not None and 0 < float(distance) <= 500:
        row["distance"] = round(float(distance), 2)
        unit = (distance_unit or "").strip().lower()
        if unit in ("mi", "km"):
            row["distance_unit"] = unit
    if intensity and str(intensity).strip().lower() in ("easy", "moderate", "hard"):
        row["intensity"] = str(intensity).strip().lower()
    if calories is not None:
        row["calories"] = max(0, min(5000, int(calories)))
    if avg_hr is not None and 40 <= int(avg_hr) <= 240:
        row["avg_hr"] = int(avg_hr)
    clean_metrics = cardio_logs.sanitize_metrics(metrics)
    if clean_metrics is not None:
        row["metrics"] = clean_metrics
    clean_route = cardio_logs.sanitize_route(route)
    if clean_route is not None:
        row["route"] = clean_route
    if source_cardio_id:
        row["source_cardio_id"] = str(source_cardio_id).strip()[:80]
    if program_week is not None:
        try:
            row["program_week"] = int(program_week)
        except (TypeError, ValueError):
            pass

    # Resolve date from prescription weekday when source id present and date omitted.
    if source_cardio_id and program_week and not log_date:
        try:
            _, week = _week_dict(program, int(program_week))
            for session in week.get("cardio") or []:
                if not isinstance(session, dict):
                    continue
                if str(session.get("id") or "") != str(source_cardio_id):
                    continue
                wd = session.get("weekday")
                if wd is None:
                    break
                row["date"] = _session_date_for_week(
                    program=program, week_number=int(program_week), weekday=int(wd)
                ).isoformat()
                break
        except Exception:  # noqa: BLE001
            _LOG.debug("cardio log: could not resolve session date", exc_info=True)

    # Newer columns may not be migrated yet — retry with progressively
    # slimmer rows (metrics/route from 201, then source fields from 185).
    attempts: List[Dict[str, Any]] = [row]
    if "metrics" in row or "route" in row:
        attempts.append({k: v for k, v in row.items() if k not in ("metrics", "route")})
    attempts.append(
        {
            k: v
            for k, v in row.items()
            if k not in ("metrics", "route", "source_cardio_id", "program_week")
        }
    )
    created: List[Dict[str, Any]] = []
    for index, candidate in enumerate(attempts):
        try:
            created = (
                get_coaching_supabase()
                .table("coaching_cardio_logs")
                .insert(candidate)
                .execute()
                .data
                or []
            )
            break
        except Exception:
            if index == len(attempts) - 1:
                raise
    if not created:
        raise RuntimeError("cardio_log_create_failed")
    return created[0]


def list_recent_cardio_logs(client_id: str, *, limit: int = 60) -> List[Dict[str, Any]]:
    res = (
        get_coaching_supabase()
        .table("coaching_cardio_logs")
        .select(
            "id, date, modality, duration_min, notes, source_cardio_id, program_week, created_at"
        )
        .eq("client_id", client_id)
        .order("date", desc=True)
        .limit(max(1, min(limit, 200)))
        .execute()
    )
    return list(res.data or [])


def normalize_cardio_sessions(raw: Any) -> List[Dict[str, Any]]:
    """Sanitize coach-authored cardio rows before persist (best-effort)."""
    if not isinstance(raw, list):
        return []
    out: List[Dict[str, Any]] = []
    used_days: set[int] = set()
    for index, item in enumerate(raw):
        if not isinstance(item, dict):
            continue
        modality = str(item.get("modality") or "").strip()[:80]
        if not modality:
            continue
        try:
            duration = int(item.get("duration_min"))
        except (TypeError, ValueError):
            continue
        if duration < _MIN_DURATION or duration > _MAX_DURATION:
            continue
        try:
            weekday = int(item.get("weekday"))
        except (TypeError, ValueError):
            continue
        if weekday < 0 or weekday > 6 or weekday in used_days:
            continue
        used_days.add(weekday)
        sid = str(item.get("id") or "").strip() or f"cardio-{weekday}-{index}"
        notes = str(item.get("notes") or "").strip()[:2000]
        row: Dict[str, Any] = {
            "id": sid[:80],
            "weekday": weekday,
            "modality": modality,
            "duration_min": duration,
        }
        if notes:
            row["notes"] = notes
        out.append(row)
    return out
