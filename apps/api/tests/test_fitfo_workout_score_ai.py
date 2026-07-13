"""Tests for AI-personalized FitFo workout score calibration."""

from app.services.fitfo_workout_score_ai import (
    SessionQualityMetrics,
    build_session_quality_metrics,
    calibrate_fitfo_score,
)


def _exercise(sets: list[dict]) -> dict:
    return {"name": "Squat", "sets": sets}


def test_calibrate_keeps_typical_sessions_in_seventies_to_nineties() -> None:
    metrics = SessionQualityMetrics(
        quality_index=0.72,
        atrocious=False,
        pr_count=1,
        profile_alignment_bonus=1.5,
        completion_rate=0.92,
    )
    score = calibrate_fitfo_score(58.0, metrics)
    assert 75 <= score <= 92


def test_calibrate_never_drops_below_forty_unless_atrocious() -> None:
    metrics = SessionQualityMetrics(
        quality_index=0.15,
        atrocious=False,
        pr_count=0,
        profile_alignment_bonus=0.0,
        completion_rate=0.55,
    )
    score = calibrate_fitfo_score(25.0, metrics)
    assert score >= 40


def test_atrocious_session_can_score_below_forty() -> None:
    metrics = SessionQualityMetrics(
        quality_index=0.1,
        atrocious=True,
        pr_count=0,
        profile_alignment_bonus=0.0,
        completion_rate=0.0,
    )
    score = calibrate_fitfo_score(10.0, metrics)
    assert score < 40


def test_build_session_quality_marks_empty_sessions_atrocious() -> None:
    metrics = build_session_quality_metrics(
        exercises=[_exercise([{"completed": False, "skipped": True}])],
        duration_sec=300,
    )
    assert metrics.atrocious is True


def test_strong_session_beats_weak_session_after_calibration() -> None:
    strong = build_session_quality_metrics(
        exercises=[
            _exercise(
                [
                    {
                        "completed": True,
                        "loggedWeight": "185",
                        "loggedReps": "5",
                        "rir": "2",
                    },
                    {
                        "completed": True,
                        "loggedWeight": "185",
                        "loggedReps": "5",
                        "rir": "2",
                    },
                    {
                        "completed": True,
                        "loggedWeight": "185",
                        "loggedReps": "5",
                        "rir": "1",
                    },
                ]
            )
        ],
        duration_sec=50 * 60,
        prior_tonnage=2000,
        pr_count=1,
        goals=["build_muscle"],
        experience_level="intermediate",
    )
    weak = build_session_quality_metrics(
        exercises=[_exercise([{"completed": False, "skipped": True}])],
        duration_sec=8 * 60,
    )
    strong_score = calibrate_fitfo_score(70.0, strong)
    weak_score = calibrate_fitfo_score(70.0, weak)
    assert strong_score > weak_score
