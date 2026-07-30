from app.services.board_window import (
    BOARD_ALL_TIME_DAYS,
    BOARD_MAX_WINDOW_DAYS,
    is_board_all_time,
    normalize_board_days,
)


def test_normalize_board_days_all_time() -> None:
    assert normalize_board_days(BOARD_ALL_TIME_DAYS) == BOARD_MAX_WINDOW_DAYS
    assert is_board_all_time(0) is True
    assert is_board_all_time(30) is False


def test_normalize_board_days_clamps() -> None:
    assert normalize_board_days(7) == 7
    assert normalize_board_days(365) == 365
    assert normalize_board_days(50_000) == BOARD_MAX_WINDOW_DAYS
    assert normalize_board_days(None) == BOARD_MAX_WINDOW_DAYS
