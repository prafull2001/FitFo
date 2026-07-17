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


if __name__ == "__main__":
    unittest.main()
