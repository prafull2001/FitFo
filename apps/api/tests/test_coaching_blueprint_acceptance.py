"""Acceptance tests: flexible blueprints, goal overlays, days/week adaptation."""
from __future__ import annotations

import unittest

from app.services import coaching_plan_delivery as cpd
from app.services import coaching_template_adapter as adapter
from app.services import coaching_template_library as lib
from app.services import coaching_template_matcher as matcher
from app.services.client_training_profile import ClientTrainingProfile as P

_FULL_GYM = ("barbell", "dumbbell", "machine", "cable")


def _p(**kw):
    base = dict(
        goal="recomp",
        experience_level="one_to_three_years",
        days_per_week=4,
        equipment=_FULL_GYM,
        session_length="sixty_to_75",
        recent_consistency="three_to_four_per_week",
        recovery={"sleep": "seven_to_8", "stress": "low"},
    )
    base.update(kw)
    return P(**base)


def _draft(profile, template_id=None):
    tid = template_id or matcher.match_template(profile).template_id
    template = lib.get_template(tid)
    return adapter.adapt_template_to_client(template, profile, rolling=False, through_week=1)


class SameGoalDifferentDaysTests(unittest.TestCase):
    def test_recomp_produces_matching_day_counts(self):
        for days in (3, 4, 5):
            with self.subTest(days=days):
                d = _draft(_p(days_per_week=days))
                self.assertEqual(d.sessions_per_week, days)


class GoalOverlayTests(unittest.TestCase):
    def test_recomp_includes_cardio_and_overlay_metadata(self):
        d = _draft(_p(goal="recomp"))
        meta = d.metadata.get("program_metadata") or {}
        self.assertEqual(meta.get("goal_overlay"), "recomp")
        cardio = str(d.metadata.get("cardio_rules", {})).lower()
        self.assertIn("step", cardio)

    def test_fat_loss_preserves_strength_and_deficit_guidance(self):
        d = _draft(_p(goal="lose_fat_keep_muscle"))
        meta = d.metadata.get("program_metadata") or {}
        self.assertEqual(meta.get("goal_overlay"), "lose_fat_keep_muscle")
        nutrition = d.metadata.get("nutrition_pairing") or {}
        self.assertIn("deficit", str(nutrition.get("phase", "")).lower())

    def test_muscle_gain_surplus_metadata(self):
        d = _draft(_p(goal="build_muscle", days_per_week=5))
        nutrition = d.metadata.get("nutrition_pairing") or {}
        self.assertIn("surplus", str(nutrition).lower())


class RestrictionTests(unittest.TestCase):
    def test_avoid_barbell_squat_respected(self):
        d = _draft(_p(exercises_to_avoid=("barbell_squat",)))
        names = [
            ex["name"].lower()
            for w in d.weeks for wo in w["workouts"] for ex in wo["exercises"]
        ]
        self.assertFalse(any("barbell back squat" in n for n in names))

    def test_home_dumbbell_no_silent_machine_only(self):
        d = _draft(_p(equipment=("barbell", "dumbbell"), days_per_week=3))
        self.assertTrue(d.adaptation_summary or d.warnings)


class ReviewMetadataTests(unittest.TestCase):
    def test_program_metadata_present(self):
        d = _draft(_p())
        meta = d.metadata.get("program_metadata") or {}
        for key in (
            "base_template_id", "selected_split", "goal_overlay",
            "adaptation_summary", "personalization_summary", "warnings",
        ):
            self.assertIn(key, meta)

    def test_build_template_first_includes_metadata(self):
        snap = {
            "intake": {
                "primary_goal": "recomp",
                "training_days": ["mon", "wed", "fri", "sat"],
                "equipment": list(_FULL_GYM),
                "extra": {"days_per_week": 4},
            },
            "profile": {},
            "activity": {},
            "lifts": [],
        }
        payload, info = cpd.build_template_first_program(snap)
        self.assertIn("program_metadata", info)
        self.assertEqual(payload["sessions_per_week"], 4)


if __name__ == "__main__":
    unittest.main()
