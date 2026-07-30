"""Shared trailing-window rules for the admin data board."""

from __future__ import annotations

# URL/query sentinel: `d=0` means "all time" in the admin board UI.
BOARD_ALL_TIME_DAYS = 0

# Upper bound passed to board RPCs (~27 years — effectively all product history).
BOARD_MAX_WINDOW_DAYS = 9999


def normalize_board_days(days: int | None) -> int:
    """Map UI days (including all-time) to an RPC-safe window length."""
    if days is None or int(days) == BOARD_ALL_TIME_DAYS:
        return BOARD_MAX_WINDOW_DAYS
    return max(1, min(int(days), BOARD_MAX_WINDOW_DAYS))


def is_board_all_time(days: int | None) -> bool:
    return days is not None and int(days) == BOARD_ALL_TIME_DAYS
