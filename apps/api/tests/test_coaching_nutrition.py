from __future__ import annotations

import unittest

from app.services import client_training_profile as ctp
from app.services import coaching_nutrition as nut


class NutritionMathTests(unittest.TestCase):
    def test_spec_worked_example(self):
        # From the spec: male, 180 lb, 5'10" (70 in), 22 yo, 5 days/week, recomp.
        # BMR ≈ 1823, maintenance ≈ 2825, target 2625, protein 162 g.
        t = nut.estimate_nutrition_targets(
            weight_lbs=180,
            height_inches=70,
            age=22,
            sex="male",
            days_per_week=5,
            goal="recomp",
        )
        self.assertEqual(t.activity_multiplier, 1.55)
        self.assertEqual(t.calorie_delta, -200)
        self.assertEqual(t.target_calories, 2625)
        self.assertEqual(t.protein_g, 162)
        self.assertEqual(t.protein_calories, 648)
        self.assertAlmostEqual(t.bmr, 1823, delta=2)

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
        self.assertEqual(t.protein_g, round(201 * 0.9))

    def test_goal_deltas(self):
        base = dict(weight_lbs=180, height_inches=70, age=30, sex="male")
        deltas = {
            "lose_fat_keep_muscle": -400,
            "recomp": -200,
            "build_muscle": 250,
            "get_stronger": 150,
            "strength_and_size": 150,
            "athletic_performance": 150,
        }
        for goal, expected in deltas.items():
            t = nut.estimate_nutrition_targets(days_per_week=4, goal=goal, **base)
            self.assertEqual(t.calorie_delta, expected, goal)

    def test_activity_multiplier_by_frequency(self):
        self.assertEqual(nut.activity_multiplier(2), 1.3)
        self.assertEqual(nut.activity_multiplier(3), 1.375)
        self.assertEqual(nut.activity_multiplier(4), 1.45)
        self.assertEqual(nut.activity_multiplier(5), 1.55)
        self.assertEqual(nut.activity_multiplier(6), 1.65)
        self.assertEqual(nut.activity_multiplier(7), 1.65)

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
        self.assertEqual(t.calorie_delta, -400)
        self.assertEqual(t.protein_g, 162)


if __name__ == "__main__":
    unittest.main()
