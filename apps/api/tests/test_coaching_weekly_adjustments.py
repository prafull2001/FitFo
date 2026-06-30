from __future__ import annotations

import unittest

from app.services import coaching_weekly_adjustments as wa


class WeeklyAdjustmentTests(unittest.TestCase):
    def test_increase_when_top_of_range_hit(self):
        logs = [{"exercise_id": "back_squat", "rep_range_top_hit": True, "all_sets_clean": True}]
        recs = wa.recommend_next_week_progressions(logs)
        self.assertEqual(recs[0]["action"], "increase_load")

    def test_hold_when_missed_two_sessions(self):
        logs = [{"exercise_id": "bb_bench_press", "missed_target_sessions": 2}]
        recs = wa.recommend_next_week_progressions(logs)
        self.assertEqual(recs[0]["action"], "hold")

    def test_reduce_load_when_stalled_three_sessions(self):
        logs = [{"exercise_id": "bb_bench_press", "missed_target_sessions": 3}]
        recs = wa.recommend_next_week_progressions(logs)
        self.assertEqual(recs[0]["action"], "reduce_load")

    def test_skipped_most_flagged_as_low_adherence(self):
        flags = wa.detect_flags({"workout_completion": "skipped_most"})
        self.assertTrue(any("adherence" in f for f in flags))

    def test_pain_flag_detected(self):
        flags = wa.detect_flags({"pain_this_week": ["shoulder"]})
        self.assertTrue(any("shoulder" in f for f in flags))

    def test_low_adherence_simplifies(self):
        adj = wa.build_weekly_adjustment(None, {}, [], {"workout_completion": "missed_2_plus"})
        self.assertTrue(adj.simplify)


if __name__ == "__main__":
    unittest.main()
