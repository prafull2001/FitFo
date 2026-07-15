from __future__ import annotations

import unittest

from app.services import client_training_profile as ctp
from app.services import coaching_nutrition as nut


class NutritionMathTests(unittest.TestCase):
    def test_moderate_activity_always(self):
        # Male 180 lb, 5'10", 22 yo — BMR ≈ 1823; always × 1.55 regardless of days.
        for days in (3, 5, 6):
            t = nut.estimate_nutrition_targets(
                weight_lbs=180,
                height_inches=70,
                age=22,
                sex="male",
                days_per_week=days,
                goal="recomp",
            )
            self.assertEqual(t.activity_multiplier, 1.55)
            self.assertEqual(t.goal_tier, "maintain")
            self.assertEqual(t.calorie_delta, 0)
            self.assertEqual(t.protein_g, 180)
            self.assertAlmostEqual(t.bmr, 1823, delta=2)
            self.assertEqual(t.maintenance_calories, 2825)
            self.assertEqual(t.target_calories, 2825)

    def test_dylan_cut_from_love_handles(self):
        # Dylan: male, 23, 5'9", 185 lb, recomp label + fat-loss free text → cut.
        t = nut.estimate_nutrition_targets(
            weight_lbs=185,
            height_inches=69,
            age=23,
            sex="male",
            days_per_week=6,
            goal="recomp",
            goal_detail="I want to build muscle. Feel athletic again. Visible abs. Lose love handles",
        )
        self.assertEqual(t.goal_tier, "cut")
        self.assertEqual(t.calorie_delta, -500)
        self.assertEqual(t.activity_multiplier, 1.55)
        self.assertEqual(t.protein_g, 185)
        self.assertEqual(t.target_calories, t.maintenance_calories - 500)
        macros = nut.macros_for_calorie_target(t.target_calories, t.protein_g, 185)
        self.assertEqual(macros["fat_g"], round(185 * 0.3))
        self.assertEqual(macros["protein_g"], 185)
        # Carbs fill remaining calories.
        used = macros["protein_g"] * 4 + macros["fat_g"] * 9 + macros["carbs_g"] * 4
        self.assertAlmostEqual(used, macros["calories"], delta=10)

    def test_target_is_rounded_to_nearest_25(self):
        t = nut.estimate_nutrition_targets(
            weight_lbs=201,
            height_inches=71,
            age=27,
            sex="male",
            days_per_week=4,
            goal="build_muscle",
        )
        self.assertEqual(t.target_calories % 25, 0)
        self.assertEqual(t.protein_g, 201)
        self.assertEqual(t.goal_tier, "bulk")
        self.assertEqual(t.calorie_delta, 500)

    def test_goal_tier_deltas(self):
        base = dict(weight_lbs=180, height_inches=70, age=30, sex="male")
        cases = {
            "lose_fat_keep_muscle": ("cut", -500),
            "recomp": ("maintain", 0),
            "build_muscle": ("bulk", 500),
            "get_stronger": ("maintain", 0),
        }
        for goal, (tier, delta) in cases.items():
            t = nut.estimate_nutrition_targets(days_per_week=4, goal=goal, **base)
            self.assertEqual(t.goal_tier, tier, goal)
            self.assertEqual(t.calorie_delta, delta, goal)

    def test_activity_multiplier_helper_still_maps_frequency(self):
        self.assertEqual(nut.activity_multiplier(2), 1.3)
        self.assertEqual(nut.activity_multiplier(3), 1.375)
        self.assertEqual(nut.activity_multiplier(4), 1.45)
        self.assertEqual(nut.activity_multiplier(5), 1.55)
        self.assertEqual(nut.activity_multiplier(6), 1.65)

    def test_female_and_unknown_sex_terms_differ(self):
        common = dict(weight_lbs=150, height_inches=65, age=30)
        male = nut.estimate_bmr(sex="male", **common)
        female = nut.estimate_bmr(sex="female", **common)
        unknown = nut.estimate_bmr(sex="", **common)
        self.assertAlmostEqual(male - female, 166.0, delta=0.01)
        self.assertTrue(female < unknown < male)

    def test_missing_data_falls_back_without_crashing(self):
        t = nut.estimate_nutrition_targets(
            weight_lbs=None,
            height_inches=None,
            age=None,
            sex=None,
            days_per_week=None,
            goal=None,
        )
        self.assertGreater(t.target_calories, 0)
        self.assertGreater(t.protein_g, 0)

    def test_infer_goal_tier_from_delta(self):
        self.assertEqual(nut.infer_goal_tier(calorie_delta=-400), "cut")
        self.assertEqual(nut.infer_goal_tier(calorie_delta=0), "maintain")
        self.assertEqual(nut.infer_goal_tier(calorie_delta=250), "bulk")

    def test_infer_goal_tier_from_intake_keywords(self):
        tier, reason = nut.infer_goal_tier_from_intake(
            goal="recomp",
            goal_detail="Lose love handles and get visible abs",
        )
        self.assertEqual(tier, "cut")
        self.assertIn("love handle", reason.lower())

        tier, _ = nut.infer_goal_tier_from_intake(goal="recomp", goal_detail="I want to bulk")
        self.assertEqual(tier, "bulk")

        tier, _ = nut.infer_goal_tier_from_intake(goal="recomp")
        self.assertEqual(tier, "maintain")

    def test_recommended_tier_targets_spread(self):
        rec = nut.recommended_tier_targets(
            maintenance_calories=2500,
            protein_g=180,
            water_oz=80,
            steps=9000,
            weight_lbs=180,
            bmr=1700,
        )
        self.assertEqual(rec["maintain"]["calories"], 2500)
        self.assertEqual(rec["cut"]["calories"], 2000)
        self.assertEqual(rec["bulk"]["calories"], 3000)
        self.assertEqual(rec["cut"]["goal_tier"], "cut")
        self.assertEqual(rec["bulk"]["protein_g"], 180)
        self.assertEqual(rec["cut"]["fat_g"], round(180 * 0.3))

    def test_estimate_from_training_profile_fat_loss(self):
        snapshot = {
            "intake": {
                "primary_goal": "fat_loss",
                "goal_detail": "shirts",
                "extra": {},
            },
            "profile": {
                "age": 22,
                "sex": "male",
                "height_inches": 70,
                "current_weight_lbs": 180,
                "days_per_week": 5,
            },
        }
        profile = ctp.build_client_training_profile(snapshot)
        t = nut.estimate_targets_for_profile(profile, goal_detail="shirts")
        self.assertEqual(t.goal, "lose_fat_keep_muscle")
        self.assertEqual(t.goal_tier, "cut")
        self.assertEqual(t.calorie_delta, -500)
        self.assertEqual(t.protein_g, 180)


if __name__ == "__main__":
    unittest.main()
