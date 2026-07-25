from __future__ import annotations

import inspect
import unittest

from app.community_programming.contracts import (
    CommunityIntakeInput,
    EquipmentLevel,
    Goal,
    InvalidTrainingDaysError,
    ProgressionAction,
    SplitCode,
    TemplateFamily,
)
from app.community_programming.rules import (
    EQUIPMENT_CAPABILITIES,
    calculate_next_prescription,
    choose_approved_substitution,
    deload_prescription,
    evaluate_weekly_checkin,
    resolve_split,
    resolve_template_family,
    resolve_template_id,
    round_to_available_increment,
)
from app.community_programming.templates import exercise_catalog, list_templates


def intake(**overrides) -> CommunityIntakeInput:
    payload = {
        "training_days_per_week": 4,
        "preferred_training_days": [
            "monday",
            "tuesday",
            "thursday",
            "saturday",
        ],
        "goal": "build_muscle",
        "experience_level": "experienced",
        "equipment_level": "full_gym",
        "has_movement_restrictions": False,
        "pain_regions": [],
        "restriction_notes": None,
    }
    payload.update(overrides)
    return CommunityIntakeInput(**payload)


class CommunitySplitAndTemplateTests(unittest.TestCase):
    def test_every_split_mapping(self):
        self.assertEqual(resolve_split(2), SplitCode.FB_FB)
        self.assertEqual(resolve_split(3), SplitCode.UL_FB)
        self.assertEqual(resolve_split(4), SplitCode.ULUL)
        self.assertEqual(resolve_split(5), SplitCode.PPLUL)
        self.assertEqual(resolve_split(6), SplitCode.PPLPPL)
        for invalid in (0, 1, 7, 10):
            with self.assertRaises(InvalidTrainingDaysError):
                resolve_split(invalid)

    def test_every_template_family_mapping(self):
        self.assertEqual(
            resolve_template_family(
                intake(equipment_level="bodyweight_bands")
            ),
            TemplateFamily.BODYWEIGHT_BANDS,
        )
        self.assertEqual(
            resolve_template_family(
                intake(equipment_level="dumbbells_bench")
            ),
            TemplateFamily.DUMBBELLS_BENCH,
        )
        self.assertEqual(
            resolve_template_family(intake(experience_level="beginner")),
            TemplateFamily.BEGINNER_FULL_GYM,
        )
        self.assertEqual(
            resolve_template_family(intake(goal="general_fitness")),
            TemplateFamily.BEGINNER_FULL_GYM,
        )
        self.assertEqual(
            resolve_template_family(intake()),
            TemplateFamily.STANDARD_FULL_GYM,
        )

    def test_all_six_acceptance_intakes(self):
        cases = [
            (
                intake(
                    training_days_per_week=2,
                    preferred_training_days=["tuesday", "saturday"],
                    experience_level="beginner",
                ),
                "community30_fb_fb_beginner_full_gym",
            ),
            (
                intake(
                    training_days_per_week=3,
                    preferred_training_days=["monday", "wednesday", "friday"],
                    goal="lose_fat",
                ),
                "community30_ul_fb_standard_full_gym",
            ),
            (
                intake(goal="general_fitness"),
                "community30_ulul_beginner_full_gym",
            ),
            (
                intake(
                    training_days_per_week=5,
                    preferred_training_days=[
                        "monday",
                        "tuesday",
                        "wednesday",
                        "friday",
                        "saturday",
                    ],
                    equipment_level="dumbbells_bench",
                ),
                "community30_pplul_dumbbells_bench",
            ),
            (
                intake(
                    training_days_per_week=6,
                    preferred_training_days=[
                        "monday",
                        "tuesday",
                        "wednesday",
                        "thursday",
                        "friday",
                        "saturday",
                    ],
                    goal="get_stronger",
                    has_movement_restrictions=True,
                    pain_regions=["shoulder"],
                    restriction_notes="Barbell bench press hurts my right shoulder.",
                ),
                "community30_pplppl_standard_full_gym",
            ),
            (
                intake(
                    training_days_per_week=3,
                    preferred_training_days=["tuesday", "thursday", "sunday"],
                    experience_level="beginner",
                    equipment_level="bodyweight_bands",
                    has_movement_restrictions=True,
                    pain_regions=["knee"],
                    restriction_notes="Deep squats bother my knee.",
                ),
                "community30_ul_fb_bodyweight_bands",
            ),
        ]
        for sample, expected in cases:
            with self.subTest(expected=expected):
                self.assertEqual(resolve_template_id(sample), expected)
                self.assertEqual(resolve_template_id(sample), expected)

    def test_intake_rejects_schedule_count_mismatch(self):
        with self.assertRaisesRegex(ValueError, "Choose 4 training days"):
            intake(preferred_training_days=["monday", "tuesday", "friday"])

    def test_seed_contains_twenty_actual_templates(self):
        templates = list_templates()
        self.assertEqual(len(templates), 20)
        self.assertEqual(len({row["id"] for row in templates}), 20)
        for template in templates:
            self.assertEqual(
                len(template["days"]), template["training_days_per_week"]
            )
            for day in template["days"]:
                self.assertGreaterEqual(len(day["exercises"]), 5)
                self.assertLessEqual(len(day["exercises"]), 7)
                if template["template_family"] == "beginner_full_gym":
                    self.assertLessEqual(len(day["exercises"]), 6)
                for exercise in day["exercises"]:
                    self.assertEqual(exercise["set_count"], 2)
                    expected = {
                        "main_compound": (4, 6),
                        "secondary_movement": (5, 7),
                        "accessory": (6, 8),
                    }[exercise["exercise_category"]]
                    self.assertEqual(
                        (
                            exercise["minimum_reps"],
                            exercise["maximum_reps"],
                        ),
                        expected,
                    )

    def test_limited_equipment_templates_are_materialized_and_filtered(self):
        for template in list_templates():
            family = template["template_family"]
            if family == "dumbbells_bench":
                allowed = EQUIPMENT_CAPABILITIES[EquipmentLevel.DUMBBELLS_BENCH]
            elif family == "bodyweight_bands":
                allowed = EQUIPMENT_CAPABILITIES[EquipmentLevel.BODYWEIGHT_BANDS]
            else:
                continue
            for day in template["days"]:
                for exercise in day["exercises"]:
                    self.assertTrue(
                        set(exercise["equipment_requirements"]).issubset(allowed),
                        (template["id"], exercise["exercise_id"]),
                    )


class CommunityProgressionTests(unittest.TestCase):
    def calculate(self, **overrides):
        payload = {
            "min_reps": 4,
            "max_reps": 6,
            "current_target_reps": 4,
            "current_weight": 185,
            "set_1_reps": 4,
            "set_2_reps": 4,
            "consecutive_full_misses": 0,
            "weight_increment": 5,
        }
        payload.update(overrides)
        return calculate_next_prescription(**payload)

    def test_both_at_top_increase_weight_and_reset_target(self):
        result = self.calculate(
            current_target_reps=6, set_1_reps=6, set_2_reps=6
        )
        self.assertEqual(result.action, ProgressionAction.INCREASE_WEIGHT)
        self.assertEqual(result.next_weight, 190)
        self.assertEqual(result.next_target_reps, 4)

    def test_both_meet_target_increase_reps(self):
        result = self.calculate()
        self.assertEqual(result.action, ProgressionAction.INCREASE_REPS)
        self.assertEqual(result.next_weight, 185)
        self.assertEqual(result.next_target_reps, 5)

    def test_one_set_hits_target_holds(self):
        result = self.calculate(
            current_target_reps=6, set_1_reps=6, set_2_reps=5
        )
        self.assertEqual(result.action, ProgressionAction.HOLD)
        self.assertEqual(result.consecutive_full_misses, 0)

    def test_one_set_below_minimum_holds_without_miss(self):
        result = self.calculate(
            current_target_reps=5, set_1_reps=5, set_2_reps=3
        )
        self.assertEqual(result.action, ProgressionAction.HOLD)
        self.assertEqual(result.consecutive_full_misses, 0)

    def test_first_full_miss_warns(self):
        result = self.calculate(set_1_reps=3, set_2_reps=3)
        self.assertEqual(result.action, ProgressionAction.WARNING)
        self.assertEqual(result.consecutive_full_misses, 1)

    def test_second_full_miss_reduces_seven_and_half_percent(self):
        result = self.calculate(
            current_weight=140,
            min_reps=5,
            max_reps=7,
            current_target_reps=5,
            set_1_reps=4,
            set_2_reps=4,
            consecutive_full_misses=1,
        )
        self.assertEqual(result.action, ProgressionAction.REDUCE_WEIGHT)
        self.assertEqual(result.next_weight, 130)
        self.assertEqual(result.next_target_reps, 5)
        self.assertEqual(result.consecutive_full_misses, 0)

    def test_bodyweight_progression_uses_approved_next_variation(self):
        result = self.calculate(
            current_weight=0,
            current_target_reps=6,
            set_1_reps=6,
            set_2_reps=6,
            weight_increment=0,
            progression_ids=["band_resisted_push_up"],
        )
        self.assertEqual(result.action, ProgressionAction.PROGRESS_VARIATION)
        self.assertEqual(result.next_exercise_id, "band_resisted_push_up")

    def test_weight_rounding(self):
        self.assertEqual(round_to_available_increment(129.5, 5), 130)
        self.assertEqual(round_to_available_increment(223.2, 10), 220)
        self.assertEqual(round_to_available_increment(7.5, 2.5), 7.5)

    def test_deload_is_sixty_percent_and_does_not_progress(self):
        result = deload_prescription(
            normal_weight=185, min_reps=4, available_increment=5
        )
        self.assertEqual(result.action, ProgressionAction.DELOAD_HOLD)
        self.assertEqual(result.next_weight, 110)
        self.assertEqual(result.next_target_reps, 4)


class CommunityCheckInAndPainRulesTests(unittest.TestCase):
    def test_one_poor_recovery_week_does_not_deload(self):
        decision = evaluate_weekly_checkin(
            performance_trend="declining",
            recovery_rating="poor",
            previous_poor_recovery_streak=0,
            previous_declining_performance_streak=0,
        )
        self.assertEqual(decision.action, "monitor")
        self.assertEqual(decision.poor_recovery_streak, 1)

    def test_two_poor_recovery_weeks_trigger_deload(self):
        decision = evaluate_weekly_checkin(
            performance_trend="same",
            recovery_rating="poor",
            previous_poor_recovery_streak=1,
            previous_declining_performance_streak=0,
        )
        self.assertEqual(decision.action, "schedule_deload")

    def test_substitution_filters_pain_and_equipment(self):
        catalog = exercise_catalog()
        replacement = choose_approved_substitution(
            exercise=catalog["bb_bench_press"],
            pain_region="shoulder",
            equipment_level="full_gym",
            exercise_catalog=catalog,
        )
        self.assertIsNotNone(replacement)
        self.assertEqual(
            replacement["exercise_id"], "neutral_grip_dumbbell_press"
        )
        self.assertNotIn(
            "shoulder", replacement["contraindicated_pain_regions"]
        )

        limited = choose_approved_substitution(
            exercise=catalog["machine_chest_press"],
            pain_region="shoulder",
            equipment_level="bodyweight_bands",
            exercise_catalog=catalog,
        )
        self.assertIsNotNone(limited)
        self.assertTrue(
            set(limited["equipment_requirements"]).issubset(
                EQUIPMENT_CAPABILITIES[EquipmentLevel.BODYWEIGHT_BANDS]
            )
        )

    def test_domain_has_no_llm_or_program_agent_dependency(self):
        from app.community_programming import service

        source = inspect.getsource(service)
        self.assertNotIn("program_agent_v2", source)
        self.assertNotIn("openai", source.lower())
        self.assertNotIn("anthropic", source.lower())


if __name__ == "__main__":
    unittest.main()

