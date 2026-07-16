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
    "photo_urls, week_start_date, submitted_at, created_at, questionnaire"
)

# Keys accepted in the weekly check-in questionnaire (fed to next-week generation).
QUESTIONNAIRE_KEYS = (
    "workout_completion",
    "adherence_workout_pct",
    "pain_this_week",
    "fatigue_level",
    "soreness_level",
    "energy_level",
    "schedule_changes",
    "exercise_feedback",
    "next_week_focus",
)


class MissingProgressPhotosError(ValueError):
    """Front, side, and back progress photos are required."""


def normalize_photo_urls(raw: Any) -> List[PhotoUrlEntry]:
    """Normalize legacy string URLs and angled objects into ``{url, angle}`` dicts."""
    if not isinstance(raw, list):
        return []
    out: List[PhotoUrlEntry] = []
    for item in raw:
        if isinstance(item, str) and item.strip():
            out.append({"url": item.strip(), "angle": None})
            continue
        if isinstance(item, dict):
            url = str(item.get("url") or "").strip()
            if not url:
                continue
            angle = item.get("angle")
            angle_s = str(angle).strip().lower() if angle is not None else None
            if angle_s not in REQUIRED_PHOTO_ANGLES:
                angle_s = None
            out.append({"url": url, "angle": angle_s})
    return out


def require_angled_photos(photo_urls: List[PhotoUrlEntry]) -> List[PhotoUrlEntry]:
    """Ensure front, side, and back are all present; return one entry per angle."""
    by_angle: Dict[str, PhotoUrlEntry] = {}
    for entry in photo_urls:
        angle = entry.get("angle")
        url = str(entry.get("url") or "").strip()
        if angle in REQUIRED_PHOTO_ANGLES and url:
            by_angle[str(angle)] = {"url": url, "angle": angle}
    missing = [angle for angle in REQUIRED_PHOTO_ANGLES if angle not in by_angle]
    if missing:
        raise MissingProgressPhotosError(
            f"missing_progress_photos:{','.join(missing)}"
        )
    return [by_angle[angle] for angle in REQUIRED_PHOTO_ANGLES]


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
        elif key in {"fatigue_level", "soreness_level", "energy_level", "adherence_workout_pct"}:
            try:
                n = int(val)
                out[key] = max(1, min(100 if key.endswith("_pct") else 5, n))
            except (TypeError, ValueError):
                continue
        elif val is not None and str(val).strip():
            out[key] = str(val).strip()[:2000]
    return out


class AlreadySubmittedTodayError(Exception):
    """The member already submitted a check-in today (UTC)."""


class AlreadySubmittedError(AlreadySubmittedTodayError):
    """Backward-compatible alias for daily cap errors."""


def week_start(d: date) -> date:
    """Monday of the calendar week containing ``d``."""
    return d - timedelta(days=d.weekday())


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
        period_start = today
        return period_start, period_start + timedelta(days=interval_days)

    period_start = _parse_date(last.get("week_start_date")) or _parse_date(
        last.get("submitted_at")
    )
    if not period_start:
        period_start = today
        return period_start, period_start + timedelta(days=interval_days)

    due_at = period_start + timedelta(days=interval_days)
    if today < due_at:
        return period_start, due_at

    period_start = due_at
    while period_start + timedelta(days=interval_days) <= today:
        period_start += timedelta(days=interval_days)
    return period_start, period_start + timedelta(days=interval_days)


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

    return {
        "week_start_date": period_start.isoformat(),
        "submitted_this_week": submitted,
        "submitted_this_period": submitted,
        "submitted_today": submitted_today,
        "can_submit_new": not submitted_today,
        "interval_days": interval_days,
        "frequency_label": interval_label(interval_days),
        "due_at": due_at.isoformat(),
        "next_opens_at": due_at.isoformat(),
        "days_left": max(0, (due_at - day).days),
        "last_checkin": last,
    }


def get_status(profile_id: str, coach_id: str, *, today: Optional[date] = None) -> Dict[str, Any]:
    ent = require_entitlement(profile_id, coach_id)
    return status_for_client(ent["client_id"], today=today)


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
        "questionnaire": _clean_questionnaire(questionnaire or {}),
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
        for notify_coach_id in coach_ids:
            roster_client_id = _preferred_client_id_for_coach(notify_coach_id, client_id)
            coaching_notifications.notify_coach_weekly_checkin(
                coach_id=notify_coach_id,
                client_id=roster_client_id,
                client_name=cname,
                weight=weight,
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
        patch["questionnaire"] = _clean_questionnaire(questionnaire)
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
    row = dict(rows[0])
    row["photo_urls"] = normalize_photo_urls(row.get("photo_urls"))
    return row
