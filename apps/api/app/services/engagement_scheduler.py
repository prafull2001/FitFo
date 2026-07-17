"""Server-driven re-engagement push notifications (onboarding drip + idle win-back).

Runs on a 30-minute APScheduler tick from notification_scheduler.start_scheduler().
Sends are idempotent via notification_log (user_id, kind, subscription_state_id=NULL).
"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Optional

from app.services import engagement_notifications, expo_push, subscription_state, user_activity
from app.services.engagement_notifications import (
    IDLE_MILESTONE_BUILDERS,
    IDLE_MILESTONE_WINDOWS,
    SIGNUP_MILESTONE_BUILDERS,
    SIGNUP_MILESTONE_WINDOWS,
    EngagementMessage,
)
from app.services.push_send_window import is_local_daytime
from app.services.supabase_db import (
    get_profile_timezone,
    list_expo_push_tokens_for_user_delivery,
    list_profile_ids_created_between,
    list_user_ids_with_push_tokens,
)

_LOG = logging.getLogger(__name__)

ENGAGEMENT_NOTIFICATION_KIND = "engagement"


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _signup_window(now: datetime, min_hours: float, max_hours: float) -> tuple[datetime, datetime]:
    """Profiles with age in [min_hours, max_hours) are eligible."""
    start = now - timedelta(hours=max_hours)
    end = now - timedelta(hours=min_hours)
    return start, end


def _idle_window(now: datetime, idle_days: int, window_hours: float) -> tuple[datetime, datetime]:
    """Last activity in [idle_days, idle_days + window/24) days ago."""
    min_hours = idle_days * 24
    max_hours = min_hours + window_hours
    start = now - timedelta(hours=max_hours)
    end = now - timedelta(hours=min_hours)
    return start, end


def _already_sent(*, user_id: str, kind: str) -> bool:
    try:
        return subscription_state.has_notification_log(
            user_id=user_id,
            kind=kind,
            subscription_state_id=None,
        )
    except Exception:
        return False


def _record_send(
    *,
    user_id: str,
    kind: str,
    sent_payload: Dict[str, Any],
    expo_response: Optional[Dict[str, Any]],
) -> None:
    try:
        subscription_state.insert_notification_log(
            user_id=user_id,
            kind=kind,
            subscription_state_id=None,
            sent_payload=sent_payload,
            expo_response=expo_response,
        )
    except Exception as exc:
        _LOG.warning("engagement: failed to write notification_log user=%s: %s", user_id, exc)


def _send_engagement_message(
    *,
    user_id: str,
    message: EngagementMessage,
    now: datetime,
) -> bool:
    if _already_sent(user_id=user_id, kind=message.kind):
        return False

    profile_tz = get_profile_timezone(user_id)
    if not is_local_daytime(moment=now, timezone_name=profile_tz):
        return False

    tokens = list_expo_push_tokens_for_user_delivery(user_id)
    if not tokens:
        _record_send(
            user_id=user_id,
            kind=message.kind,
            sent_payload={"skipped": "no_push_tokens"},
            expo_response=None,
        )
        return False

    data: Dict[str, Any] = {
        "kind": ENGAGEMENT_NOTIFICATION_KIND,
        "engagementKind": message.kind,
        "deepLink": message.deep_link,
        "screen": message.screen,
    }
    expo_response = expo_push.send_push(
        expo_push_tokens=tokens,
        title=message.title,
        body=message.body,
        data=data,
        log_label=f"engagement:{message.kind}:user_id={user_id}",
    )
    _record_send(
        user_id=user_id,
        kind=message.kind,
        sent_payload={
            "title": message.title,
            "body": message.body,
            "data": data,
        },
        expo_response=expo_response,
    )
    return True


def _fire_signup_milestone(
    *,
    kind: str,
    min_hours: float,
    max_hours: float,
    now: datetime,
) -> int:
    builder = SIGNUP_MILESTONE_BUILDERS.get(kind)
    if builder is None:
        return 0

    window_start, window_end = _signup_window(now, min_hours, max_hours)
    candidates = list_profile_ids_created_between(start=window_start, end=window_end)
    sent = 0
    for user_id in candidates:
        ctx = user_activity.build_engagement_context(user_id)
        message = builder(ctx)
        if _send_engagement_message(user_id=user_id, message=message, now=now):
            sent += 1
    return sent


def _fire_idle_milestone(
    *,
    kind: str,
    idle_days: int,
    window_hours: float,
    now: datetime,
) -> int:
    builder = IDLE_MILESTONE_BUILDERS.get(kind)
    if builder is None:
        return 0

    window_start, window_end = _idle_window(now, idle_days, window_hours)
    sent = 0
    for user_id in list_user_ids_with_push_tokens():
        if _already_sent(user_id=user_id, kind=kind):
            continue

        last_activity = user_activity.get_last_activity_at(user_id)
        if last_activity is None:
            continue
        if last_activity < window_start or last_activity >= window_end:
            continue

        ctx = user_activity.build_engagement_context(user_id)
        if ctx.saved_count <= 0 and ctx.completed_count <= 0:
            continue

        message = builder(ctx)
        if _send_engagement_message(user_id=user_id, message=message, now=now):
            sent += 1
    return sent


def fire_engagement_notifications() -> int:
    """Run all signup + idle engagement milestones. Returns total sends."""
    now = _utc_now()
    sent = 0

    for kind, min_hours, max_hours in SIGNUP_MILESTONE_WINDOWS:
        try:
            sent += _fire_signup_milestone(
                kind=kind,
                min_hours=min_hours,
                max_hours=max_hours,
                now=now,
            )
        except Exception as exc:
            _LOG.warning("engagement signup tick failed kind=%s: %s", kind, exc)

    for kind, idle_days, window_hours in IDLE_MILESTONE_WINDOWS:
        try:
            sent += _fire_idle_milestone(
                kind=kind,
                idle_days=idle_days,
                window_hours=window_hours,
                now=now,
            )
        except Exception as exc:
            _LOG.warning("engagement idle tick failed kind=%s: %s", kind, exc)

    if sent:
        _LOG.info("engagement tick: sent=%s", sent)
    return sent
