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


class DayCountReconciliationTests(unittest.TestCase):
    """A client must never get more workouts than days they can train."""

    def test_stated_days_capped_by_available_days(self):
        # Says 6 days/week but only lists 5 available training days -> 5 workouts.
        p = _p(days_per_week=6, available_days=(0, 1, 2, 4, 5))
        d = _draft(p)
        self.assertEqual(d.sessions_per_week, 5)
        self.assertEqual(len(d.weeks[0]["workouts"]), 5)

    def test_requested_days_never_exceeded(self):
        for days in (3, 4, 5, 6):
            with self.subTest(days=days):
                avail = tuple(range(days))
                d = _draft(_p(days_per_week=days, available_days=avail))
                self.assertEqual(len(d.weeks[0]["workouts"]), days)

    def test_no_two_workouts_share_a_weekday(self):
        p = _p(days_per_week=6, available_days=(0, 1, 2, 4, 5))
        d = _draft(p)
        weekdays = [wo["weekday"] for wo in d.weeks[0]["workouts"]]
        self.assertEqual(len(weekdays), len(set(weekdays)))


class ExpansionVarietyTests(unittest.TestCase):
    """Expanding a split must not stack identical accessory days."""

    def test_expanded_week_has_unique_day_names(self):
        # Force a 3-day blueprint to expand to 6 days.
        template = lib.get_template("ppl_3_day") or lib.get_template("foundation_hypertrophy")
        p = _p(days_per_week=6, available_days=(0, 1, 2, 3, 4, 5), weak_points=("back",))
        d = adapter.adapt_template_to_client(template, p, rolling=False, through_week=1)
        names = [wo["name"].strip().lower() for wo in d.weeks[0]["workouts"]]
        self.assertEqual(len(names), len(set(names)), f"duplicate day names: {names}")

    def test_expansion_beyond_one_day_repeats_the_cycle(self):
        # 3-day PPL to 5 days should include second exposures of the template's
        # own days, not multiple copies of one specialization day.
        template = lib.get_template("ppl_3_day")
        if template is None:
            self.skipTest("ppl_3_day not in library")
        p = _p(days_per_week=5, available_days=(0, 1, 2, 3, 4))
        d = adapter.adapt_template_to_client(template, p, rolling=False, through_week=1)
        names = [wo["name"].lower() for wo in d.weeks[0]["workouts"]]
        self.assertEqual(len(names), 5)
        self.assertTrue(
            any("exposure" in n for n in names),
            f"expected second-exposure days when stretching by 2, got: {names}",
        )

    def test_matcher_prefers_native_day_count_over_big_stretch(self):
        # A 5-day client should get a blueprint within 1 day of native, never a
        # 3-day plan inflated by 2+.
        m = matcher.match_template(_p(days_per_week=5, available_days=(0, 1, 2, 4, 5)))
        chosen = lib.get_template(m.template_id)
        self.assertIsNotNone(chosen)
        self.assertLessEqual(
            abs(chosen.days_per_week - 5), 1,
            f"matcher chose {m.template_id} (native {chosen.days_per_week}) for a 5-day client",
        )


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
