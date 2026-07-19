"""Unit tests for the FitFo Score engine (app/services/fitfo_score.py)."""

from datetime import date

from app.services.fitfo_score import (
    WEEK_MAX_POINTS,
    WeekFacts,
    clamp_target_days,
    score_weeks,
    week_start_for,
)

# A Monday, so the "current week" bucket is unambiguous in tests.
TODAY = date(2026, 7, 6)


def week(offset_weeks_ago: int) -> date:
    """Monday of N weeks before the current week."""
    from datetime import timedelta

    return week_start_for(TODAY) - timedelta(weeks=offset_weeks_ago)


def facts(offset_weeks_ago: int, workout_days: int, effort_days: int = 0, body_logs: int = 0) -> WeekFacts:
    return WeekFacts(
        week_start=week(offset_weeks_ago),
        workout_days=workout_days,
        effort_days=effort_days,
        body_logs=body_logs,
    )


def test_plan_adherence_is_relative_to_own_target():
    """3/3 on a 3-day plan scores the same plan points as 6/6 on a 6-day plan."""
    three_day = score_weeks(
        [facts(1, 3, effort_days=3)], target_days_per_week=3, today=TODAY
    )
    six_day = score_weeks(
        [facts(1, 6, effort_days=6)], target_days_per_week=6, today=TODAY
    )
    assert three_day["score"] == six_day["score"]
    assert three_day["recent_weeks"][0]["plan_points"] == 70
    assert six_day["recent_weeks"][0]["plan_points"] == 70


def test_partial_week_scores_proportionally():
    result = score_weeks([facts(1, 2)], target_days_per_week=4, today=TODAY)
    scored = result["recent_weeks"][0]
    assert scored["plan_points"] == 35  # 70 * 2/4
    assert scored["hit_target"] is False
    assert scored["consistency_points"] == 0


def test_extra_days_beyond_target_are_capped():
    result = score_weeks([facts(1, 7)], target_days_per_week=3, today=TODAY)
    assert result["recent_weeks"][0]["plan_points"] == 70


def test_consistency_bonus_ramps_and_caps():
    weeks = [facts(n, 3, effort_days=3) for n in range(6, 0, -1)]
    result = score_weeks(weeks, target_days_per_week=3, today=TODAY)
    bonuses = [w["consistency_points"] for w in result["recent_weeks"]]
    assert bonuses == [5, 10, 15, 20, 20, 20]
    assert result["consistency_run_weeks"] == 6


def test_missed_week_adds_zero_and_resets_consistency():
    weeks = [
        facts(4, 3, effort_days=3),
        facts(3, 3, effort_days=3),
        # week 2 ago missing entirely
        facts(1, 3, effort_days=3),
    ]
    result = score_weeks(weeks, target_days_per_week=3, today=TODAY)
    scored = result["recent_weeks"]
    assert len(scored) == 4  # gap week is materialized
    gap = scored[2]
    assert gap["workout_days"] == 0
    assert gap["points"] == 0
    # consistency restarts at 5 after the gap
    assert scored[3]["consistency_points"] == 5
    assert result["weeks_hit"] == 3


def test_effort_points_reward_logged_sets_and_body_logs():
    no_effort = score_weeks([facts(1, 3)], target_days_per_week=3, today=TODAY)
    assert no_effort["recent_weeks"][0]["effort_points"] == 0

    half_logged = score_weeks(
        [facts(1, 4, effort_days=2)], target_days_per_week=4, today=TODAY
    )
    assert half_logged["recent_weeks"][0]["effort_points"] == 4  # 8 * 2/4

    full = score_weeks(
        [facts(1, 3, effort_days=3, body_logs=1)], target_days_per_week=3, today=TODAY
    )
    assert full["recent_weeks"][0]["effort_points"] == 10


def test_perfect_first_week_totals():
    result = score_weeks(
        [facts(1, 3, effort_days=3, body_logs=1)], target_days_per_week=3, today=TODAY
    )
    # 70 plan + 5 consistency (first hit week) + 10 effort
    assert result["score"] == 85
    assert result["best_week_points"] == 85
    assert WEEK_MAX_POINTS == 100


def test_current_week_counts_toward_score():
    weeks = [facts(1, 3, effort_days=3), facts(0, 2, effort_days=2)]
    result = score_weeks(weeks, target_days_per_week=3, today=TODAY)
    assert result["weeks_scored"] == 2
    current = result["current_week"]
    assert current["workout_days"] == 2
    assert current["projected_points"] > 0
    closed_only = score_weeks(
        [facts(1, 3, effort_days=3)], target_days_per_week=3, today=TODAY
    )
    assert result["score"] == closed_only["score"] + current["projected_points"]


def test_first_week_in_progress_earns_score():
    """Brand-new users should see score move as soon as they log this week."""
    result = score_weeks(
        [facts(0, 1, effort_days=1)], target_days_per_week=3, today=TODAY
    )
    assert result["score"] > 0
    assert result["score"] == result["current_week"]["projected_points"]


def test_score_is_monotonic_as_history_grows():
    base_weeks = [facts(2, 3, effort_days=3)]
    more_weeks = base_weeks + [facts(1, 1)]
    base = score_weeks(base_weeks, target_days_per_week=3, today=TODAY)
    more = score_weeks(more_weeks, target_days_per_week=3, today=TODAY)
    assert more["score"] >= base["score"]


def test_no_history_scores_zero():
    result = score_weeks([], target_days_per_week=3, today=TODAY)
    assert result["score"] == 0
    assert result["weeks_scored"] == 0
    assert result["current_week"]["workout_days"] == 0


def test_clamp_target_days():
    assert clamp_target_days(None) == 3
    assert clamp_target_days("nope") == 3
    assert clamp_target_days(0) == 1
    assert clamp_target_days(9) == 7
    assert clamp_target_days(5) == 5


def test_week_start_is_monday():
    assert week_start_for(date(2026, 7, 8)).weekday() == 0  # Wednesday → Monday
    assert week_start_for(date(2026, 7, 6)) == date(2026, 7, 6)  # Monday → itself
