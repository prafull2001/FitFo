"""Unit tests for the photo/document program-import layer.

Covers the deterministic parts: sets/reps preservation in
``assemble_edited_weeks(preserve_scheme=True)`` and the ``structure_program_from_text``
orchestration with the LLM call mocked (no network).
"""

from __future__ import annotations

import asyncio
import unittest
from unittest import mock

from app.services import coaching_program_ai as ai


class PreserveSchemeAssemblyTests(unittest.TestCase):
    def test_keeps_source_sets_and_reps_verbatim(self):
        raw = [
            {
                "week": 1,
                "label": "Week 1",
                "workouts": [
                    {
                        "name": "Anterior",
                        "exercises": [
                            {"name": "Incline Smith Machine Press", "sets": "2", "reps": "6-8", "notes": "45°"},
                        ],
                    }
                ],
            }
        ]
        weeks, _ = ai.assemble_edited_weeks(raw, preserve_scheme=True)
        ex = weeks[0]["workouts"][0]["exercises"][0]
        self.assertEqual(ex["reps"], "6-8")  # not bucketed to the house scheme
        self.assertEqual(ex["sets"], "2")
        self.assertEqual(ex["notes"], "45°")  # kept verbatim, no failure note appended

    def test_default_path_still_rewrites_scheme(self):
        raw = [
            {
                "week": 1,
                "label": "Week 1",
                "workouts": [
                    {"name": "Push", "exercises": [{"name": "Bench Press", "sets": "3", "reps": "20"}]},
                ],
            }
        ]
        weeks, _ = ai.assemble_edited_weeks(raw)  # preserve_scheme=False (default)
        ex = weeks[0]["workouts"][0]["exercises"][0]
        # House scheme caps reps at 10, so "20" must NOT survive.
        self.assertNotEqual(ex["reps"], "20")

    def test_off_catalog_exercise_kept_as_plain_text(self):
        raw = [
            {
                "week": 1,
                "label": "Week 1",
                "workouts": [
                    {"name": "Posterior", "exercises": [{"name": "Totally Made Up Move 9000", "sets": "2", "reps": "10"}]},
                ],
            }
        ]
        weeks, dropped = ai.assemble_edited_weeks(raw, preserve_scheme=True)
        ex = weeks[0]["workouts"][0]["exercises"][0]
        self.assertEqual(ex["name"], "Totally Made Up Move 9000")
        self.assertNotIn("exercise_id", ex)
        self.assertEqual(dropped, 1)


class StructureProgramFromTextTests(unittest.TestCase):
    def _run(self, coro):
        return asyncio.run(coro)

    def test_builds_program_from_text_with_diff_from_empty(self):
        fake_llm = {
            "_model": "test-model",
            "summary": "Imported a 2-day plan.",
            "warnings": [],
            "weeks": [
                {
                    "week": 1,
                    "label": "Week 1",
                    "workouts": [
                        {
                            "day": 1,
                            "name": "Anterior",
                            "exercises": [
                                {"exerciseId": None, "name": "Incline Smith Machine Press", "sets": "2", "reps": "6-8"},
                            ],
                        },
                        {
                            "day": 2,
                            "name": "Posterior",
                            "exercises": [
                                {"exerciseId": None, "name": "Wide Grip Lat Pulldown", "sets": "2", "reps": "6-8"},
                            ],
                        },
                    ],
                }
            ],
        }
        with mock.patch.object(ai, "request_llm_import", new=mock.AsyncMock(return_value=fake_llm)):
            result = self._run(ai.structure_program_from_text(text="Anterior... Posterior..."))
        self.assertEqual(len(result.proposed_weeks), 1)
        self.assertEqual(len(result.proposed_weeks[0]["workouts"]), 2)
        # Diff is computed against an empty current program → everything is added.
        self.assertTrue(result.diff)
        self.assertTrue(all("Added" in d["change"] for d in result.diff))
        # Source reps are preserved.
        first_ex = result.proposed_weeks[0]["workouts"][0]["exercises"][0]
        self.assertEqual(first_ex["reps"], "6-8")

    def test_empty_text_raises(self):
        with self.assertRaises(ai.ProgramGenerationError):
            self._run(ai.structure_program_from_text(text="   "))


if __name__ == "__main__":
    unittest.main()
