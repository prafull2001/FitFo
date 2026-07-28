"""Member check-ins for Coach Hub.

Progress photos, weight, and notes on a coach-configurable cadence. The
default is once per calendar week (Monday-anchored, UTC). Shorter intervals
roll from the member's last submission. Members may submit again on later
days within the same window, but at most once per calendar day (UTC). The
router handles file upload and passes the resulting ``photo_urls`` here.
"""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

from app.services.coaching_db import get_coaching_supabase
from app.services.coaching_entitlements import require_entitlement

DEFAULT_INTERVAL_DAYS = 7

REQUIRED_PHOTO_ANGLES = ("front", "side", "back")

PhotoUrlEntry = Dict[str, Any]

_DETAIL_COLS = (
    "id, entitlement_id, client_id, coach_id, profile_id, weight, notes, "
    "photo_urls, week_start_date, submitted_at, created_at, questionnaire, "
    "coach_feedback, coach_adjustments, reviewed_at, reviewed_by, client_viewed_at"
)

# Keys accepted in the weekly check-in questionnaire.
# Objective keys are server-authored on submit; clients may still send them but
# they are overwritten from logs. Legacy keys remain accepted for older clients.
QUESTIONNAIRE_KEYS = (
    # Objective (prefer server merge)
    "workouts_planned",
    "workouts_completed",
    "adherence_workout_pct",
    "avg_calories",
    "avg_protein_g",
    "avg_steps",
    "latest_weight_lbs",
    "weight_change_lbs",
    "workout_completion",  # legacy derived label
    # Subjective
    "pain_this_week",
    "fatigue_level",  # legacy; prefer stress_level
    "stress_level",
    "hunger_level",
    "sleep_quality",
    "soreness_level",
    "energy_level",
    "illness_this_week",
    "digestion_notes",
    "menstrual_cycle_effects",
    "biggest_wins",
    "biggest_struggles",
    "want_to_improve",
    "questions_for_coach",
    # Legacy free-text still accepted
    "schedule_changes",
    "exercise_feedback",
    "next_week_focus",
)

_OBJECTIVE_KEYS = {
    "workouts_planned",
    "workouts_completed",
    "adherence_workout_pct",
    "avg_calories",
    "avg_protein_g",
    "avg_steps",
    "latest_weight_lbs",
    "weight_change_lbs",
    "workout_completion",
}

_SCALE_KEYS = {
    "fatigue_level",
    "stress_level",
    "hunger_level",
    "sleep_quality",
    "soreness_level",
    "energy_level",
    "adherence_workout_pct",
}


class MissingProgressPhotosError(ValueError):
    """Front, side, and back progress photos are required."""


def normalize_photo_urls(raw: Any) -> List[PhotoUrlEntry]:
    """Normalize legacy string URLs and angled objects into media dicts."""
    if not isinstance(raw, list):
        return []
    out: List[PhotoUrlEntry] = []
    for item in raw:
        if isinstance(item, str) and item.strip():
            out.append({"url": item.strip(), "angle": None, "kind": "photo"})
            continue
        if isinstance(item, dict):
            url = str(item.get("url") or "").strip()
            if not url:
                continue
            kind = str(item.get("kind") or "photo").strip().lower()
            if kind not in {"photo", "video"}:
                kind = "photo"
            angle = item.get("angle")
            angle_s = str(angle).strip().lower() if angle is not None else None
            if angle_s not in REQUIRED_PHOTO_ANGLES:
                angle_s = None
            entry: PhotoUrlEntry = {"url": url, "angle": angle_s, "kind": kind}
            if kind == "video":
                raw_duration = item.get("duration_sec")
                if raw_duration is not None:
                    try:
                        entry["duration_sec"] = float(raw_duration)
                    except (TypeError, ValueError):
                        pass
            out.append(entry)
    return out


def require_angled_photos(photo_urls: List[PhotoUrlEntry]) -> List[PhotoUrlEntry]:
    """Ensure front, side, and back photos are all present; videos are preserved."""
    by_angle: Dict[str, PhotoUrlEntry] = {}
    extras: List[PhotoUrlEntry] = []
    for entry in photo_urls:
        if str(entry.get("kind") or "photo").lower() == "video":
            extras.append(entry)
            continue
        angle = entry.get("angle")
        url = str(entry.get("url") or "").strip()
        if angle in REQUIRED_PHOTO_ANGLES and url:
            by_angle[str(angle)] = {"url": url, "angle": angle, "kind": "photo"}
    missing = [angle for angle in REQUIRED_PHOTO_ANGLES if angle not in by_angle]
    if missing:
        raise MissingProgressPhotosError(
            f"missing_progress_photos:{','.join(missing)}"
        )
    return [by_angle[angle] for angle in REQUIRED_PHOTO_ANGLES] + extras


def _clean_questionnaire(raw: Any) -> Dict[str, Any]:
    if not isinstance(raw, dict):
        return {}
    out: Dict[str, Any] = {}
    for key in QUESTIONNAIRE_KEYS:
        if key not in raw:
            continue
        val = raw[key]
        if key == "pain_this_week" and isinstance(val, list):
            out[key] = [str(v).strip() for v in val if str(v).strip()]
        elif key == "exercise_feedback" and isinstance(val, list):
            cleaned = []
            for item in val:
                if isinstance(item, dict) and item.get("exercise"):
                    cleaned.append({
                        "exercise": str(item["exercise"]).strip()[:200],
                        "feedback": str(item.get("feedback") or "").strip()[:500],
                    })
            if cleaned:
                out[key] = cleaned
        elif key in _SCALE_KEYS:
            try:
                n = int(val)
                out[key] = max(1, min(100 if key.endswith("_pct") else 5, n))
            except (TypeError, ValueError):
                continue
        elif key in {
            "workouts_planned",
            "workouts_completed",
            "avg_calories",
            "avg_protein_g",
            "avg_steps",
            "latest_weight_lbs",
            "weight_change_lbs",
        }:
            try:
                out[key] = float(val)
            except (TypeError, ValueError):
                continue
        elif key == "illness_this_week":
            if isinstance(val, bool):
                out[key] = val
            elif str(val).strip().lower() in {"true", "yes", "1"}:
                out[key] = True
            elif str(val).strip().lower() in {"false", "no", "0"}:
                out[key] = False
        elif val is not None and str(val).strip():
            out[key] = str(val).strip()[:2000]
    return out


def _completion_label(planned: int, completed: int) -> str:
    if planned <= 0:
        return "completed_all" if completed > 0 else "skipped_most"
    missed = max(0, planned - completed)
    if missed == 0:
        return "completed_all"
    if missed == 1:
        return "missed_1"
    if completed == 0 or completed < planned / 2:
        return "skipped_most"
    return "missed_2_plus"


def merge_questionnaire_with_objective(
    questionnaire: Optional[Dict[str, Any]],
    client_id: str,
    *,
    today: Optional[date] = None,
) -> Dict[str, Any]:
    cleaned = _clean_questionnaire(questionnaire or {})
    # Drop any client-supplied objective keys before merging server truth.
    for key in _OBJECTIVE_KEYS:
        cleaned.pop(key, None)
    if not client_id:
        return cleaned
    try:
        prefill = build_week_prefill(client_id, today=today)
        cleaned.update(objective_questionnaire_fields(prefill))
    except Exception:
        # Prefer saving the subjective answers over failing the check-in.
        pass
    return cleaned


def build_week_prefill(client_id: str, *, today: Optional[date] = None) -> Dict[str, Any]:
    """Objective week summary for check-in prefill (computed from logs)."""
    from app.services import coaching_client, coaching_daily_dashboard as dash

    day = _today(today)
    period_start = week_start(day)
    try:
        program = coaching_client._client_visible_program(client_id)
    except Exception:
        program = None
    try:
        current_week = coaching_client._current_week(program)
    except Exception:
        current_week = 1

    sessions = (
        get_coaching_supabase()
        .table("coaching_workout_sessions")
        .select("id, day, completed_at, notes")
        .eq("client_id", client_id)
        .order("completed_at", desc=True)
        .limit(40)
        .execute()
        .data
        or []
    )
    workouts = dash._week_workout_progress(program, current_week, sessions)
    nutrition_days = dash._nutrition_week_days(client_id, period_start)
    weight_logs = dash._weight_logs(client_id)

    cal_vals: List[float] = []
    protein_vals: List[float] = []
    step_vals: List[float] = []
    for row in nutrition_days:
        totals = row.get("totals") or {}
        try:
            cal = float(totals.get("calories") or 0)
            if cal > 0:
                cal_vals.append(cal)
            pro = float(totals.get("protein_g") or 0)
            if pro > 0:
                protein_vals.append(pro)
            steps = float(row.get("steps") or 0)
            if steps > 0:
                step_vals.append(steps)
        except (TypeError, ValueError):
            continue

    latest_weight = None
    if weight_logs:
        try:
            latest_weight = float(weight_logs[0].get("weight_lbs"))
        except (TypeError, ValueError):
            latest_weight = None

    prior_weight = None
    prior = _last_checkin(client_id)
    if prior and prior.get("weight") is not None:
        try:
            prior_weight = float(prior.get("weight"))
        except (TypeError, ValueError):
            prior_weight = None

    weight_change = None
    if latest_weight is not None and prior_weight is not None:
        weight_change = round(latest_weight - prior_weight, 1)

    planned = int(workouts.get("planned") or 0)
    completed = int(workouts.get("completed") or 0)
    adherence = workouts.get("adherence_pct")

    photo_urls = normalize_photo_urls((prior or {}).get("photo_urls")) if prior else []

    return {
        "week_start_date": period_start.isoformat(),
        "workouts_planned": planned,
        "workouts_completed": completed,
        "adherence_workout_pct": adherence,
        "avg_calories": dash._avg(cal_vals),
        "avg_protein_g": dash._avg(protein_vals),
        "avg_steps": dash._avg(step_vals),
        "latest_weight_lbs": latest_weight,
        "weight_change_lbs": weight_change,
        "prior_checkin_weight_lbs": prior_weight,
        "prior_photo_urls": photo_urls,
        "show_menstrual_prompt": _show_menstrual_prompt(client_id),
    }


def _show_menstrual_prompt(client_id: str) -> bool:
    """Only surface menstrual-cycle question when intake sex is female."""
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_intake_responses")
            .select("*")
            .eq("client_id", client_id)
            .order("completed_at", desc=True)
            .limit(1)
            .execute()
            .data
            or []
        )
    except Exception:
        return False
    if not rows:
        return False
    row = rows[0]
    for key in ("sex", "biological_sex", "gender"):
        val = str(row.get(key) or "").strip().lower()
        if val in {"female", "f", "woman", "women"}:
            return True
    return False


def objective_questionnaire_fields(prefill: Dict[str, Any]) -> Dict[str, Any]:
    planned = int(prefill.get("workouts_planned") or 0)
    completed = int(prefill.get("workouts_completed") or 0)
    out: Dict[str, Any] = {
        "workouts_planned": planned,
        "workouts_completed": completed,
        "workout_completion": _completion_label(planned, completed),
    }
    if prefill.get("adherence_workout_pct") is not None:
        out["adherence_workout_pct"] = int(prefill["adherence_workout_pct"])
    for key in (
        "avg_calories",
        "avg_protein_g",
        "avg_steps",
        "latest_weight_lbs",
        "weight_change_lbs",
    ):
        if prefill.get(key) is not None:
            out[key] = prefill[key]
    return out


def review_state(row: Dict[str, Any]) -> str:
    """Derive client/coach-facing review state from a check-in row."""
    if row.get("client_viewed_at"):
        return "viewed_by_client"
    adjustments = row.get("coach_adjustments") or {}
    if not isinstance(adjustments, dict):
        adjustments = {}
    if row.get("reviewed_at") and (
        adjustments.get("targets_updated")
        or adjustments.get("program_updated")
        or adjustments.get("updated_plan_available")
    ):
        return "updated_plan_available"
    if row.get("reviewed_at"):
        return "reviewed"
    if row.get("submitted_at"):
        return "awaiting_coach_review"
    return "submitted"


def serialize_checkin(row: Dict[str, Any]) -> Dict[str, Any]:
    out = dict(row)
    out["photo_urls"] = normalize_photo_urls(out.get("photo_urls"))
    out["review_state"] = review_state(out)
    return out


def coach_review_checkin(
    coach_id: str,
    checkin_id: str,
    *,
    coach_feedback: str,
    coach_adjustments: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Coach completes a weekly review and marks it sent to the client."""
    feedback = str(coach_feedback or "").strip()
    if not feedback:
        raise ValueError("coach_feedback_required")

    res = (
        get_coaching_supabase()
        .table("coaching_checkins")
        .select(_DETAIL_COLS)
        .eq("id", checkin_id)
        .limit(1)
        .execute()
    )
    rows = res.data or []
    if not rows:
        raise LookupError("checkin_not_found")
    row = rows[0]
    if str(row.get("coach_id") or "") != str(coach_id):
        raise PermissionError("not_your_client")

    adjustments = coach_adjustments if isinstance(coach_adjustments, dict) else {}
    cleaned_adjustments = {
        k: v
        for k, v in adjustments.items()
        if k
        in {
            "targets_updated",
            "program_updated",
            "updated_plan_available",
            "nutrition_targets",
            "program_note",
            "changes_made",
        }
    }

    now = datetime.now(timezone.utc).isoformat()
    patch = {
        "coach_feedback": feedback[:8000],
        "coach_adjustments": cleaned_adjustments,
        "reviewed_at": now,
        "reviewed_by": coach_id,
        "updated_at": now,
    }
    updated = (
        get_coaching_supabase()
        .table("coaching_checkins")
        .update(patch)
        .eq("id", checkin_id)
        .eq("coach_id", coach_id)
        .execute()
        .data
        or []
    )
    saved = updated[0] if updated else {**row, **patch}
    return serialize_checkin(saved)


def mark_client_viewed(profile_id: str, checkin_id: str) -> Dict[str, Any]:
    existing = get_detail(profile_id, checkin_id)
    if existing.get("client_viewed_at"):
        return serialize_checkin(existing)
    if not existing.get("reviewed_at"):
        raise PermissionError("not_reviewed")
    now = datetime.now(timezone.utc).isoformat()
    patch = {"client_viewed_at": now, "updated_at": now}
    updated = (
        get_coaching_supabase()
        .table("coaching_checkins")
        .update(patch)
        .eq("id", checkin_id)
        .eq("profile_id", profile_id)
        .execute()
        .data
        or []
    )
    saved = updated[0] if updated else {**existing, **patch}
    return serialize_checkin(saved)


def latest_unviewed_review(profile_id: str, coach_id: str) -> Optional[Dict[str, Any]]:
    ent = require_entitlement(profile_id, coach_id)
    rows = _checkins_for_client(ent["client_id"])
    for row in rows:
        if row.get("reviewed_at") and not row.get("client_viewed_at"):
            return serialize_checkin(row)
    return None


class AlreadySubmittedTodayError(Exception):
    """The member already submitted a check-in today (UTC)."""


class AlreadySubmittedError(AlreadySubmittedTodayError):
    """Backward-compatible alias for daily cap errors."""


class CheckinNotOpenError(Exception):
    """Reserved for cadence windows that are not open yet.

    Weekly check-ins stay open Mon–Sun of the current week so missing Monday
    does not skip the member's week. Kept for API compatibility.
    """


def week_start(d: date) -> date:
    """Monday of the calendar week containing ``d``."""
    return d - timedelta(days=d.weekday())


def _weekly_full_checkin_open(day: date, interval_days: int) -> bool:
    """Whether the full questionnaire + photos can be submitted today.

    Weekly cadence is Monday-anchored for ``week_start_date``, but the window
    stays open the whole week. Locking to Monday only made late submissions
    wait until the *next* Monday — which tagged a different week and skipped
    the one the member was actually on.
    """
    del day, interval_days  # open every day for all cadences
    return True


def interval_label(interval_days: int) -> str:
    if interval_days == 7:
        return "Weekly"
    if interval_days == 1:
        return "Daily"
    return f"Every {interval_days} days"


def _today(today: Optional[date]) -> date:
    return today or datetime.now(timezone.utc).date()


def _parse_date(value: Any) -> Optional[date]:
    if not value:
        return None
    try:
        return date.fromisoformat(str(value)[:10])
    except ValueError:
        return None


def _submitted_at_date(value: Any) -> Optional[date]:
    if not value:
        return None
    try:
        return datetime.fromisoformat(str(value).replace("Z", "+00:00")).date()
    except ValueError:
        return _parse_date(value)


def get_interval_days(client_id: str) -> int:
    res = (
        get_coaching_supabase()
        .table("coaching_clients")
        .select("check_in_interval_days")
        .eq("id", client_id)
        .limit(1)
        .execute()
    )
    rows = res.data or []
    if not rows:
        return DEFAULT_INTERVAL_DAYS
    try:
        days = int(rows[0].get("check_in_interval_days") or DEFAULT_INTERVAL_DAYS)
    except (TypeError, ValueError):
        days = DEFAULT_INTERVAL_DAYS
    return max(1, min(30, days))


def _checkins_for_client(client_id: str) -> List[Dict[str, Any]]:
    res = (
        get_coaching_supabase()
        .table("coaching_checkins")
        .select(_DETAIL_COLS)
        .eq("client_id", client_id)
        .order("submitted_at", desc=True)
        .execute()
    )
    return list(res.data or [])


def _last_checkin(client_id: str) -> Optional[Dict[str, Any]]:
    rows = _checkins_for_client(client_id)
    return rows[0] if rows else None


def _client_started_on(client_id: str) -> Optional[date]:
    """Enrollment date for a client, used to anchor the first check-in window."""
    try:
        res = (
            get_coaching_supabase()
            .table("coaching_clients")
            .select("created_at")
            .eq("id", client_id)
            .limit(1)
            .execute()
        )
    except Exception:
        return None
    rows = res.data or []
    if not rows:
        return None
    return _parse_date(rows[0].get("created_at"))


def _roll_forward(
    start: date, interval_days: int, today: date
) -> Tuple[date, date]:
    """Window (period_start, due_at) of length ``interval_days`` containing
    ``today``, stepping forward from a fixed ``start`` anchor."""
    period_start = start
    due_at = period_start + timedelta(days=interval_days)
    if today < due_at:
        return period_start, due_at
    while period_start + timedelta(days=interval_days) <= today:
        period_start += timedelta(days=interval_days)
    return period_start, period_start + timedelta(days=interval_days)


def _submitted_on_day(client_id: str, day: date) -> bool:
    for row in _checkins_for_client(client_id):
        if _submitted_at_date(row.get("submitted_at")) == day:
            return True
    return False


def _latest_in_period(client_id: str, period_start: date) -> Optional[Dict[str, Any]]:
    target = period_start.isoformat()
    for row in _checkins_for_client(client_id):
        if str(row.get("week_start_date") or "")[:10] == target:
            return row
    return None


def _period_bounds(
    client_id: str, interval_days: int, today: date
) -> Tuple[date, date]:
    """Return (period_start, due_at) for the member's current check-in window."""
    if interval_days == DEFAULT_INTERVAL_DAYS:
        period_start = week_start(today)
        due_at = period_start + timedelta(days=DEFAULT_INTERVAL_DAYS)
        return period_start, due_at

    last = _last_checkin(client_id)
    if not last:
        # A client who has never checked in must still be nudged: anchor the
        # first window to when coaching started and step forward to the window
        # that contains today, instead of re-anchoring to `today` every call
        # (which made the countdown reset daily and never come due — B26).
        # Fall back to today only when the enrollment date is unknown.
        anchor = _client_started_on(client_id) or today
        return _roll_forward(anchor, interval_days, today)

    period_start = _parse_date(last.get("week_start_date")) or _parse_date(
        last.get("submitted_at")
    )
    if not period_start:
        period_start = today
        return period_start, period_start + timedelta(days=interval_days)

    return _roll_forward(period_start, interval_days, today)


def status_for_client(client_id: str, *, today: Optional[date] = None) -> Dict[str, Any]:
    """Current check-in status for a client (no entitlement gating)."""
    day = _today(today)
    interval_days = get_interval_days(client_id)
    period_start, due_at = _period_bounds(client_id, interval_days, day)

    latest_in_period = _latest_in_period(client_id, period_start)
    last = latest_in_period or _last_checkin(client_id)
    if last:
        last = {**last, "photo_urls": normalize_photo_urls(last.get("photo_urls"))}
    submitted_today = _submitted_on_day(client_id, day)
    submitted = latest_in_period is not None
    open_today = _weekly_full_checkin_open(day, interval_days)
    # After this week's check-in is in, the next window starts at due_at
    # (next Monday for weekly cadence).
    next_window = due_at

    return {
        "week_start_date": period_start.isoformat(),
        "submitted_this_week": submitted,
        "submitted_this_period": submitted,
        "submitted_today": submitted_today,
        # Still open mid-week if they haven't used today's daily slot; the app
        # hides "Start" once submitted_this_period is true and routes to edit.
        "can_submit_new": bool(not submitted_today and open_today),
        "full_checkin_open": open_today,
        # Legacy flag — weekly is no longer Monday-locked. Clients may still
        # read this; keep it false so they don't show "Opens Mondays".
        "full_checkin_monday_only": False,
        "next_full_checkin_date": next_window.isoformat(),
        "interval_days": interval_days,
        "frequency_label": interval_label(interval_days),
        "due_at": due_at.isoformat(),
        "next_opens_at": next_window.isoformat(),
        "days_left": max(0, (due_at - day).days),
        "last_checkin": last,
    }


def get_status(profile_id: str, coach_id: str, *, today: Optional[date] = None) -> Dict[str, Any]:
    ent = require_entitlement(profile_id, coach_id)
    status = status_for_client(ent["client_id"], today=today)
    try:
        status["week_prefill"] = build_week_prefill(ent["client_id"], today=today)
    except Exception:
        status["week_prefill"] = None
    try:
        status["latest_review"] = latest_unviewed_review(profile_id, coach_id)
    except Exception:
        status["latest_review"] = None
    return status


def list_for_client(
    profile_id: str, coach_id: str, *, limit: int = 12
) -> List[Dict[str, Any]]:
    """Past check-ins for a client (newest first), slimmed for the check-in hub.

    Powers the hub's weight trend and progress-photo grid. Entitlement-gated so a
    client only ever sees their own history.
    """
    ent = require_entitlement(profile_id, coach_id)
    rows = _checkins_for_client(ent["client_id"])
    out: List[Dict[str, Any]] = []
    for row in rows[: max(0, limit)]:
        out.append(
            {
                "id": row.get("id"),
                "weight": row.get("weight"),
                "photo_urls": normalize_photo_urls(row.get("photo_urls")),
                "week_start_date": row.get("week_start_date"),
                "submitted_at": row.get("submitted_at"),
            }
        )
    return out


def submit(
    profile_id: str,
    coach_id: str,
    *,
    weight: Optional[float],
    notes: Optional[str],
    photo_urls: List[Any],
    questionnaire: Optional[Dict[str, Any]] = None,
    today: Optional[date] = None,
) -> Dict[str, Any]:
    """Persist a new check-in. At most one submission per calendar day (UTC)."""
    ent = require_entitlement(profile_id, coach_id)
    day = _today(today)
    client_id = ent["client_id"]
    interval_days = get_interval_days(client_id)
    period_start, _ = _period_bounds(client_id, interval_days, day)

    if _submitted_on_day(client_id, day):
        raise AlreadySubmittedTodayError()
    if not _weekly_full_checkin_open(day, interval_days):
        raise CheckinNotOpenError("full_checkin_monday_only")

    angled = require_angled_photos(normalize_photo_urls(photo_urls))

    payload = {
        "entitlement_id": ent.get("id"),
        "client_id": client_id,
        "coach_id": coach_id,
        "profile_id": profile_id,
        "weight": weight,
        "notes": (notes or None),
        "photo_urls": angled,
        "week_start_date": period_start.isoformat(),
        "submitted_at": datetime.now(timezone.utc).isoformat(),
        "questionnaire": merge_questionnaire_with_objective(
            questionnaire, client_id, today=day
        ),
    }
    res = get_coaching_supabase().table("coaching_checkins").insert(payload).execute()
    rows = res.data or []
    if not rows:
        raise RuntimeError("Failed to save check-in")
    saved = rows[0]
    try:
        from app.services import coaching_notifications
        from app.services.coaching_cohort import (
            _jacob_nuno_coach_ids,
            _preferred_client_id_for_coach,
        )

        client_rows = (
            get_coaching_supabase()
            .table("coaching_clients")
            .select("name, preferred_name, coach_id")
            .eq("id", client_id)
            .limit(1)
            .execute()
            .data
            or []
        )
        client_row = client_rows[0] if client_rows else {}
        cname = (
            (client_row.get("preferred_name") or client_row.get("name") or "").strip()
            or "A client"
        )
        coach_ids = {coach_id}
        jn_ids = _jacob_nuno_coach_ids()
        if jn_ids and str(client_row.get("coach_id") or "") in jn_ids:
            coach_ids.update(jn_ids)
        # Inbox row per coach account; push once per linked FitFo profile so
        # Jacob/Nuno handle aliases don't buzz the same phone 3–4 times.
        pushed_profiles: set[str] = set()
        for notify_coach_id in coach_ids:
            roster_client_id = _preferred_client_id_for_coach(notify_coach_id, client_id)
            coaching_notifications.notify_coach_weekly_checkin(
                coach_id=notify_coach_id,
                client_id=roster_client_id,
                client_name=cname,
                weight=weight,
                push=coaching_notifications.should_push_to_coach_profile(
                    notify_coach_id, already_pushed=pushed_profiles
                ),
            )
    except Exception:  # noqa: BLE001
        pass
    try:
        from app.services.coaching_week_generator import maybe_generate_after_checkin

        maybe_generate_after_checkin(
            profile_id=profile_id,
            client_id=client_id,
            checkin_row=saved,
            is_new_submission=True,
        )
    except Exception:  # noqa: BLE001 - check-in must succeed even if generation fails
        pass
    return saved


def update(
    profile_id: str,
    checkin_id: str,
    *,
    weight: Optional[float],
    notes: Optional[str],
    photo_urls: Optional[List[Any]] = None,
    replace_photos: bool = False,
    questionnaire: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Update an existing check-in owned by the caller."""
    existing = get_detail(profile_id, checkin_id)
    patch: Dict[str, Any] = {
        "weight": weight,
        "notes": (notes or None),
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
    if questionnaire is not None:
        patch["questionnaire"] = merge_questionnaire_with_objective(
            questionnaire, str(existing.get("client_id") or "")
        )
    if photo_urls is not None:
        if replace_photos:
            patch["photo_urls"] = require_angled_photos(normalize_photo_urls(photo_urls))
        else:
            existing_urls = normalize_photo_urls(existing.get("photo_urls"))
            merged = existing_urls + normalize_photo_urls(photo_urls)
            patch["photo_urls"] = require_angled_photos(merged)
    res = (
        get_coaching_supabase()
        .table("coaching_checkins")
        .update(patch)
        .eq("id", checkin_id)
        .eq("profile_id", profile_id)
        .execute()
    )
    rows = res.data or []
    if rows:
        return rows[0]
    return {**existing, **patch}


def get_detail(profile_id: str, checkin_id: str) -> Dict[str, Any]:
    res = (
        get_coaching_supabase()
        .table("coaching_checkins")
        .select(_DETAIL_COLS)
        .eq("id", checkin_id)
        .limit(1)
        .execute()
    )
    rows = res.data or []
    if not rows or rows[0].get("profile_id") != profile_id:
        raise LookupError("checkin_not_found")
    return serialize_checkin(rows[0])
