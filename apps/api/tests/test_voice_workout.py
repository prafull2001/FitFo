from __future__ import annotations

import unittest

from app.services import voice_workout as vw


def _exercise(requested, *, matched_id=None, sets=3, reps="10", rest=90, notes=None):
    return {
        "requestedName": requested,
        "matchedExerciseId": matched_id,
        "matchedExerciseName": None,
        "sets": sets,
        "reps": reps,
        "restSeconds": rest,
        "notes": notes,
    }


def _llm(**overrides):
    base = {
        "intent": "create_full_workout",
        "title": "Chest & Triceps",
        "durationMinutes": 45,
        "difficulty": "beginner",
        "muscleGroups": ["chest", "arms"],
        "equipment": ["dumbbells", "bench"],
        "exercises": [_exercise("Dumbbell Bench Press", matched_id="db_bench_press")],
        "missingInfo": [],
        "warnings": [],
        "confidence": 0.9,
    }
    base.update(overrides)
    return base


class RepsParsingTests(unittest.TestCase):
    def test_range_midpoint(self) -> None:
        self.assertEqual(vw.parse_reps("8-12", 10), 10)

    def test_single_number(self) -> None:
        self.assertEqual(vw.parse_reps("15", 10), 15)
        self.assertEqual(vw.parse_reps(8, 10), 8)

    def test_non_numeric_uses_default(self) -> None:
        self.assertEqual(vw.parse_reps("amrap", 12), 12)
        self.assertEqual(vw.parse_reps(None, 12), 12)

    def test_clamped_to_sane_range(self) -> None:
        self.assertEqual(vw.parse_reps("500", 10), vw.MAX_REPS)
        self.assertEqual(vw.parse_reps("0", 10), vw.MIN_REPS)


class ConfidenceGateTests(unittest.TestCase):
    def test_low_confidence_asks_followup(self) -> None:
        result = vw.assemble_draft(
            _llm(confidence=0.5), transcript="make me a workout", source="create_modal"
        )
        self.assertFalse(result.success)
        self.assertEqual(result.reason, "low_confidence")
        self.assertIsNone(result.plan)

    def test_unclear_intent_returns_missing_info_question(self) -> None:
        result = vw.assemble_draft(
            _llm(intent="unclear", confidence=0.2, missingInfo=["Strength or hypertrophy?"]),
            transcript="make me a workout",
            source="create_modal",
        )
        self.assertFalse(result.success)
        self.assertEqual(result.reason, "missing_info")
        self.assertEqual(result.message, "Strength or hypertrophy?")


class CreateDraftTests(unittest.TestCase):
    def test_builds_native_plan(self) -> None:
        result = vw.assemble_draft(_llm(), transcript="t", source="create_modal")
        self.assertTrue(result.success)
        assert result.plan is not None
        self.assertEqual(result.plan["title"], "Chest & Triceps")
        ex = result.plan["blocks"][0]["exercises"][0]
        self.assertEqual(ex["name"], "Dumbbell Bench Press")
        self.assertEqual(ex["reps"], 10)  # collapsed from string
        self.assertIn("chest", result.plan["muscle_groups"])
        # reps stored as int, native WorkoutExercise shape
        self.assertEqual(set(ex.keys()), {"name", "sets", "reps", "duration_sec", "rest_sec", "notes"})

    def test_clamps_sets_and_rest(self) -> None:
        result = vw.assemble_draft(
            _llm(exercises=[_exercise("Dumbbell Bench Press", matched_id="db_bench_press", sets=12, rest=600)]),
            transcript="t",
            source="create_modal",
        )
        ex = result.plan["blocks"][0]["exercises"][0]
        self.assertEqual(ex["sets"], vw.MAX_SETS)
        self.assertEqual(ex["rest_sec"], vw.MAX_REST)

    def test_unknown_exercise_dropped_with_warning(self) -> None:
        result = vw.assemble_draft(
            _llm(exercises=[
                _exercise("Dumbbell Bench Press", matched_id="db_bench_press"),
                _exercise("Quantum Flux Press", matched_id="not_real"),
            ]),
            transcript="t",
            source="create_modal",
        )
        self.assertTrue(result.success)
        names = [e["name"] for e in result.plan["blocks"][0]["exercises"]]
        self.assertEqual(names, ["Dumbbell Bench Press"])
        self.assertTrue(any("Quantum Flux Press" in w for w in result.warnings))

    def test_all_exercises_unknown_returns_missing_info(self) -> None:
        result = vw.assemble_draft(
            _llm(exercises=[_exercise("Quantum Flux Press", matched_id="not_real")]),
            transcript="t",
            source="create_modal",
        )
        self.assertFalse(result.success)
        self.assertEqual(result.reason, "missing_info")

    def test_duplicate_exercises_removed(self) -> None:
        result = vw.assemble_draft(
            _llm(exercises=[
                _exercise("Dumbbell Bench Press", matched_id="db_bench_press"),
                _exercise("dumbbell press", matched_id="db_bench_press"),
            ]),
            transcript="t",
            source="create_modal",
        )
        exs = result.plan["blocks"][0]["exercises"]
        self.assertEqual(len(exs), 1)
        self.assertTrue(any("duplicate" in w.lower() for w in result.warnings))

    def test_unmatched_id_falls_back_to_name(self) -> None:
        # No id, but the requested name resolves via fuzzy match.
        result = vw.assemble_draft(
            _llm(exercises=[_exercise("incline db press")]),
            transcript="t",
            source="create_modal",
        )
        self.assertTrue(result.success)
        self.assertEqual(result.plan["blocks"][0]["exercises"][0]["name"], "Incline Dumbbell Press")


class MergeTests(unittest.TestCase):
    def _existing(self):
        return {
            "title": "Custom Routine Draft",
            "workout_type": "strength",
            "muscle_groups": ["chest"],
            "equipment": ["barbell"],
            "blocks": [
                {"name": None, "exercises": [
                    {"name": "Barbell Bench Press", "sets": 4, "reps": 8,
                     "duration_sec": None, "rest_sec": 120, "notes": None},
                ]},
            ],
            "notes": None,
        }

    def test_add_exercises_appends_to_existing(self) -> None:
        result = vw.assemble_draft(
            _llm(intent="add_exercises", title=None,
                 exercises=[_exercise("Tricep Pushdown", matched_id="tricep_pushdown")]),
            transcript="add tricep pushdowns",
            source="manual_workout_page",
            existing_plan=self._existing(),
        )
        self.assertTrue(result.success)
        names = [e["name"] for e in result.plan["blocks"][0]["exercises"]]
        self.assertIn("Barbell Bench Press", names)
        self.assertIn("Tricep Pushdown", names)

    def test_modify_updates_matching_exercise_in_place(self) -> None:
        result = vw.assemble_draft(
            _llm(intent="modify_existing_workout", title=None,
                 exercises=[_exercise("Barbell Bench Press", matched_id="bb_bench_press", sets=5, reps="5")]),
            transcript="make bench 5 by 5",
            source="manual_workout_page",
            existing_plan=self._existing(),
        )
        self.assertTrue(result.success)
        exs = result.plan["blocks"][0]["exercises"]
        self.assertEqual(len(exs), 1)  # not duplicated
        self.assertEqual(exs[0]["sets"], 5)
        self.assertEqual(exs[0]["reps"], 5)

    def test_empty_existing_plan_treated_as_create(self) -> None:
        empty = {"title": "Custom Routine Draft", "blocks": [{"name": None, "exercises": []}]}
        result = vw.assemble_draft(
            _llm(intent="add_exercises", title="Chest Day",
                 exercises=[_exercise("Push-Up", matched_id="push_up")]),
            transcript="chest workout",
            source="manual_workout_page",
            existing_plan=empty,
        )
        self.assertTrue(result.success)
        self.assertEqual(len(result.plan["blocks"][0]["exercises"]), 1)


class MetadataTests(unittest.TestCase):
    def test_difficulty_falls_back_to_profile_level(self) -> None:
        result = vw.assemble_draft(
            _llm(difficulty=None), transcript="t", source="create_modal",
            default_difficulty="intermediate",
        )
        self.assertEqual(result.difficulty, "intermediate")

    def test_duration_estimate_present(self) -> None:
        result = vw.assemble_draft(_llm(), transcript="t", source="create_modal")
        self.assertIsInstance(result.estimated_duration_minutes, int)
        self.assertGreater(result.estimated_duration_minutes, 0)

    def test_duration_estimate_accounts_for_sets_reps_and_rest(self) -> None:
        result = vw.assemble_draft(
            _llm(
                exercises=[
                    _exercise("Squat", matched_id="squat", sets=4),
                    _exercise("RDL", matched_id="rdl", sets=3),
                    _exercise("Calf Raise", matched_id="calf_raise", sets=2),
                ],
            ),
            transcript="t",
            source="create_modal",
        )
        # Each set is reps×3.5s work + 90s rest, plus 45s setup per exercise.
        # Squat 545 + RDL 420 + Calf 295 = 1260s → round(1260/60) = 21 min.
        self.assertEqual(result.estimated_duration_minutes, 21)

    def test_duration_mismatch_warns(self) -> None:
        result = vw.assemble_draft(
            _llm(durationMinutes=120,
                 exercises=[_exercise("Push-Up", matched_id="push_up", sets=2, rest=30)]),
            transcript="t", source="create_modal",
        )
        self.assertTrue(any("min" in w for w in result.warnings))


if __name__ == "__main__":
    unittest.main()
