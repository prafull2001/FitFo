"""Tests for admin_user_streak helpers."""

from datetime import date

from app.services import admin_user_streak


def test_compute_active_streak_days_empty() -> None:
    today = date(2026, 3, 15)
    assert admin_user_streak.compute_active_streak_days(set(), today) == []


def test_compute_active_streak_days_broken() -> None:
    today = date(2026, 3, 15)
    days = {date(2026, 3, 10), date(2026, 3, 11)}
    assert admin_user_streak.compute_active_streak_days(days, today) == []


def test_compute_active_streak_days_active_through_yesterday() -> None:
    today = date(2026, 3, 15)
    days = {date(2026, 3, 13), date(2026, 3, 14)}
    assert admin_user_streak.compute_active_streak_days(days, today) == [
        date(2026, 3, 13),
        date(2026, 3, 14),
    ]


def test_compute_active_streak_days_includes_today() -> None:
    today = date(2026, 3, 15)
    days = {date(2026, 3, 14), date(2026, 3, 15)}
    assert admin_user_streak.compute_active_streak_days(days, today) == [
        date(2026, 3, 14),
        date(2026, 3, 15),
    ]


def test_dates_for_target_streak() -> None:
    end = date(2026, 3, 15)
    assert admin_user_streak.dates_for_target_streak(end, 3) == [
        date(2026, 3, 13),
        date(2026, 3, 14),
        date(2026, 3, 15),
    ]
