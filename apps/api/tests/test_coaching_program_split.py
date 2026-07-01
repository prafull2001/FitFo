from __future__ import annotations

import unittest

from app.services import coaching_program_ai as ai


class RecommendTrainingSplitTests(unittest.TestCase):
    def test_four_day_muscle_intermediate_prefers_ppl_over_upper_lower(self):
        rec = ai.recommend_training_split(
            days_per_week=4,
            goal="muscle_gain",
            experience_level="intermediate",
        )
        self.assertEqual(rec.split, "push_pull_legs")
        self.assertEqual(rec.source, "recommended")

    def test_four_day_beginner_prefers_full_body(self):
        rec = ai.recommend_training_split(
            days_per_week=4,
            goal="muscle_gain",
            experience_level="beginner",
        )
        self.assertEqual(rec.split, "full_body")

    def test_four_day_strength_keeps_upper_lower(self):
        rec = ai.recommend_training_split(
            days_per_week=4,
            goal="strength",
            experience_level="intermediate",
        )
        self.assertEqual(rec.split, "upper_lower")

    def test_three_day_general_full_body(self):
        rec = ai.recommend_training_split(
            days_per_week=3,
            goal="general",
            experience_level="intermediate",
        )
        self.assertEqual(rec.split, "full_body")

    def test_six_day_ppl(self):
        rec = ai.recommend_training_split(
            days_per_week=6,
            goal="muscle_gain",
            experience_level="advanced",
        )
        self.assertEqual(rec.split, "push_pull_legs")

    def test_client_onboarding_overrides_heuristic(self):
        rec = ai.recommend_training_split(
            days_per_week=4,
            goal="muscle_gain",
            experience_level="intermediate",
            client_training_split="bro_split",
        )
        self.assertEqual(rec.split, "body_part")
        self.assertEqual(rec.source, "client")

    def test_coach_explicit_split_wins(self):
        rec = ai.resolve_training_split(
            explicit="upper_lower",
            days_per_week=4,
            goal="muscle_gain",
            experience_level="intermediate",
        )
        self.assertEqual(rec.split, "upper_lower")
        self.assertEqual(rec.source, "coach")

    def test_build_user_prompt_includes_split_rationale(self):
        rec = ai.recommend_training_split(
            days_per_week=4,
            goal="muscle_gain",
            experience_level="intermediate",
        )
        prompt = ai.build_user_prompt(
            goal="muscle_gain",
            audience=None,
            experience_level="intermediate",
            days_per_week=4,
            weeks=6,
            split=rec.split,
            split_recommendation=rec,
            equipment="full_gym",
            session_length=None,
            coaching_style=None,
            extra_notes=None,
            program_name=None,
            client_context=None,
            candidates=[],
        )
        self.assertIn("TRAINING SPLIT:", prompt)
        self.assertIn("SPLIT RATIONALE:", prompt)
        self.assertIn("push_pull_legs", prompt)


if __name__ == "__main__":
    unittest.main()
