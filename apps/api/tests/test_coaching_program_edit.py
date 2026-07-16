"""Unit tests for the pure parts of the AI program-edit layer.

These cover the deterministic logic that does NOT hit the network: the structural
diff, edited-weeks assembly/validation, client-constraint extraction, and the
safety-warning checks. The LLM orchestration (`edit_program_with_instruction`)
is exercised separately with the network call mocked.
"""

from __future__ import annotations

import unittest

from app.services import coaching_program_ai as ai


class ComputeWeeksDiffTests(unittest.TestCase):
    def test_detects_added_changed_and_removed_exercises(self):
        before = [
            {
                "week": 1,
                "label": "Week 1",
                "workouts": [
                    {
                        "day": 1,
                        "name": "Lower A",
                        "exercises": [
                            {"name": "Leg Press", "sets": "3", "reps": "12"},
                            {"name": "Leg Curl", "sets": "3", "reps": "12"},
                        ],
                    }
                ],
            }
        ]
        after = [
            {
                "week": 1,
                "label": "Week 1",
                "workouts": [
                    {
                        "day": 1,
                        "name": "Lower A",
                        "exercises": [
                            {"name": "Barbell Squat", "sets": "4", "reps": "3-5"},
                            {"name": "Leg Press", "sets": "3", "reps": "15"},
                        ],
                    }
                ],
            }
        ]
        diff = ai.compute_weeks_diff(before, after)
        changes = " | ".join(d["change"] for d in diff)
        self.assertIn("Added Barbell Squat 4x3-5", changes)
        self.assertIn("Changed Leg Press", changes)
        self.assertIn("Removed Leg Curl", changes)
        self.assertTrue(all(d["week"] == 1 for d in diff))

    def test_no_changes_yields_empty_diff(self):
        weeks = [
            {
                "week": 1,
                "label": "Week 1",
                "workouts": [
                    {"day": 1, "name": "Push", "exercises": [{"name": "Bench Press", "sets": "3", "reps": "8"}]}
                ],
            }
        ]
        self.assertEqual(ai.compute_weeks_diff(weeks, weeks), [])


class AssembleEditedWeeksTests(unittest.TestCase):
    def test_resolves_catalog_ids_and_clamps_sets(self):
        raw = [
            {
                "week": 1,
                "label": "Week 1",
                "workouts": [
                    {
                        "name": "Lower",
                        "exercises": [
                            {"exerciseId": "barbell_squat", "name": "Barbell Squat", "sets": 99, "reps": "5"},
                        ],
                    }
                ],
            }
        ]
        weeks, dropped = ai.assemble_edited_weeks(raw)
        self.assertEqual(len(weeks), 1)
        ex = weeks[0]["workouts"][0]["exercises"][0]
        self.assertEqual(int(ex["sets"]), ai.MAX_SETS)  # clamped
        self.assertEqual(dropped, 0)

    def test_dedupes_same_exercise_in_a_day(self):
        raw = [
            {
                "week": 1,
                "label": "Week 1",
                "workouts": [
                    {
                        "name": "Push",
                        "exercises": [
                            {"name": "Bench Press", "sets": "3", "reps": "8"},
                            {"name": "Bench Press", "sets": "3", "reps": "10"},
                        ],
                    }
                ],
            }
        ]
        weeks, _ = ai.assemble_edited_weeks(raw)
        self.assertEqual(len(weeks[0]["workouts"][0]["exercises"]), 1)

    def test_empty_raises(self):
        with self.assertRaises(ai.ProgramGenerationError):
            ai.assemble_edited_weeks([])


class ConstraintWarningsTests(unittest.TestCase):
    def _week_with(self, exercises):
        return [{"week": 1, "label": "Week 1", "workouts": [{"day": 1, "name": "Lower A", "exercises": exercises}]}]

    def test_knee_pain_flags_heavy_squat(self):
        weeks = self._week_with([{"name": "Barbell Squat", "sets": "4", "reps": "3-5"}])
        warnings = ai.constraint_warnings(weeks, {"name": "Sam", "injuries": "nagging knee pain"})
        self.assertTrue(any("knee" in w.lower() for w in warnings))

    def test_low_back_pain_flags_heavy_deadlift(self):
        weeks = self._week_with([{"name": "Barbell Deadlift", "sets": "3", "reps": "5"}])
        warnings = ai.constraint_warnings(weeks, {"injuries": "chronic lower back pain"})
        self.assertTrue(any("low-back" in w.lower() or "low back" in w.lower() for w in warnings))

    def test_unavailable_equipment_warns(self):
        weeks = self._week_with([{"name": "Leg Press", "sets": "3", "reps": "12"}])
        warnings = ai.constraint_warnings(weeks, {"equipment": ["dumbbell", "bench"]})
        self.assertTrue(any("equipment" in w.lower() for w in warnings))

    def test_exceeding_days_per_week_warns(self):
        weeks = [
            {
                "week": 1,
                "label": "Week 1",
                "workouts": [
                    {"day": i, "name": f"Day {i}", "exercises": []} for i in range(1, 5)
                ],
            }
        ]
        warnings = ai.constraint_warnings(weeks, {"days_per_week": 3})
        self.assertTrue(any("days/week" in w for w in warnings))

    def test_avoid_list_warns(self):
        weeks = self._week_with([{"name": "Barbell Deadlift", "sets": "3", "reps": "8"}])
        warnings = ai.constraint_warnings(weeks, {"avoid_exercises": ["Barbell Deadlift"]})
        self.assertTrue(any("avoid" in w.lower() for w in warnings))

    def test_clean_program_has_no_warnings(self):
        weeks = self._week_with([{"name": "Dumbbell Bench Press", "sets": "3", "reps": "10"}])
        warnings = ai.constraint_warnings(weeks, {"equipment": ["dumbbell", "bench"], "days_per_week": 4})
        self.assertEqual(warnings, [])


class ExtractClientConstraintsTests(unittest.TestCase):
    def test_pulls_injuries_equipment_days_and_avoid(self):
        deep = {
            "client": {"preferred_name": "Alex"},
            "intake": {
                "primary_goal": "hypertrophy",
                "experience_level": "beginner",
                "sessions_per_week": 4,
                "equipment": ["dumbbell", "barbell"],
                "injuries": "left knee pain",
                "extra": {"avoid_exercises": ["Box Jump"]},
            },
        }
        c = ai.extract_client_constraints(deep)
        self.assertEqual(c["name"], "Alex")
        self.assertEqual(c["days_per_week"], 4)
        self.assertEqual(c["experience_level"], "beginner")
        self.assertIn("dumbbell", c["equipment"])
        self.assertIn("knee", (c["injuries"] or "").lower())
        self.assertIn("Box Jump", c["avoid_exercises"])

    def test_empty_input_is_safe(self):
        self.assertEqual(ai.extract_client_constraints(None), {})


class RepShiftDeterministicTests(unittest.TestCase):
    def test_parse_lower_reps_by_n(self):
        text = (
            "lower the reps on each. just lower the reps by 4. "
            "so if its 10-12 should be 6-8."
        )
        self.assertEqual(ai.parse_rep_shift_instruction(text), -4)

    def test_parse_increase_reps_by_n(self):
        self.assertEqual(ai.parse_rep_shift_instruction("increase the reps by 2"), 2)

    def test_parse_rejects_structural_edits(self):
        self.assertIsNone(
            ai.parse_rep_shift_instruction("lower the reps by 4 and swap bench for incline")
        )

    def test_shift_rep_scheme(self):
        self.assertEqual(ai.shift_rep_scheme("10-12", -4), "6-8")
        self.assertEqual(ai.shift_rep_scheme("8–10", -4), "4–6")
        self.assertEqual(ai.shift_rep_scheme("12", -4), "8")
        self.assertEqual(ai.shift_rep_scheme("3-5", -4), "1-1")

    def test_apply_rep_delta_to_weeks(self):
        weeks = [
            {
                "week": 1,
                "label": "Week 1",
                "workouts": [
                    {
                        "day": 1,
                        "name": "Push",
                        "exercises": [
                            {"name": "Incline DB Press", "sets": "2", "reps": "8-10"},
                            {"name": "Pec Deck", "sets": "2", "reps": "12-15"},
                        ],
                    }
                ],
            }
        ]
        out = ai.apply_rep_delta_to_weeks(weeks, -4)
        reps = [e["reps"] for e in out[0]["workouts"][0]["exercises"]]
        self.assertEqual(reps, ["4-6", "8-11"])
        # Original unchanged
        self.assertEqual(weeks[0]["workouts"][0]["exercises"][0]["reps"], "8-10")

    def test_loads_llm_json_repairs_trailing_commas(self):
        raw = '{\n  "summary": "ok",\n  "weeks": [],\n}'
        obj = ai._loads_llm_json(raw)
        self.assertEqual(obj["summary"], "ok")
        self.assertEqual(obj["weeks"], [])


class PlainProgramPasteTests(unittest.TestCase):
    SAMPLE = """\
Monday – Push
Incline DB Press 2x8–10
Machine Chest Press 3x8–10
Pec Deck 2x12–15
Shoulder Press Machine 2x8–10
DB Lateral Raises 3x12–15
V-Bar Pushdown 2x10–12
Single Arm Tricep Pushdown 2x10–12

Tuesday – Pull
Lat Pulldown 2x8–10
T-Bar Row 2x10–12
Seated Row 2x10–12
Rear Delt Fly 2x12–15
Zottman Curls 2x10–12
Reverse Cable Curls 2x10–12

Wednesday – Legs & Abs
Smith Squat 3x8–10
Leg Press 2x10–12
Leg Extension 2x10–12
Leg Curl 2x10–12
Calf Raises 3x12–15
Hip Abduction 2x12–15
Cable Crunches 2x12–15
Hanging Leg Raises 2x10–15

Thursday – Chest & Back
Incline DB Press 2x8–10
Machine Chest Press 3x8–10
Pec Deck 2x12–15
Lat Pulldown 2x8–10
T-Bar Row 2x10–12
Seated Row 2x10–12

Friday – Shoulders & Arms
Shoulder Press Machine 3x8–10
DB Lateral Raises 2x12–15
Rear Delt Fly 2x12–15
Tricep Dip Machine 2x10–12
Single Arm Tricep Pushdown 2x10–12
Zottman Curls 2x10–12
Reverse Cable Curls 2x10–12
"""

    def test_parses_five_day_paste(self):
        workouts = ai.try_parse_plain_program_text(self.SAMPLE)
        self.assertIsNotNone(workouts)
        assert workouts is not None
        self.assertEqual(len(workouts), 5)
        self.assertEqual(workouts[0]["name"], "Push")
        self.assertEqual(workouts[2]["name"], "Legs & Abs")
        self.assertEqual(workouts[0]["exercises"][0]["name"], "Incline DB Press")
        self.assertEqual(workouts[0]["exercises"][0]["sets"], "2")
        self.assertEqual(workouts[0]["exercises"][0]["reps"], "8-10")
        self.assertEqual(sum(len(w["exercises"]) for w in workouts), 34)

    def test_looks_like_pasted_program(self):
        self.assertTrue(ai.looks_like_pasted_program(self.SAMPLE))
        self.assertFalse(ai.looks_like_pasted_program("lower the reps by 4"))


if __name__ == "__main__":
    unittest.main()
