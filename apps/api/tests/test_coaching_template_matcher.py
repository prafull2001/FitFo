from __future__ import annotations

import unittest

from app.services import coaching_template_matcher as matcher
from app.services.client_training_profile import ClientTrainingProfile as P


def _p(**kw):
    base = dict(goal="build_muscle", experience_level="three_to_twelve_months",
                days_per_week=3, equipment=("barbell", "dumbbell", "machine", "cable"),
                session_length="sixty_to_75", recent_consistency="three_to_four_per_week",
                recovery={"sleep": "seven_to_8", "stress": "low"})
    base.update(kw)
    return P(**base)


class MatcherTests(unittest.TestCase):
    def test_beginner_3day_fullgym_build(self):
        m = matcher.match_template(_p())
        self.assertEqual(m.template_id, "foundation_hypertrophy")

    def test_intermediate_4day_fullgym(self):
        m = matcher.match_template(_p(experience_level="one_to_three_years", days_per_week=4))
        self.assertEqual(m.template_id, "upper_lower_hypertrophy")

    def test_advanced_6day_good_recovery_ppl(self):
        m = matcher.match_template(_p(experience_level="three_plus_years", days_per_week=6,
                                      recent_consistency="five_plus_per_week"))
        self.assertEqual(m.template_id, "push_pull_legs_hypertrophy")

    def test_home_dumbbells(self):
        m = matcher.match_template(_p(equipment=("adjustable_dumbbells", "bench"), days_per_week=4))
        self.assertEqual(m.template_id, "home_dumbbell_hypertrophy")

    def test_under_45_minimalist(self):
        m = matcher.match_template(_p(session_length="under_45"))
        self.assertEqual(m.template_id, "minimalist_hypertrophy")

    def test_full_gym_under_45_routes_to_minimalist_over_bodyweight(self):
        # A full-gym client wanting short sessions belongs on minimalist even
        # when a 4-day bodyweight/upper-lower plan matches their day count.
        m = matcher.match_template(_p(
            equipment=("full_commercial_gym", "barbell", "dumbbells", "machines", "cables"),
            experience_level="one_to_three_years", days_per_week=4,
            session_length="under_45"))
        self.assertEqual(m.template_id, "minimalist_hypertrophy")

    def test_bodyweight_only_under_45_stays_bodyweight(self):
        # No gym: bodyweight_anywhere must still win over minimalist (full gym).
        m = matcher.match_template(_p(
            equipment=("bodyweight_only", "bands"), days_per_week=4,
            session_length="under_45"))
        self.assertEqual(m.template_id, "bodyweight_anywhere")

    def test_home_under_45_respects_equipment_not_full_gym(self):
        # Adjustable dumbbells + bench: short sessions must respect home/bodyweight
        # logic and never route to the full-gym minimalist plan.
        m = matcher.match_template(_p(
            equipment=("adjustable_dumbbells", "bench"), days_per_week=4,
            session_length="under_45"))
        self.assertNotEqual(m.template_id, "minimalist_hypertrophy")
        self.assertIn(m.template_id, {"home_dumbbell_hypertrophy", "bodyweight_anywhere"})

    def test_weak_point_advanced_specialization(self):
        m = matcher.match_template(_p(goal="weak_point", experience_level="three_plus_years",
                                      days_per_week=5, weak_points=("back",)))
        self.assertEqual(m.template_id, "advanced_hypertrophy_specialization")

    def test_low_consistency_penalizes_6day(self):
        m = matcher.match_template(_p(experience_level="three_plus_years", days_per_week=6,
                                      recent_consistency="inconsistent_restart"))
        self.assertNotEqual(m.template_id, "push_pull_legs_hypertrophy")
        self.assertTrue(any("consistency" in w.lower() or "frequency" in w.lower()
                            for w in m.warnings + m.required_adaptations))

    def test_bodyweight_only(self):
        m = matcher.match_template(_p(equipment=("bodyweight_only", "bands"), days_per_week=4))
        self.assertEqual(m.template_id, "bodyweight_anywhere")

    def test_poor_recovery_adds_adaptation(self):
        m = matcher.match_template(_p(experience_level="three_plus_years", days_per_week=6,
                                      recent_consistency="five_plus_per_week",
                                      recovery={"sleep": "under_5", "stress": "high"}))
        self.assertTrue(m.required_adaptations)

    def test_match_has_reasons(self):
        m = matcher.match_template(_p())
        self.assertTrue(m.reasons)

    def test_bodyweight_client_never_routed_to_full_gym(self):
        # Off-nominal: 6-day bodyweight-only advanced client must NOT get a
        # full-gym split just because the day count lines up.
        m = matcher.match_template(_p(equipment=("bodyweight_only", "bands"),
                                      experience_level="three_plus_years", days_per_week=6,
                                      recent_consistency="five_plus_per_week"))
        self.assertEqual(m.template_id, "bodyweight_anywhere")

    def test_home_client_not_routed_to_full_gym_minimalist(self):
        # Off-nominal: a home client wanting short sessions must not be routed
        # to the full-gym minimalist plan; equipment outranks session length.
        m = matcher.match_template(_p(equipment=("adjustable_dumbbells", "bench"),
                                      goal="limited_time", session_length="under_45",
                                      days_per_week=3))
        self.assertNotEqual(m.template_id, "minimalist_hypertrophy")
        self.assertIn(m.template_id, {"home_dumbbell_hypertrophy", "bodyweight_anywhere"})

    def test_keep_upper_lower_split_prefers_upper_lower_template(self):
        m = matcher.match_template(_p(
            experience_level="one_to_three_years",
            days_per_week=4,
            current_split="upper_lower",
            keep_current_split=True,
        ))
        self.assertEqual(m.template_id, "upper_lower_hypertrophy")
        self.assertTrue(any("split" in r.lower() for r in m.reasons))

    def test_full_gym_client_not_routed_to_bodyweight_when_keeping_split(self):
        m = matcher.match_template(_p(
            equipment=("full_commercial_gym", "barbell", "dumbbells", "machines", "cables"),
            days_per_week=4,
            current_split="upper_lower",
            keep_current_split=True,
        ))
        self.assertNotEqual(m.template_id, "bodyweight_anywhere")


if __name__ == "__main__":
    unittest.main()
