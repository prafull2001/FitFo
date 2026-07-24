"""Daily push reminding each active coaching client to do their next task.

Runs on the APScheduler tick (see notification_scheduler.start_scheduler). For
every active coaching client with a linked FitFo profile + push token, we
resolve their coaching daily "next action" (the same one the Hub daily
dashboard surfaces) in the client's local timezone and, once per local day
during daytime hours, push them a nudge toward that task.

Audience (all required):
  * coaching_clients.status = active
  * profile_id set (app member)
  * coaching_notification_preferences.push_enabled (default true)
  * coaching_notification_preferences.missed_day_nudge_enabled (default true)
  * has an Expo push token

We only nudge when there's something actionable today — if the client is
already on track (or today is a rest day with nothing queued) we stay quiet.

Idempotency: notification_log kind ``coaching-next-task-YYYY-MM-DD`` (local
date), subscription_state_id=NULL, so restarts / multiple workers never
double-send. Best-effort throughout — a failure for one client never breaks
the tick for the rest.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import date, datetime, timezone
from typing import Any, Dict, List, Mapping, Optional

from app.services import coaching_daily_dashboard, expo_push, subscription_state, user_activity
from app.services.coaching_db import fetch_all_rows, get_coaching_supabase
from app.services.push_send_window import is_local_daytime
from app.services.supabase_db import (
    get_profile_timezone,
    list_expo_push_tokens_for_user_delivery,
)

_LOG = logging.getLogger(__name__)

# notification_log dedup key prefix (per local calendar day).
KIND_PREFIX = "coaching-next-task-"
# Value carried in the push payload `kind` so the app can route the tap.
PUSH_DATA_KIND = "coaching-next-task"

# Next-action keys that mean "nothing to nudge about today" — either the client
# is on track, or today's lift is locked/rest so there's no actionable task.
SKIP_ACTION_KEYS = frozenset({"on_track", "open_plan"})

# Per next-action key, the push title. Bodies fall back to the dashboard
# subtitle so copy always reflects the client's real state.
_TITLE_BY_KEY: Dict[str, str] = {
    "start_workout": "Today's workout is ready",
    "start_cardio": "Cardio's on the plan today",
    "continue_workout": "Finish today's workout",
    "finish_protein": "You're behind on protein",
    "log_meal": "Log today's meals",
    "complete_checkin": "Time to check in",
    "review_updated_plan": "Your coach updated your plan",
    "view_weekly_review": "Your weekly review is ready",
}
_DEFAULT_TITLE = "Your next task on FitFo"


@dataclass(frozen=True)
class NextTaskCandidate:
    client_id: str
    profile_id: str
    coach_id: Optional[str]
    display_name: str
    timezone_name: Optional[str]


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _first_name(row: Mapping[str, Any]) -> str:
    preferred = str(row.get("preferred_name") or "").strip()
    if preferred:
        return preferred.split()[0]
    name = str(row.get("name") or "").strip()
    if name:
        return name.split()[0]
    return "there"


def _prefs_allow_push(client_id: str) -> bool:
    """Respect the client's push + daily-nudge opt-outs (default on)."""
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_notification_preferences")
            .select("push_enabled, missed_day_nudge_enabled")
            .eq("client_id", client_id)
            .limit(1)
            .execute()
            .data
            or []
        )
    except Exception as exc:  # noqa: BLE001
        _LOG.warning("next-task prefs lookup failed client=%s: %s", client_id, exc)
        return True
    if not rows:
        return True
    row = rows[0]
    if row.get("push_enabled") is False:
        return False
    if row.get("missed_day_nudge_enabled") is False:
        return False
    return True


def list_next_task_candidates() -> List[NextTaskCandidate]:
    """Active coaching clients (app members) eligible for the daily nudge."""
    try:
        rows = fetch_all_rows(
            lambda: (
                get_coaching_supabase()
                .table("coaching_clients")
                .select("id, profile_id, coach_id, name, preferred_name, status")
                .eq("status", "active")
                .not_.is_("profile_id", "null")
            )
        )
    except Exception as exc:  # noqa: BLE001
        _LOG.warning("next-task audience query failed: %s", exc)
        return []

    candidates: List[NextTaskCandidate] = []
    seen_profiles: set[str] = set()
    for row in rows:
        profile_id = str(row.get("profile_id") or "").strip()
        client_id = str(row.get("id") or "").strip()
        if not profile_id or not client_id:
            continue
        # A profile may be a client of multiple coaches — one nudge per person.
        if profile_id in seen_profiles:
            continue
        if not _prefs_allow_push(client_id):
            continue
        seen_profiles.add(profile_id)
        candidates.append(
            NextTaskCandidate(
                client_id=client_id,
                profile_id=profile_id,
                coach_id=str(row.get("coach_id") or "").strip() or None,
                display_name=_first_name(row),
                timezone_name=get_profile_timezone(profile_id),
            )
        )
    return candidates


def build_next_task_copy(
    *, name: str, action: Mapping[str, Any]
) -> tuple[str, str]:
    """Push title/body for a resolved next action. Body reflects live state."""
    first = (name or "there").strip() or "there"
    key = str(action.get("key") or "")
    label = str(action.get("label") or "").strip()
    subtitle = str(action.get("subtitle") or "").strip()

    title = _TITLE_BY_KEY.get(key, _DEFAULT_TITLE)
    # Prefer the concrete subtitle ("Upper body · 5 sets", "Check-in due"),
    # falling back to the action label so the body is never empty.
    detail = subtitle or label or "Open FitFo to keep your plan moving."
    body = f"{first}, {detail}"
    return title, body


def _already_sent(*, user_id: str, kind: str) -> bool:
    try:
        return subscription_state.has_notification_log(
            user_id=user_id,
            kind=kind,
            subscription_state_id=None,
        )
    except Exception:  # noqa: BLE001
        return False


def _record_notification_log(
    *,
    user_id: str,
    kind: str,
    sent_payload: Dict[str, Any],
    expo_response: Optional[Dict[str, Any]] = None,
) -> None:
    try:
        subscription_state.insert_notification_log(
            user_id=user_id,
            kind=kind,
            subscription_state_id=None,
            sent_payload=sent_payload,
            expo_response=expo_response,
        )
    except Exception as exc:  # noqa: BLE001
        _LOG.warning("next-task notification_log failed user=%s: %s", user_id, exc)


def _resolve_next_action(candidate: NextTaskCandidate, today: date) -> Optional[Dict[str, Any]]:
    """The client's actionable next task for ``today`` (None = nothing to nudge)."""
    try:
        dashboard = coaching_daily_dashboard.get_daily_dashboard(
            candidate.profile_id,
            coach_id=candidate.coach_id,
            today=today,
        )
    except Exception as exc:  # noqa: BLE001
        _LOG.info("next-task dashboard failed profile=%s: %s", candidate.profile_id, exc)
        return None
    if not dashboard.get("available"):
        return None
    action = dashboard.get("next_action") or {}
    key = str(action.get("key") or "")
    if not key or key in SKIP_ACTION_KEYS:
        return None
    return dict(action)


def fire_next_task_reminders(
    *,
    now: Optional[datetime] = None,
    dry_run: bool = False,
    limit: Optional[int] = None,
) -> Dict[str, int]:
    """Send the daily next-task push to eligible clients.

    Returns ``{candidates, eligible, sent}`` counts. ``dry_run`` computes the
    eligible audience (including the next-action resolution) without sending or
    logging. ``limit`` caps how many clients we evaluate this run.
    """
    moment = now or _utc_now()
    candidates = list_next_task_candidates()
    if limit is not None:
        candidates = candidates[: max(0, limit)]

    eligible = 0
    sent = 0
    for candidate in candidates:
        if not is_local_daytime(moment=moment, timezone_name=candidate.timezone_name):
            continue

        local_day = user_activity.local_calendar_date(
            moment=moment,
            timezone_name=candidate.timezone_name,
        )
        kind = f"{KIND_PREFIX}{local_day.isoformat()}"
        if _already_sent(user_id=candidate.profile_id, kind=kind):
            continue

        action = _resolve_next_action(candidate, local_day)
        if action is None:
            continue
        eligible += 1

        if dry_run:
            continue

        tokens = list_expo_push_tokens_for_user_delivery(candidate.profile_id)
        if not tokens:
            # Log so we don't recompute this client's dashboard all day.
            _record_notification_log(
                user_id=candidate.profile_id,
                kind=kind,
                sent_payload={"skipped": "no_push_tokens"},
            )
            continue

        title, body = build_next_task_copy(name=candidate.display_name, action=action)
        data: Dict[str, Any] = {
            "type": "coaching_next_task",
            "kind": PUSH_DATA_KIND,
            "screen": "coaching",
            "nextActionKey": str(action.get("key") or ""),
        }
        expo_response = expo_push.send_push(
            expo_push_tokens=tokens,
            title=title,
            body=body,
            data=data,
            log_label=f"coaching-next-task:user_id={candidate.profile_id}",
        )
        _record_notification_log(
            user_id=candidate.profile_id,
            kind=kind,
            sent_payload={"title": title, "body": body, "data": data},
            expo_response=expo_response,
        )
        sent += 1

    if sent or dry_run:
        _LOG.info(
            "coaching_next_task tick: candidates=%s eligible=%s sent=%s dry_run=%s",
            len(candidates),
            eligible,
            sent,
            dry_run,
        )
    return {"candidates": len(candidates), "eligible": eligible, "sent": sent}
