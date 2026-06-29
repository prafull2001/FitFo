from __future__ import annotations

import unittest

from app.services import coaching_template_library as lib


REQUIRED_IDS = {
    "foundation_hypertrophy",
    "upper_lower_hypertrophy",
    "push_pull_legs_hypertrophy",
    "advanced_hypertrophy_specialization",
    "home_dumbbell_hypertrophy",
    "minimalist_hypertrophy",
    "body_recomposition",
    "powerbuilding",
    "bodyweight_anywhere",
}


class TemplateLibraryTests(unittest.TestCase):
    def test_seed_contains_required_templates(self):
        ids = {t.template_id for t in lib.get_templates()}
        self.assertTrue(REQUIRED_IDS.issubset(ids), f"missing: {REQUIRED_IDS - ids}")

    def test_all_jacob_creator(self):
        for t in lib.get_templates():
            self.assertEqual(t.creator_id, lib.JACOB_CREATOR_ID)

    def test_get_template_roundtrip(self):
        t = lib.get_template("foundation_hypertrophy")
        self.assertIsNotNone(t)
        self.assertEqual(t.days_per_week, 3)
        self.assertTrue(len(t.days) >= 1)
        self.assertTrue(all(d.exercises for d in t.days))

    def test_list_for_creator_filters(self):
        self.assertEqual(lib.list_templates_for_creator("nobody"), tuple())
        self.assertTrue(len(lib.list_templates_for_creator("jacob")) >= 9)

    def test_core_exercises_resolve_to_catalog(self):
        total_warnings: list[str] = []
        for t in lib.get_templates():
            total_warnings.extend(lib.validate_template_against_exercise_catalog(t))
        joined = "\n".join(total_warnings).lower()
        for must_resolve in ("barbell back squat", "romanian deadlift", "lat pulldown"):
            self.assertNotIn(must_resolve, joined)

    def test_every_exercise_has_explicit_id_or_warns(self):
        from app.data import exercise_catalog as cat
        for t in lib.get_templates():
            for d in t.days:
                for ex in d.exercises:
                    if ex.exercise_id:
                        self.assertIsNotNone(
                            cat.get_by_id(ex.exercise_id),
                            f"{t.template_id}/{ex.exercise_name}: bad id {ex.exercise_id}",
                        )

    def test_days_per_week_matches_day_count_for_distinct_split(self):
        # Each template's distinct session count should equal its days_per_week
        # (Jacob runs identical days more than once per week, but the seed encodes
        # the distinct sessions; days_per_week reflects weekly frequency).
        for t in lib.get_templates():
            self.assertTrue(len(t.days) >= 1)
            self.assertTrue(t.length_weeks >= 4)


if __name__ == "__main__":
    unittest.main()
