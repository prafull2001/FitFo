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
STREAK_RISK_START_HOUR = 18   # 18:00–20:59 local
STREAK_RISK_END_HOUR = 21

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


def is_local_streak_risk_window(*, moment: datetime, timezone_name: str | None) -> bool:
    """True during the evening local window used for the streak-at-risk push."""
    hour = local_hour(moment=moment, timezone_name=timezone_name)
    return STREAK_RISK_START_HOUR <= hour < STREAK_RISK_END_HOUR
