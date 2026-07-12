"""Comprehensive tests for the coach nutrition agent + meal-plan draft flow.

Covers accuracy (macros/slots/fingerprint), safety (clamps, no invented recipes
in agent output), dirty-bit semantics, and deterministic offline edits.
"""

from __future__ import annotations

import asyncio
import json
import os
import unittest
from unittest import mock

from app.services import coaching_nutrition_ai as ai
from app.services import meal_plan_ai


class FingerprintAndDirtyTests(unittest.TestCase):
    def test_fingerprint_stable_for_same_structure(self):
        plan = ai.normalize_plan({"calories": 2200, "protein_g": 160, "carbs_g": 220, "fat_g": 60})
        sk = ai.default_skeleton(4)
        a = ai.fingerprint_for(plan, sk)
        b = ai.fingerprint_for(plan, sk)
        self.assertEqual(a, b)
        self.assertEqual(len(a), 32)

    def test_fingerprint_changes_when_macros_change(self):
        sk = ai.default_skeleton(3)
        a = ai.fingerprint_for({"calories": 2200, "protein_g": 160, "carbs_g": 200, "fat_g": 60}, sk)
        b = ai.fingerprint_for({"calories": 2000, "protein_g": 160, "carbs_g": 200, "fat_g": 60}, sk)
        self.assertNotEqual(a, b)

    def test_fingerprint_changes_when_slots_change(self):
        plan = {"calories": 2200, "protein_g": 160, "carbs_g": 200, "fat_g": 60}
        a = ai.fingerprint_for(plan, ai.default_skeleton(3))
        b = ai.fingerprint_for(plan, ai.default_skeleton(5))
        self.assertNotEqual(a, b)

    def test_dirty_when_no_meal_plan(self):
        plan = ai.normalize_plan({"calories": 2200})
        sk = ai.default_skeleton(3)
        self.assertTrue(
            ai.is_meal_plan_dirty(plan=plan, skeleton=sk, fingerprint=None, meal_plan=None)
        )

    def test_not_dirty_when_fingerprint_matches(self):
        plan = ai.normalize_plan({"calories": 2200, "protein_g": 160, "carbs_g": 200, "fat_g": 60})
        sk = ai.default_skeleton(3)
        fp = ai.fingerprint_for(plan, sk)
        meal = {"days": [{"day": "mon", "meals": [{"slot": "breakfast"}]}]}
        self.assertFalse(
            ai.is_meal_plan_dirty(plan=plan, skeleton=sk, fingerprint=fp, meal_plan=meal)
        )

    def test_dirty_when_fingerprint_stale(self):
        plan = ai.normalize_plan({"calories": 2200, "protein_g": 160, "carbs_g": 200, "fat_g": 60})
        sk = ai.default_skeleton(3)
        meal = {"days": [{"day": "mon", "meals": [{"slot": "breakfast"}]}]}
        self.assertTrue(
            ai.is_meal_plan_dirty(
                plan=plan, skeleton=sk, fingerprint="deadbeef", meal_plan=meal
            )
        )


class NormalizeSafetyTests(unittest.TestCase):
    def test_clamps_extreme_calories(self):
        plan = ai.normalize_plan({"calories": 99_999, "protein_g": 10, "fat_g": 5})
        self.assertLessEqual(plan["calories"], 6000)
        self.assertGreaterEqual(plan["protein_g"], 60)
        self.assertGreaterEqual(plan["fat_g"], 30)

    def test_illegal_slots_stripped(self):
        sk = ai.normalize_skeleton(
            {
                "meals_per_day": 2,
                "days": [
                    {
                        "day": "mon",
                        "meals": [
                            {"slot": "breakfast"},
                            {"slot": "dessert"},
                            {"slot": "lunch"},
                        ],
                    }
                ],
            }
        )
        slots = [m["slot"] for m in sk["days"][0]["meals"]]
        self.assertNotIn("dessert", slots)
        self.assertIn("breakfast", slots)
        self.assertEqual(len(sk["days"]), 7)

    def test_default_skeleton_slot_counts(self):
        self.assertEqual(len(ai.default_skeleton(3)["days"][0]["meals"]), 3)
        self.assertEqual(len(ai.default_skeleton(5)["days"][0]["meals"]), 5)
        self.assertEqual(ai.default_skeleton(7)["meals_per_day"], 7)


class DeterministicAgentTests(unittest.TestCase):
    def test_requires_instruction(self):
        with self.assertRaises(ai.NutritionAgentError):
            asyncio.run(
                ai.edit_nutrition_with_instruction(
                    instruction="  ",
                    nutrition_plan={"calories": 2200},
                    nutrition_skeleton=ai.default_skeleton(3),
                    nutrition_notes="notes",
                )
            )

    def test_offline_cut_reduces_calories(self):
        prev = os.environ.pop("OPENAI_API_KEY", None)
        try:
            result = asyncio.run(
                ai.edit_nutrition_with_instruction(
                    instruction="Put them in a cut / deficit",
                    nutrition_plan={
                        "calories": 2500,
                        "protein_g": 180,
                        "carbs_g": 250,
                        "fat_g": 70,
                        "meals_per_day": 3,
                    },
                    nutrition_skeleton=ai.default_skeleton(3),
                    nutrition_notes=ai.default_notes({"calories": 2500}, []),
                )
            )
            self.assertEqual(result.nutrition_plan["calories"], 2250)
            self.assertTrue(result.warnings)
            self.assertGreater(len(result.nutrition_notes), 40)
            self.assertIn("not medical", result.nutrition_notes.lower())
            # Agent must not invent recipe objects
            self.assertNotIn("recipe", result.nutrition_plan)
            self.assertNotIn("days", result.nutrition_plan)
        finally:
            if prev is not None:
                os.environ["OPENAI_API_KEY"] = prev

    def test_offline_meals_per_day_rebuilds_skeleton(self):
        prev = os.environ.pop("OPENAI_API_KEY", None)
        try:
            result = asyncio.run(
                ai.edit_nutrition_with_instruction(
                    instruction="Switch to 5 meals a day",
                    nutrition_plan={"calories": 2200, "protein_g": 160, "carbs_g": 200, "fat_g": 60},
                    nutrition_skeleton=ai.default_skeleton(3),
                    nutrition_notes="old",
                )
            )
            self.assertEqual(result.nutrition_plan["meals_per_day"], 5)
            self.assertEqual(len(result.nutrition_skeleton["days"][0]["meals"]), 5)
        finally:
            if prev is not None:
                os.environ["OPENAI_API_KEY"] = prev

    def test_notes_include_disclaimer(self):
        notes = ai.default_notes({"calories": 2000, "protein_g": 150, "carbs_g": 180, "fat_g": 55}, ["dairy"])
        self.assertIn("not medical", notes.lower())
        self.assertIn("dairy", notes.lower())


class MealPlanPayloadShapeTests(unittest.TestCase):
    def test_build_week_plan_hub_shape_without_openai(self):
        prev = os.environ.pop("OPENAI_API_KEY", None)
        try:
            plan = meal_plan_ai.build_week_plan(
                targets={"calories": 2200, "protein_g": 160, "carbs_g": 200, "fat_g": 60},
                slots=["breakfast", "lunch", "dinner"],
                restrictions=["shellfish"],
                week_start="2026-07-06",
                client_id="client-test",
            )
            self.assertEqual(len(plan["days"]), 7)
            for day in plan["days"]:
                self.assertIn(day["day"], {"mon", "tue", "wed", "thu", "fri", "sat", "sun"})
                self.assertEqual(len(day["meals"]), 3)
                for meal in day["meals"]:
                    self.assertIn("meal_id", meal)
                    self.assertIn("slot", meal)
                    self.assertIn("recipe", meal)
                    self.assertTrue(meal["recipe"]["name"])
                    self.assertIn("nutrition", meal)
                    # Safety: recipes are structured, not free-form agent prose
                    self.assertIsInstance(meal["recipe"]["ingredients"], list)
        finally:
            if prev is not None:
                os.environ["OPENAI_API_KEY"] = prev

    def test_slots_from_skeleton_round_trip(self):
        sk = ai.default_skeleton(4)
        slots = ai.slots_from_skeleton(sk)
        self.assertEqual(slots, ["breakfast", "lunch", "snack", "dinner"])


class LlmParseTests(unittest.TestCase):
    def test_parse_accepts_fenced_json(self):
        raw = '```json\n{"summary": "ok", "nutrition_plan": {"calories": 2100}}\n```'
        parsed = ai._parse_json_object(raw)
        self.assertEqual(parsed["summary"], "ok")

    def test_llm_result_is_validated(self):
        async def _run():
            with mock.patch.dict(os.environ, {"OPENAI_API_KEY": "test-key"}):
                with mock.patch("app.services.openai_retry.post_with_retries") as post:
                    class FakeResp:
                        status_code = 200

                        def json(self):
                            return {
                                "choices": [
                                    {
                                        "message": {
                                            "content": (
                                                '{"assistant_message":"Done",'
                                                '"summary":"Drop carbs",'
                                                '"nutrition_plan":{"calories":1800,"protein_g":170,'
                                                '"carbs_g":120,"fat_g":55,"meals_per_day":4},'
                                                '"nutrition_skeleton":{"meals_per_day":4,"days":[]},'
                                                '"nutrition_notes":"' + ("x" * 80) + '"}'
                                            )
                                        }
                                    }
                                ]
                            }

                    async def _fake(_fn, **_kwargs):
                        return FakeResp()

                    post.side_effect = _fake
                    return await ai.edit_nutrition_with_instruction(
                        instruction="Drop carbs for cut",
                        nutrition_plan={"calories": 2200, "protein_g": 160, "carbs_g": 250, "fat_g": 60},
                        nutrition_skeleton=ai.default_skeleton(3),
                        nutrition_notes=ai.default_notes({"calories": 2200}, []),
                    )

        result = asyncio.run(_run())
        self.assertEqual(result.nutrition_plan["calories"], 1800)
        self.assertEqual(result.nutrition_skeleton["meals_per_day"], 4)
        self.assertEqual(len(result.nutrition_skeleton["days"]), 7)


class LiveClientDietAgentTests(unittest.TestCase):
    """Ongoing agent: live skeleton derivation + dirty-bit after structure change."""

    def test_live_skeleton_derived_from_meal_plan_slots(self):
        row = {
            "calories": 2200,
            "protein_g": 160,
            "carbs_g": 200,
            "fat_g": 60,
            "meals_per_day": 3,
            "meal_plan": {
                "days": [
                    {
                        "day": "mon",
                        "meals": [
                            {"slot": "breakfast"},
                            {"slot": "lunch"},
                            {"slot": "dinner"},
                        ],
                    }
                ]
            },
        }
        plan = {"calories": 2200, "protein_g": 160, "carbs_g": 200, "fat_g": 60, "meals_per_day": 3}
        sk = ai.skeleton_from_targets_row(row, plan)
        self.assertEqual(sk["meals_per_day"], 3)
        self.assertEqual(len(sk["days"]), 7)
        self.assertEqual([m["slot"] for m in sk["days"][0]["meals"]], ["breakfast", "lunch", "dinner"])

    def test_stored_skeleton_wins_over_meal_plan(self):
        stored = ai.default_skeleton(5)
        row = {
            "nutrition_skeleton": stored,
            "meal_plan": {
                "days": [{"day": "mon", "meals": [{"slot": "dinner"}]}],
            },
        }
        sk = ai.skeleton_from_targets_row(row, {"meals_per_day": 5})
        self.assertEqual(sk["meals_per_day"], 5)
        self.assertEqual(len(sk["days"][0]["meals"]), 5)

    def test_apply_structure_change_marks_dirty(self):
        plan = ai.normalize_plan({"calories": 2200, "protein_g": 160, "carbs_g": 200, "fat_g": 60})
        sk = ai.default_skeleton(3)
        fp = ai.fingerprint_for(plan, sk)
        meal = {"days": [{"day": "mon", "meals": [{"slot": "breakfast"}]}]}
        self.assertFalse(ai.is_meal_plan_dirty(plan=plan, skeleton=sk, fingerprint=fp, meal_plan=meal))
        # Simulate Apply clearing fingerprint after macro edit
        next_plan = ai.normalize_plan({**plan, "calories": 1800})
        self.assertTrue(
            ai.is_meal_plan_dirty(plan=next_plan, skeleton=sk, fingerprint=None, meal_plan=meal)
        )

    def test_generate_fingerprint_clears_dirty(self):
        plan = ai.normalize_plan({"calories": 1800, "protein_g": 170, "carbs_g": 120, "fat_g": 55})
        sk = ai.default_skeleton(4)
        meal = {"days": [{"day": "mon", "meals": [{"slot": "breakfast", "recipe": {"name": "Eggs"}}]}]}
        fp = ai.fingerprint_for(plan, sk)
        self.assertFalse(ai.is_meal_plan_dirty(plan=plan, skeleton=sk, fingerprint=fp, meal_plan=meal))

    def test_agent_output_has_no_recipe_objects(self):
        prev = os.environ.pop("OPENAI_API_KEY", None)
        try:
            result = asyncio.run(
                ai.edit_nutrition_with_instruction(
                    instruction="Add a snack",
                    nutrition_plan={"calories": 2200, "protein_g": 160, "carbs_g": 200, "fat_g": 60},
                    nutrition_skeleton=ai.default_skeleton(3),
                    nutrition_notes=ai.default_notes({"calories": 2200}, []),
                )
            )
        finally:
            if prev is not None:
                os.environ["OPENAI_API_KEY"] = prev
        raw = json.dumps(
            {
                "plan": result.nutrition_plan,
                "skeleton": result.nutrition_skeleton,
                "notes": result.nutrition_notes,
            }
        )
        self.assertNotIn('"recipe"', raw)
        self.assertNotIn("ingredients", raw.lower())


if __name__ == "__main__":
    unittest.main()
