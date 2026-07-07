"""Tests for the goal-prescription layer: programs must actually differ by goal,
pain handling must be proportional, and intake answers must be respected."""
from __future__ import annotations

import unittest

from app.services import coaching_goal_anchors as ga
from app.services import coaching_goal_prescriptions as rx
from app.services import coaching_template_adapter as adapter
from app.services import coaching_template_library as lib
from app.services import coaching_template_matcher as matcher
from app.services.client_training_profile import (
    ClientTrainingProfile as P,
    build_client_training_profile,
)

_FULL_GYM = ("barbell", "dumbbell", "machine", "cable")


def _p(**kw):
    base = dict(goal="build_muscle", experience_level="one_to_three_years",
                days_per_week=4, equipment=_FULL_GYM,
                session_length="sixty_to_75", recent_consistency="three_to_four_per_week",
                recovery={"sleep": "seven_to_8", "stress": "low"})
    base.update(kw)
    return P(**base)


def _draft(profile, template_id="upper_lower_hypertrophy", **kw):
    template = lib.get_template(template_id)
    kw.setdefault("through_week", 1)
    return adapter.adapt_template_to_client(template, profile, rolling=False, **kw)


def _week1_exercises(draft):
    return [ex for wo in draft.weeks[0]["workouts"] for ex in wo["exercises"]]


class PrescriptionResolutionTests(unittest.TestCase):
    def test_each_goal_resolves(self):
        for goal in ("build_muscle", "get_stronger", "strength_and_size",
                     "lose_fat_keep_muscle", "recomp", "athletic_performance",
                     "weak_point", "limited_time", "home_training"):
            self.assertIsNotNone(rx.resolve_prescription(goal))

    def test_secondary_goal_blends_to_powerbuilding(self):
        p = rx.resolve_prescription("build_muscle", "get_stronger")
        self.assertEqual(p.goal, "strength_and_size")

    def test_secondary_goal_blends_to_recomp(self):
        p = rx.resolve_prescription("build_muscle", "lose_fat_keep_muscle")
        self.assertEqual(p.goal, "recomp")


class StrengthPrescriptionTests(unittest.TestCase):
    def test_strength_goal_gets_heavy_low_rep_mains(self):
        draft = _draft(_p(goal="get_stronger"))
        first_day = draft.weeks[0]["workouts"][0]["exercises"]
        main = first_day[0]
        # Failure protocol: every compound is 2 sets at 3-6 reps regardless of goal.
        self.assertEqual(main["reps"], "3-6")
        self.assertEqual(main["sets"], "2")
        # Strength still earns its long rests.
        self.assertEqual(main["rest_sec"], 300)

    def test_strength_goal_trims_isolation_slots(self):
        hyp = _week1_exercises(_draft(_p(goal="build_muscle")))
        strength = _week1_exercises(_draft(_p(goal="get_stronger")))
        self.assertLess(len(strength), len(hyp))

    def test_strength_reps_do_not_creep_up_in_build_weeks(self):
        draft = _draft(_p(goal="get_stronger"), through_week=4)
        w1_main = draft.weeks[0]["workouts"][0]["exercises"][0]["reps"]
        w4_main = draft.weeks[3]["workouts"][0]["exercises"][0]["reps"]
        self.assertEqual(w1_main, w4_main)  # load progression, not rep creep

    def test_reps_hold_across_build_weeks(self):
        # Failure protocol holds the rep range week to week; progression is by load.
        draft = _draft(_p(goal="build_muscle"), through_week=4)
        w1_main = draft.weeks[0]["workouts"][0]["exercises"][0]["reps"]
        w4_main = draft.weeks[3]["workouts"][0]["exercises"][0]["reps"]
        self.assertEqual(w1_main, w4_main)

    def test_goals_produce_different_programs_on_same_template(self):
        by_goal = {}
        for goal in ("build_muscle", "get_stronger", "lose_fat_keep_muscle", "athletic_performance"):
            exs = _week1_exercises(_draft(_p(goal=goal)))
            by_goal[goal] = tuple((e["name"], e["sets"], e["reps"], e["rest_sec"]) for e in exs)
        self.assertNotEqual(by_goal["build_muscle"], by_goal["get_stronger"])
        self.assertNotEqual(by_goal["build_muscle"], by_goal["lose_fat_keep_muscle"])
        self.assertNotEqual(by_goal["get_stronger"], by_goal["athletic_performance"])


class FatLossPrescriptionTests(unittest.TestCase):
    def test_fat_loss_tightens_isolation_rest(self):
        exs = _week1_exercises(_draft(_p(goal="lose_fat_keep_muscle")))
        iso = [e for e in exs if e.get("role") == rx.ROLE_ISOLATION]
        self.assertTrue(iso)
        self.assertTrue(all(e["rest_sec"] <= 75 for e in iso))

    def test_fat_loss_keeps_main_lifts_heavy(self):
        exs = _week1_exercises(_draft(_p(goal="lose_fat_keep_muscle")))
        main = exs[0]
        self.assertGreaterEqual(main["rest_sec"], 180)


class IntensityComfortTests(unittest.TestCase):
    def test_failure_novice_never_told_to_train_to_failure(self):
        draft = _draft(_p(intensity_comfort="does_not_know_failure"))
        for ex in _week1_exercises(draft):
            self.assertNotIn("to failure", ex["notes"].lower())
            self.assertIn("reps left in the tank", ex["notes"].lower())


class PainSeverityTests(unittest.TestCase):
    def test_unrelated_pain_flags_do_not_deepen_regression(self):
        # Shoulder + wrist pain must not touch the squat pattern.
        entry, reason = ga.choose_injury_aware_exercise(
            substitution_group="squat",
            current_id="back_squat",
            current_name="Barbell Back Squat",
            pain_flags=("shoulder", "wrist"),
            anchors=(),
            experience_level="one_to_three_years",
            equipment_tokens=set(_FULL_GYM),
        )
        self.assertIsNone(entry)
        self.assertIsNone(reason)

    def test_mild_pain_keeps_exercise_with_note(self):
        entry, reason = ga.choose_injury_aware_exercise(
            substitution_group="squat",
            current_id="back_squat",
            current_name="Barbell Back Squat",
            pain_flags=("knee",),
            anchors=(),
            experience_level="one_to_three_years",
            equipment_tokens=set(_FULL_GYM),
            pain_severity={"knee": "mild"},
        )
        self.assertIsNone(entry)  # keep the lift; the note carries the guidance

    def test_moderate_pain_regresses_one_step(self):
        entry, _ = ga.choose_injury_aware_exercise(
            substitution_group="squat",
            current_id="back_squat",
            current_name="Barbell Back Squat",
            pain_flags=("knee",),
            anchors=(),
            experience_level="one_to_three_years",
            equipment_tokens=set(_FULL_GYM),
            pain_severity={"knee": "moderate"},
        )
        self.assertIsNotNone(entry)
        self.assertEqual(entry.id, ga.REGRESSION_CHAINS["squat"][1])

    def test_severe_pain_regresses_two_steps(self):
        entry, _ = ga.choose_injury_aware_exercise(
            substitution_group="squat",
            current_id="back_squat",
            current_name="Barbell Back Squat",
            pain_flags=("knee",),
            anchors=(),
            experience_level="one_to_three_years",
            equipment_tokens=set(_FULL_GYM),
            pain_severity={"knee": "severe"},
        )
        self.assertIsNotNone(entry)
        self.assertEqual(entry.id, ga.REGRESSION_CHAINS["squat"][2])


class WeakPointTests(unittest.TestCase):
    def test_weak_point_accessories_flagged_as_priority(self):
        boosted = _week1_exercises(_draft(_p(weak_points=("shoulders",))))
        # Volume is fixed at 2 sets under the failure protocol, so weak points are
        # emphasized through the coaching note (and ordering), not extra sets.
        self.assertTrue(all(int(e["sets"]) == 2 for e in boosted))
        self.assertTrue(any("priority area" in e["notes"].lower() for e in boosted))


class RecoveryGradingTests(unittest.TestCase):
    def test_single_stressor_does_not_cut_volume(self):
        calm = _week1_exercises(_draft(_p()))
        stressed = _week1_exercises(_draft(_p(recovery={"sleep": "seven_to_8", "stress": "high"})))
        self.assertEqual(
            sum(int(e["sets"]) for e in calm),
            sum(int(e["sets"]) for e in stressed),
        )

    def test_volume_is_fixed_under_failure_protocol(self):
        # Every exercise is 2 sets, so recovery is managed via load/effort, not by
        # cutting set volume — even under multiple recovery stressors.
        calm = _week1_exercises(_draft(_p()))
        wrecked = _week1_exercises(_draft(_p(recovery={"sleep": "under_5", "stress": "high"})))
        self.assertTrue(all(int(e["sets"]) == 2 for e in calm))
        self.assertEqual(
            sum(int(e["sets"]) for e in wrecked),
            sum(int(e["sets"]) for e in calm),
        )


class ProfileIntakeTests(unittest.TestCase):
    def test_intake_consistency_wins_over_empty_app_history(self):
        snapshot = {
            "intake": {
                "primary_goal": "get_stronger",
                "training_days": ["mon", "tue", "thu", "fri", "sat"],
                "equipment": list(_FULL_GYM),
                "extra": {"recent_consistency": "five_plus_per_week", "days_per_week": 5},
            },
            "profile": {},
            "activity": {"completed_workouts_last_28_days": 0},
            "lifts": [],
        }
        profile = build_client_training_profile(snapshot)
        self.assertEqual(profile.recent_consistency, "five_plus_per_week")

    def test_missing_intake_consistency_falls_back_to_app_history(self):
        snapshot = {
            "intake": {"primary_goal": "build_muscle", "training_days": ["mon", "wed"], "extra": {}},
            "profile": {},
            "activity": {"completed_workouts_last_28_days": 0},
            "lifts": [],
        }
        profile = build_client_training_profile(snapshot)
        self.assertEqual(profile.recent_consistency, "inconsistent_restart")

    def test_secondary_goal_and_pain_severity_parsed(self):
        snapshot = {
            "intake": {
                "primary_goal": "build_muscle",
                "training_days": ["mon", "wed", "fri"],
                "extra": {
                    "secondary_goal": "get_stronger",
                    "pain_flags": ["knee", "shoulder"],
                    "pain_severity": {"knee": "mild", "shoulder": "severe", "hip": "mild"},
                },
            },
            "profile": {},
            "activity": {},
            "lifts": [],
        }
        profile = build_client_training_profile(snapshot)
        self.assertEqual(profile.secondary_goal, "get_stronger")
        self.assertEqual(profile.pain_severity, {"knee": "mild", "shoulder": "severe"})


class MatcherGoalRoutingTests(unittest.TestCase):
    def test_fat_loss_4day_prefers_structural_match_not_only_goal_name(self):
        m = matcher.match_template(_p(goal="lose_fat_keep_muscle"))
        self.assertIn(m.template_id, {
            "body_recomposition", "fat_loss_4_day", "upper_lower_hypertrophy",
            "fat_loss_3_day", "fat_loss_5_day",
        })

    def test_recomp_4day_structure_first_not_forced_body_recomp(self):
        m = matcher.match_template(_p(goal="recomp"))
        self.assertIn(m.template_id, {
            "body_recomposition", "upper_lower_hypertrophy", "recomp_4_day",
            "recomp_5_day", "full_body_recomp_3",
        })

    def test_strength_intermediate_4day_gets_strength_compatible_structure(self):
        m = matcher.match_template(_p(goal="get_stronger"))
        self.assertIn(m.template_id, {
            "upper_lower_hypertrophy", "upper_lower_strength_4", "strength_4_day",
            "powerbuilding",
        })

    def test_strength_advanced_5day_gets_powerbuilding(self):
        m = matcher.match_template(_p(goal="get_stronger",
                                      experience_level="three_plus_years",
                                      days_per_week=5,
                                      recent_consistency="five_plus_per_week"))
        self.assertEqual(m.template_id, "powerbuilding")

    def test_athletic_gym_client_not_routed_to_bodyweight(self):
        m = matcher.match_template(_p(goal="athletic_performance"))
        self.assertNotEqual(m.template_id, "bodyweight_anywhere")


if __name__ == "__main__":
    unittest.main()
