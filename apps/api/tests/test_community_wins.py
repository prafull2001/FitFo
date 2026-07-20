"""Unit tests for Community → Wins auto-detection (no DB)."""

from __future__ import annotations

import unittest

from app.services import community_wins as wins


def _set(weight, reps, *, unit="lb", completed=True, skipped=False):
    return {
        "loggedWeight": str(weight),
        "loggedReps": str(reps),
        "weightUnit": unit,
        "completed": completed,
        "skipped": skipped,
    }


def _workout(wid, title, exercises, **extra):
    row = {
        "id": wid,
        "title": title,
        "exercises": exercises,
    }
    row.update(extra)
    return row


class CommunityWinsDetectionTests(unittest.TestCase):
    def test_weight_pr_requires_prior_max(self):
        prior = [
            _workout(
                "w0",
                "Push",
                [{"name": "Bench Press", "sets": [_set(135, 5)]}],
            )
        ]
        prior_max = wins.prior_max_weight_by_exercise(prior)
        prs = wins.detect_weight_prs(
            [{"name": "Bench Press", "sets": [_set(155, 3)]}],
            prior_max,
        )
        self.assertEqual(len(prs), 1)
        self.assertEqual(prs[0]["exercise_name"], "Bench Press")
        self.assertGreater(prs[0]["weight_lbs"], 135)

        first_ever = wins.detect_weight_prs(
            [{"name": "Squat", "sets": [_set(225, 3)]}],
            prior_max,
        )
        self.assertEqual(first_ever, [])

    def test_volume_win_same_day_pattern(self):
        prior = [
            _workout(
                "w0",
                "Push Day",
                [
                    {
                        "name": "Bench",
                        "sets": [_set(100, 10), _set(100, 10)],
                    }
                ],
            )
        ]
        current = _workout(
            "w1",
            "Push Day",
            [
                {
                    "name": "Bench",
                    "sets": [_set(120, 10), _set(120, 10)],
                }
            ],
        )
        # prior volume 2000, current 2400 → +20%
        result = wins.detect_volume_win(current, prior)
        self.assertIsNotNone(result)
        self.assertIn("Volume PR", result["body"])

    def test_volume_win_ignores_small_deltas(self):
        prior = [
            _workout(
                "w0",
                "Legs",
                [{"name": "Squat", "sets": [_set(100, 10)]}],
            )
        ]
        current = _workout(
            "w1",
            "Legs",
            [{"name": "Squat", "sets": [_set(102, 10)]}],
        )
        self.assertIsNone(wins.detect_volume_win(current, prior))

    def test_comparison_key_from_title(self):
        self.assertEqual(
            wins.workout_comparison_key({"title": "Heavy Pull"}),
            "day:pull",
        )

    def test_workout_summary_includes_completed_workout_id(self):
        summary = wins._workout_summary(
            _workout("abc-123", "Push Day", []),
            streak_days=3,
            volume=1200,
            pr_chip="Bench 225 lb x 3",
        )
        self.assertEqual(summary["completed_workout_id"], "abc-123")
        self.assertEqual(summary["title"], "Push Day")
        self.assertEqual(summary["pr"], "Bench 225 lb x 3")

    def test_workout_summary_includes_lift_history(self):
        summary = wins._workout_summary(
            _workout(
                "abc-123",
                "Push Day",
                [
                    {
                        "name": "Bench Press",
                        "sets": [
                            _set(135, 8),
                            _set(185, 5),
                            _set(225, 3),
                            _set(135, 8, completed=False),
                        ],
                    },
                    {
                        "name": "Incline DB Press",
                        "sets": [_set(50, 10, unit="kg")],
                    },
                ],
            ),
            streak_days=0,
            volume=5000,
        )
        self.assertEqual(
            summary["lifts"],
            [
                {
                    "name": "Bench Press",
                    "sets": [
                        {"weight": 135, "unit": "lb", "reps": 8},
                        {"weight": 185, "unit": "lb", "reps": 5},
                        {"weight": 225, "unit": "lb", "reps": 3},
                    ],
                },
                {
                    "name": "Incline DB Press",
                    "sets": [{"weight": 50, "unit": "kg", "reps": 10}],
                },
            ],
        )

    def test_workout_summary_stores_pr_improvement_delta(self):
        summary = wins._workout_summary(
            _workout("abc-123", "Push Day", []),
            streak_days=0,
            volume=1200,
            pr_chip="Bench 225 lb x 3",
            featured_pr={
                "exercise_name": "Bench",
                "weight_lbs": 225.0,
                "prior_max_weight_lbs": 205.0,
            },
        )
        self.assertEqual(summary["pr_delta_lbs"], 20.0)
        self.assertEqual(summary["pr_prior_lbs"], 205.0)

    def test_best_improvement_pr_prefers_largest_jump(self):
        prs = [
            {
                "exercise_name": "Deadlift",
                "weight_lbs": 405.0,
                "prior_max_weight_lbs": 400.0,
            },
            {
                "exercise_name": "Calf Raise",
                "weight_lbs": 308.0,
                "prior_max_weight_lbs": 242.0,
            },
        ]
        best = wins._best_improvement_pr(prs)
        self.assertEqual(best["exercise_name"], "Calf Raise")


class CommunityFeedEnrichTests(unittest.TestCase):
    def test_enrich_pulls_workout_id_from_auto_win_seed(self):
        from app.services.community import _enrich_workout_summary

        pid = "11111111-1111-4111-8111-111111111111"
        wid = "22222222-2222-4222-8222-222222222222"
        out = _enrich_workout_summary(
            {"title": "Push"},
            seed_key=f"auto_win:{pid}:{wid}",
        )
        self.assertEqual(out["completed_workout_id"], wid)
        self.assertEqual(out["title"], "Push")

    def test_enrich_ignores_streak_seed(self):
        from app.services.community import _enrich_workout_summary

        pid = "11111111-1111-4111-8111-111111111111"
        out = _enrich_workout_summary(
            {"title": "Streak"},
            seed_key=f"auto_win:{pid}:streak:2026-07-17:7",
        )
        self.assertNotIn("completed_workout_id", out or {})


if __name__ == "__main__":
    unittest.main()
