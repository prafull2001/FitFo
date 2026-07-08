from datetime import datetime, timezone

from app.services.push_send_window import (
    SEND_WINDOW_END_HOUR,
    SEND_WINDOW_START_HOUR,
    is_local_daytime,
    local_hour,
    normalize_timezone_name,
)


def test_normalize_timezone_falls_back_to_utc() -> None:
    assert str(normalize_timezone_name(None)) == "UTC"
    assert str(normalize_timezone_name("Not/A/Timezone")) == "UTC"


def test_local_hour_respects_timezone() -> None:
    moment = datetime(2026, 7, 8, 2, 0, tzinfo=timezone.utc)
    assert local_hour(moment=moment, timezone_name="Europe/Vilnius") == 5


def test_is_local_daytime_window() -> None:
    midday = datetime(2026, 7, 8, 10, 30, tzinfo=timezone.utc)
    assert is_local_daytime(moment=midday, timezone_name="UTC") is True

    night = datetime(2026, 7, 8, 3, 0, tzinfo=timezone.utc)
    assert is_local_daytime(moment=night, timezone_name="UTC") is False

    edge = datetime(2026, 7, 8, SEND_WINDOW_END_HOUR, 0, tzinfo=timezone.utc)
    assert is_local_daytime(moment=edge, timezone_name="UTC") is False

    start = datetime(2026, 7, 8, SEND_WINDOW_START_HOUR, 0, tzinfo=timezone.utc)
    assert is_local_daytime(moment=start, timezone_name="UTC") is True
