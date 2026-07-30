"""Local-time send windows for server-driven push notifications."""

from __future__ import annotations

from datetime import datetime, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

# Inclusive start, exclusive end — 10:00–19:59 local.
SEND_WINDOW_START_HOUR = 10
SEND_WINDOW_END_HOUR = 20

# Evening window for "haven't logged today's workout" SMS (MyFitnessPal-style).
MISSED_DAY_SMS_START_HOUR = 17
MISSED_DAY_SMS_END_HOUR = 21

# Evening window for the "your streak is at risk" loss-aversion push.
# Members with a known habitual training hour get a personal start instead
# (see personal_streak_risk_start_hour); this fixed window is the fallback.
STREAK_RISK_START_HOUR = 18   # 18:00–20:59 local
STREAK_RISK_END_HOUR = 21

# Personal streak-risk starts are clamped so nobody is pinged before their
# morning or so late the last-call window disappears entirely.
STREAK_RISK_PERSONAL_MIN_START_HOUR = 9
STREAK_RISK_PERSONAL_MAX_START_HOUR = 20
# Grace after the usual hour: "you normally trained by now" not "right now".
STREAK_RISK_PERSONAL_GRACE_HOURS = 2

_FALLBACK_TZ = ZoneInfo("UTC")


def normalize_timezone_name(timezone_name: str | None) -> ZoneInfo:
    raw = (timezone_name or "").strip()
    if not raw:
        return _FALLBACK_TZ
    try:
        return ZoneInfo(raw)
    except (ZoneInfoNotFoundError, KeyError):
        return _FALLBACK_TZ


def local_hour(*, moment: datetime, timezone_name: str | None) -> int:
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=timezone.utc)
    tz = normalize_timezone_name(timezone_name)
    return moment.astimezone(tz).hour


def is_local_daytime(*, moment: datetime, timezone_name: str | None) -> bool:
    hour = local_hour(moment=moment, timezone_name=timezone_name)
    return SEND_WINDOW_START_HOUR <= hour < SEND_WINDOW_END_HOUR


def is_local_missed_day_sms_window(*, moment: datetime, timezone_name: str | None) -> bool:
    """True during the evening local window used for missed-workout texts."""
    hour = local_hour(moment=moment, timezone_name=timezone_name)
    return MISSED_DAY_SMS_START_HOUR <= hour < MISSED_DAY_SMS_END_HOUR


def is_local_streak_risk_window(
    *,
    moment: datetime,
    timezone_name: str | None,
    habitual_hour: int | None = None,
) -> bool:
    """True inside the local window for the streak-at-risk push.

    With a known ``habitual_hour`` the window opens shortly after the member's
    usual training time (a morning lifter who hasn't trained by 09:00 hears
    about it then, not at 18:00); without one it falls back to the fixed
    evening window. The end stays STREAK_RISK_END_HOUR either way — dedupe by
    local date means only one push fires inside however wide the window is.
    """
    hour = local_hour(moment=moment, timezone_name=timezone_name)
    start = (
        personal_streak_risk_start_hour(habitual_hour)
        if habitual_hour is not None
        else STREAK_RISK_START_HOUR
    )
    return start <= hour < STREAK_RISK_END_HOUR


def personal_streak_risk_start_hour(habitual_hour: int) -> int:
    """Local hour a member's personal streak-risk window opens."""
    return max(
        STREAK_RISK_PERSONAL_MIN_START_HOUR,
        min(
            habitual_hour + STREAK_RISK_PERSONAL_GRACE_HOURS,
            STREAK_RISK_PERSONAL_MAX_START_HOUR,
        ),
    )
