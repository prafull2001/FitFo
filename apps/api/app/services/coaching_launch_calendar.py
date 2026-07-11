"""Coach launch calendar — playbook posts + completion tracking + reminders.

Jesse's pilot campaign (July 10–18, 2026) is the first calendar. Coaches with
matching handles see the checklist on web + mobile dashboards; incomplete
tasks trigger daily push reminders until everything is done or the window ends.
"""

from __future__ import annotations

import logging
from datetime import date, datetime, time, timedelta, timezone
from typing import Any, Dict, List, Optional, Sequence
from zoneinfo import ZoneInfo

from app.services.coaching_db import get_coaching_supabase

_LOG = logging.getLogger(__name__)

_ET = ZoneInfo("America/New_York")

# Handles that get Jesse's launch calendar (presale launch July 18).
_LAUNCH_CALENDAR_HANDLES = frozenset({"jesse", "jesse_wilson7"})

# Morning reminder window in US Eastern (inclusive start, exclusive end).
_REMINDER_HOUR_START = 9
_REMINDER_HOUR_END = 11

LAUNCH_CALENDAR_KIND = "launch_calendar"
LAUNCH_CALENDAR_REMINDER_KIND = "launch_calendar_reminder"


def _task_defs() -> List[Dict[str, Any]]:
    """Canonical playbook posts. Dates are calendar days in US Eastern."""
    return [
        {
            "id": "announcement",
            "date": "2026-07-10",
            "title": "Announcement post",
            "summary": "Big news — coaching community launching, doors open Sat the 18th, live webinar that day.",
            "examples": (
                "Talking to camera, walking clip, or a photo + caption. "
                "Ask if they have questions — that boosts engagement and feeds the rest of the week."
            ),
            "caption": (
                "Big news. I'm officially launching my coaching community. My exact training, "
                "my nutrition, my programming, all in one app, with me coaching you inside it. "
                "Doors open Saturday the 18th, and I'm doing a live webinar that day to break the "
                "whole thing down first. Link in my bio to lock in a spot. Got questions? Drop them "
                "below, I'm answering everything this week."
            ),
            "notes": "Every post points at the same link in bio.",
            "required": True,
        },
        {
            "id": "natural_1",
            "date": "2026-07-12",
            "title": "Natural post #1",
            "summary": "Show the app in real use — not an ad. Best outcome: someone asks “what app is that?”",
            "examples": (
                "Full day of eating with nutrition tracker screenshots · "
                "Workout video logging sets with rest timer · "
                "Physique photo with the Fitfo share overlay."
            ),
            "caption": None,
            "notes": "This is NOT an ad. The app just happens to be there.",
            "required": True,
        },
        {
            "id": "vsl",
            "date": "2026-07-14",
            "title": "The VSL",
            "summary": "~50s video explaining the community, features, and answers to the week's questions.",
            "examples": (
                "More professional video: adaptive programs, nutrition tracking, the community itself. "
                "Caption + link push to the pre-sale page. Same video lives on the pre-sale page."
            ),
            "caption": None,
            "notes": "This is the one post that fully explains it.",
            "required": True,
        },
        {
            "id": "natural_2",
            "date": "2026-07-16",
            "title": "Natural post #2",
            "summary": "Same menu as the 12th — pick a different style so it doesn't feel repeated.",
            "examples": (
                "Full day of eating with app screenshots · workout logging video · "
                "or physique photo with the share overlay."
            ),
            "caption": None,
            "notes": "Last “proof it works” touch before the final push.",
            "required": True,
        },
        {
            "id": "launches_tomorrow",
            "date": "2026-07-17",
            "title": "“Launches tomorrow” post",
            "summary": "Re-push pre-sale + webinar signup. Frame the webinar as the answer to their questions.",
            "examples": "Feed post or story with a question sticker if a feed post feels like too much.",
            "caption": (
                "It launches TOMORROW. I know a lot of you have had questions, so tomorrow "
                "(Saturday the 18th) I'm hosting a live webinar going over everything you've "
                "been asking in the comments, so you have all the info before you decide. "
                "Pre-sale link and webinar signup are both in my bio."
            ),
            "notes": "Re-push BOTH links: pre-sale and webinar signup.",
            "required": True,
        },
        {
            "id": "launch_day",
            "date": "2026-07-18",
            "title": "Launch day + webinar",
            "summary": "Morning story, run the webinar, point everyone at the pre-sale link.",
            "examples": (
                "Morning story: “Today's the day, webinar at [time], last chance to sign up.” "
                "Walk through the community, answer the week's questions out loud."
            ),
            "caption": None,
            "notes": "Everything this week was built to get people HERE.",
            "required": True,
        },
    ]


TIPS: List[str] = [
    "Talk about it on a live stream — even 30 seconds of “doors open the 18th.”",
    "Random natural posts or stories using the app: macros screenshot, PR share, rest timer mid-set.",
    "Answer one comment question on camera in a story.",
    "Question sticker or poll in stories to keep questions flowing.",
    "Countdown sticker in stories the last 2–3 days before the 18th.",
]


def coach_eligible_for_launch_calendar(coach: Dict[str, Any]) -> bool:
    handle = str(coach.get("handle") or "").strip().lower().lstrip("@")
    return handle in _LAUNCH_CALENDAR_HANDLES


def _parse_date(iso: str) -> date:
    return date.fromisoformat(iso)


def _today_et(now: Optional[datetime] = None) -> date:
    dt = now or datetime.now(timezone.utc)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(_ET).date()


def _campaign_end() -> date:
    return _parse_date("2026-07-18")


def _campaign_active(now: Optional[datetime] = None) -> bool:
    """Show calendar from first post day through a few days after launch."""
    today = _today_et(now)
    start = _parse_date("2026-07-10")
    return start <= today <= _campaign_end() + timedelta(days=2)


def _load_completions(coach_id: str) -> Dict[str, str]:
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_coach_launch_tasks")
            .select("task_id, completed_at")
            .eq("coach_id", coach_id)
            .execute()
            .data
            or []
        )
    except Exception as exc:  # noqa: BLE001
        _LOG.info("launch calendar completions load failed (%s): %s", coach_id, exc)
        return {}
    out: Dict[str, str] = {}
    for row in rows:
        tid = str(row.get("task_id") or "").strip()
        completed = row.get("completed_at")
        if tid and completed:
            out[tid] = str(completed)
    return out


def get_launch_calendar(
    coach: Dict[str, Any],
    *,
    now: Optional[datetime] = None,
) -> Optional[Dict[str, Any]]:
    """Return the launch calendar payload for this coach, or None if N/A."""
    if not coach_eligible_for_launch_calendar(coach):
        return None
    if not _campaign_active(now):
        return None

    coach_id = str(coach.get("id") or "")
    if not coach_id:
        return None

    today = _today_et(now)
    completions = _load_completions(coach_id)
    tasks: List[Dict[str, Any]] = []
    completed_required = 0
    total_required = 0
    next_due: Optional[Dict[str, Any]] = None

    for raw in _task_defs():
        due = _parse_date(str(raw["date"]))
        completed_at = completions.get(str(raw["id"]))
        required = bool(raw.get("required", True))
        if required:
            total_required += 1
            if completed_at:
                completed_required += 1

        status = "upcoming"
        if completed_at:
            status = "done"
        elif due < today:
            status = "overdue"
        elif due == today:
            status = "due_today"

        task = {
            "id": raw["id"],
            "date": raw["date"],
            "title": raw["title"],
            "summary": raw["summary"],
            "examples": raw.get("examples"),
            "caption": raw.get("caption"),
            "notes": raw.get("notes"),
            "required": required,
            "status": status,
            "completed_at": completed_at,
        }
        tasks.append(task)
        if status in ("due_today", "overdue") and next_due is None:
            next_due = {
                "id": task["id"],
                "title": task["title"],
                "date": task["date"],
                "status": status,
            }

    all_done = total_required > 0 and completed_required >= total_required
    return {
        "campaign": "jesse_july18",
        "title": "Launch calendar",
        "subtitle": "Five posts carry the whole launch · doors open Sat July 18",
        "tips": TIPS,
        "tasks": tasks,
        "completed_count": completed_required,
        "total_count": total_required,
        "all_done": all_done,
        "next_due": None if all_done else next_due,
        "today": today.isoformat(),
    }


def complete_launch_task(coach: Dict[str, Any], task_id: str) -> Dict[str, Any]:
    """Mark a launch-calendar task complete. Returns the refreshed calendar."""
    if not coach_eligible_for_launch_calendar(coach):
        raise ValueError("launch_calendar_not_available")
    coach_id = str(coach.get("id") or "")
    if not coach_id:
        raise ValueError("coach_missing")

    valid_ids = {str(t["id"]) for t in _task_defs()}
    tid = (task_id or "").strip()
    if tid not in valid_ids:
        raise ValueError("unknown_task")

    try:
        get_coaching_supabase().table("coaching_coach_launch_tasks").upsert(
            {
                "coach_id": coach_id,
                "task_id": tid,
                "completed_at": datetime.now(timezone.utc).isoformat(),
            },
            on_conflict="coach_id,task_id",
        ).execute()
    except Exception as exc:
        _LOG.warning("launch task complete failed (%s/%s): %s", coach_id, tid, exc)
        raise

    calendar = get_launch_calendar(coach)
    if calendar is None:
        raise ValueError("launch_calendar_not_available")
    return calendar


def uncomplete_launch_task(coach: Dict[str, Any], task_id: str) -> Dict[str, Any]:
    """Undo a completion (coach tapped by mistake)."""
    if not coach_eligible_for_launch_calendar(coach):
        raise ValueError("launch_calendar_not_available")
    coach_id = str(coach.get("id") or "")
    tid = (task_id or "").strip()
    if not coach_id or not tid:
        raise ValueError("invalid")

    try:
        (
            get_coaching_supabase()
            .table("coaching_coach_launch_tasks")
            .delete()
            .eq("coach_id", coach_id)
            .eq("task_id", tid)
            .execute()
        )
    except Exception as exc:
        _LOG.warning("launch task uncomplete failed (%s/%s): %s", coach_id, tid, exc)
        raise

    calendar = get_launch_calendar(coach)
    if calendar is None:
        raise ValueError("launch_calendar_not_available")
    return calendar


def _eligible_coaches() -> List[Dict[str, Any]]:
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_coaches")
            .select("id, handle, name, brand_name, profile_id")
            .execute()
            .data
            or []
        )
    except Exception as exc:  # noqa: BLE001
        _LOG.info("launch calendar coach list failed: %s", exc)
        return []
    return [r for r in rows if coach_eligible_for_launch_calendar(r)]


def _already_reminded_today(coach_id: str, today: date) -> bool:
    """Idempotency: one launch_calendar_reminder per coach per ET day."""
    start_et = datetime.combine(today, time(0, 0), tzinfo=_ET)
    start_utc = start_et.astimezone(timezone.utc).isoformat()
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_notifications")
            .select("id")
            .eq("coach_id", coach_id)
            .eq("kind", LAUNCH_CALENDAR_REMINDER_KIND)
            .gte("created_at", start_utc)
            .limit(1)
            .execute()
            .data
            or []
        )
        return bool(rows)
    except Exception:
        return False


def _reminder_copy(calendar: Dict[str, Any]) -> tuple[str, str]:
    next_due = calendar.get("next_due") or {}
    remaining = int(calendar.get("total_count") or 0) - int(
        calendar.get("completed_count") or 0
    )
    title_task = str(next_due.get("title") or "Launch post")
    status = str(next_due.get("status") or "")
    if status == "overdue":
        title = f"Overdue: {title_task}"
        body = (
            f"You still have {remaining} launch post{'s' if remaining != 1 else ''} "
            f"to finish before doors open. Open your dashboard and check it off."
        )
    elif status == "due_today":
        title = f"Today: {title_task}"
        body = (
            "Your launch calendar says this post goes out today. "
            "Open the dashboard for the caption and examples."
        )
    else:
        title = "Launch calendar reminder"
        body = (
            f"{remaining} post{'s' if remaining != 1 else ''} left before launch. "
            "Keep the week of content going — open your dashboard."
        )
    return title, body


def fire_launch_calendar_reminders(
    *,
    now: Optional[datetime] = None,
) -> int:
    """Push coaches with incomplete launch tasks during the morning ET window.

    Idempotent per coach per day via coaching_notifications kind stamp.
    Returns number of reminders sent.
    """
    dt = now or datetime.now(timezone.utc)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    local = dt.astimezone(_ET)
    if not (_REMINDER_HOUR_START <= local.hour < _REMINDER_HOUR_END):
        return 0
    if not _campaign_active(dt):
        return 0

    from app.services import coaching_notifications

    sent = 0
    for coach in _eligible_coaches():
        calendar = get_launch_calendar(coach, now=dt)
        if not calendar or calendar.get("all_done"):
            continue
        coach_id = str(coach.get("id") or "")
        if not coach_id:
            continue
        if _already_reminded_today(coach_id, local.date()):
            continue

        title, body = _reminder_copy(calendar)
        try:
            coaching_notifications.notify_coach_launch_calendar(
                coach_id=coach_id,
                title=title,
                body=body,
                kind=LAUNCH_CALENDAR_REMINDER_KIND,
            )
            sent += 1
        except Exception as exc:  # noqa: BLE001
            _LOG.info("launch calendar reminder skipped (%s): %s", coach_id, exc)
    return sent


def list_incomplete_task_ids_for_reminders(
    calendar: Optional[Dict[str, Any]],
) -> Sequence[str]:
    """Helper for mobile local scheduling — incomplete required task ids."""
    if not calendar or calendar.get("all_done"):
        return ()
    return tuple(
        str(t["id"])
        for t in (calendar.get("tasks") or [])
        if t.get("required") and t.get("status") != "done"
    )
