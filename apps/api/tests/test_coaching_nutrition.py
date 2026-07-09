from __future__ import annotations

import unittest

from app.services import client_training_profile as ctp
from app.services import coaching_nutrition as nut


class NutritionMathTests(unittest.TestCase):
    """The diet formula (single source of truth):

        weightKg    = weightLb / 2.20462
        heightCm    = heightIn * 2.54
        BMR         = 10*kg + 6.25*cm - 5*age + {male:+5, female:-161}
        maintenance = round(BMR * 1.465)
        target      = maintenance + {cut:-500, maintain:0, bulk:+500}
        protein_g   = round(0.9 * weightLb)
        fat_g       = round(0.3 * weightLb)
        carbs_g     = round((target - protein*4 - fat*9) / 4)
    """

    def test_male_maintain_worked_example(self):
        # male, 180 lb, 5'10" (70 in), 22 yo, recomp -> maintain tier.
        t = nut.estimate_nutrition_targets(
            weight_lbs=180, height_inches=70, age=22, sex="male", goal="recomp"
        )
        self.assertEqual(t.tier, "maintain")
        self.assertEqual(t.calorie_delta, 0)
        self.assertEqual(t.maintenance_calories, 2670)
        self.assertEqual(t.target_calories, 2670)
        self.assertEqual(t.protein_g, 162)
        self.assertEqual(t.fat_g, 54)
        self.assertEqual(t.carbs_g, 384)
        self.assertEqual(t.protein_calories, 648)
        self.assertEqual(t.fat_calories, 486)
        self.assertAlmostEqual(t.bmr, 1823, delta=1)
        # cut/bulk anchors are always maintenance +/- 500.
        self.assertEqual(t.cut_calories, 2170)
        self.assertEqual(t.bulk_calories, 3170)

    def test_male_cut_and_bulk_targets(self):
        base = dict(weight_lbs=180, height_inches=70, age=22, sex="male")
        cut = nut.estimate_nutrition_targets(goal="lose_fat_keep_muscle", **base)
        self.assertEqual(cut.tier, "cut")
        self.assertEqual(cut.target_calories, 2170)
        self.assertEqual(cut.carbs_g, 259)

        bulk = nut.estimate_nutrition_targets(goal="build_muscle", **base)
        self.assertEqual(bulk.tier, "bulk")
        self.assertEqual(bulk.target_calories, 3170)
        self.assertEqual(bulk.carbs_g, 509)

    def test_female_sex_term(self):
        t = nut.estimate_nutrition_targets(
            weight_lbs=150, height_inches=65, age=30, sex="female", goal="recomp"
        )
        self.assertEqual(t.maintenance_calories, 2053)
        self.assertEqual(t.target_calories, 2053)
        self.assertEqual(t.protein_g, 135)
        self.assertEqual(t.fat_g, 45)
        self.assertEqual(t.carbs_g, 277)

    def test_explicit_tier_override_beats_goal(self):
        # A coach can pin the tier regardless of the training goal.
        t = nut.estimate_nutrition_targets(
            weight_lbs=201, height_inches=71, age=27, sex="male",
            goal="lose_fat_keep_muscle", tier="bulk",
        )
        self.assertEqual(t.tier, "bulk")
        self.assertEqual(t.maintenance_calories, 2796)
        self.assertEqual(t.target_calories, 3296)

    def test_tier_for_goal_mapping(self):
        self.assertEqual(nut.tier_for_goal("lose_fat_keep_muscle"), "cut")
        self.assertEqual(nut.tier_for_goal("build_muscle"), "bulk")
        self.assertEqual(nut.tier_for_goal("strength_and_size"), "bulk")
        self.assertEqual(nut.tier_for_goal("recomp"), "maintain")
        self.assertEqual(nut.tier_for_goal("athletic_performance"), "maintain")
        self.assertEqual(nut.tier_for_goal("anything_unknown"), "maintain")

    def test_fixed_activity_multiplier(self):
        self.assertEqual(nut.MAINTENANCE_ACTIVITY_MULTIPLIER, 1.465)
        t = nut.estimate_nutrition_targets(
            weight_lbs=180, height_inches=70, age=22, sex="male", goal="recomp"
        )
        self.assertEqual(t.activity_multiplier, 1.465)

    def test_macros_sum_close_to_target_calories(self):
        t = nut.estimate_nutrition_targets(
            weight_lbs=170, height_inches=69, age=31, sex="male", goal="build_muscle"
        )
        macro_cals = t.protein_g * 4 + t.fat_g * 9 + t.carbs_g * 4
        self.assertAlmostEqual(macro_cals, t.target_calories, delta=3)

    def test_missing_data_falls_back_without_crashing(self):
        t = nut.estimate_nutrition_targets(
            weight_lbs=None, height_inches=None, age=None, sex=None, goal=None
        )
        self.assertGreater(t.target_calories, 0)
        self.assertGreater(t.protein_g, 0)
        self.assertGreater(t.fat_g, 0)
        self.assertGreater(t.carbs_g, 0)

    def test_estimate_from_training_profile(self):
        snapshot = {
            "intake": {"primary_goal": "fat_loss", "extra": {}},
            "profile": {
                "age": 22,
                "sex": "male",
                "height_inches": 70,
                "current_weight_lbs": 180,
                "days_per_week": 5,
            },
        }
        profile = ctp.build_client_training_profile(snapshot)
        t = nut.estimate_targets_for_profile(profile)
        self.assertEqual(t.goal, "lose_fat_keep_muscle")
        self.assertEqual(t.tier, "cut")
        self.assertEqual(t.target_calories, 2170)
        self.assertEqual(t.protein_g, 162)
        self.assertEqual(t.fat_g, 54)


class NutritionFallbackTests(unittest.TestCase):
    """The plan-delivery fallback is the single write path for a client's diet;
    it must emit the new-formula macros + tier for downstream storage/display."""

    def test_fallback_emits_tier_and_macros(self):
        from app.services import coaching_plan_delivery as delivery

        # The coaching intake supplies body stats (incl. sex) via extra.body_data;
        # build_context_snapshot overlays them onto the profile.
        snapshot = {
            "intake": {"primary_goal": "fat_loss", "extra": {}},
            "profile": {
                "age": 22,
                "sex": "male",
                "height_inches": 70,
                "current_weight_lbs": 180,
                "days_per_week": 4,
            },
        }
        targets, markdown = delivery._nutrition_fallback(snapshot)
        self.assertEqual(targets["goal_tier"], "cut")
        self.assertEqual(targets["maintenance_calories"], 2670)
        self.assertEqual(targets["calories"], 2170)
        self.assertEqual(targets["protein_g"], 162)
        self.assertEqual(targets["fat_g"], 54)
        self.assertEqual(targets["carbs_g"], 259)
        self.assertIn("cut", markdown)


class CoachDietConstraintsTests(unittest.TestCase):
    """The coach Diet view reads the client's dietary picture out of intake."""

    def test_constraints_clean_and_read_notes(self):
        from app.services import coaching_nutrition_service as svc

        intake_row = {
            "sex": "female",
            "age": 29,
            "height_in": 65,
            "weight_lbs": 150,
            "primary_goal": "recomp",
            "food_dislikes": "mushrooms",
            "food_restrictions": ["vegetarian"],
            "extra": {
                "allergies": ["peanuts", "none"],
                "allergy_notes": " kiwi ",
                "dietary_restrictions": ["vegetarian"],
                "medical_conditions": ["none"],
                "supplements": ["creatine", "protein_powder"],
                "foods_avoid": "mushrooms",
            },
        }
        out = svc._diet_constraints_from_intake(intake_row)
        self.assertEqual(out["allergies"], ["peanuts"])          # "none" filtered
        self.assertEqual(out["allergy_notes"], "kiwi")            # trimmed
        self.assertEqual(out["dietary_restrictions"], ["vegetarian"])
        self.assertEqual(out["medical_conditions"], [])          # only "none" -> empty
        self.assertEqual(out["supplements"], ["creatine", "protein_powder"])
        self.assertEqual(out["foods_avoid"], "mushrooms")
        self.assertEqual(out["sex"], "female")
        self.assertEqual(out["age"], 29)

    def test_constraints_empty_intake(self):
        from app.services import coaching_nutrition_service as svc

        self.assertEqual(svc._diet_constraints_from_intake(None), {})


if __name__ == "__main__":
    unittest.main()
