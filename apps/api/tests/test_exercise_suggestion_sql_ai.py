"""Tests for exercise suggestion SQL AI autofill."""

import unittest

from app.services import exercise_suggestion_sql_ai as ai


class ExerciseSuggestionSqlAiTests(unittest.TestCase):
    def test_derive_fallback_fields_from_structured_submission(self) -> None:
        fields = ai.derive_fallback_fields(
            {
                "name": "JM Press",
                "coarse_group": "arms",
                "primary_muscles": ["triceps", "chest"],
                "secondary_muscles": ["shoulders"],
                "equipment": ["barbell", "bench"],
                "movement": "compound",
                "unilateral": False,
                "default_sets": 3,
                "default_reps": 10,
                "default_rest_sec": 90,
                "step_instructions": "1. Lie on bench\n2. Lower to forehead",
                "benefits": "Targets triceps",
                "common_mistakes": "Elbows flare",
                "about": "Westside classic",
            }
        )
        self.assertEqual(fields["exerciseId"], "jm_press")
        self.assertEqual(fields["coarseGroup"], "arms")
        self.assertIn("triceps", fields["primaryMuscles"])
        self.assertTrue(fields["stepInstructionsJson"].startswith("[{"))
        self.assertEqual(fields["unilateral"], "false")

    def test_normalize_ai_fields_overlays_model_output(self) -> None:
        fallback = ai.derive_fallback_fields({"name": "Incline Dumbbell Press"})
        merged = ai._normalize_ai_fields(
            {
                "exerciseId": "incline_dumbbell_press",
                "coarseGroup": "chest",
                "primaryMuscles": "chest, shoulders",
                "equipment": "dumbbell, bench",
                "movement": "compound",
                "defaultSets": "3",
                "defaultReps": "10",
                "defaultRestSec": "90",
                "defaultDurationSec": "null",
                "unilateral": "false",
                "stepInstructionsJson": '[{"step":1,"text":"Press up."}]',
                "movementPattern": "horizontal_push",
                "primaryMuscleGroup": "chest",
                "about": "NONE",
            },
            fallback=fallback,
            suggestion={"name": "Incline Dumbbell Press"},
        )
        self.assertEqual(merged["movementPattern"], "horizontal_push")
        self.assertEqual(merged["primaryMuscleGroup"], "chest")


if __name__ == "__main__":
    unittest.main()
