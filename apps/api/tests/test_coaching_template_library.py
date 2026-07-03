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
    def test_seed_contains_29_blueprints(self):
        self.assertEqual(len(lib.get_templates()), 29)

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
        self.assertTrue(len(lib.list_templates_for_creator("jacob")) >= 29)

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

    def test_days_per_week_matches_distinct_session_count(self):
        # The seed encodes one distinct session per training day; days_per_week
        # must equal the number of distinct days, and every block is >= 4 weeks.
        for t in lib.get_templates():
            self.assertEqual(
                len(t.days), t.days_per_week,
                f"{t.template_id}: {len(t.days)} days != days_per_week {t.days_per_week}",
            )
            self.assertGreaterEqual(t.length_weeks, 4)

    def test_normalize_template_roundtrips_dict(self):
        raw = {
            "template_id": "demo_block",
            "days_per_week": 2,
            "days": [
                {
                    "day_name": "Day 1",
                    "exercises": [
                        {"exercise_name": "Barbell Back Squat", "exercise_id": "back_squat",
                         "muscle_groups": ["legs"], "sets": 3, "rep_range": "5-9"},
                    ],
                },
                {"day_name": "Day 2", "exercises": [
                    {"exercise_name": "Lat Pulldown", "exercise_id": "lat_pulldown"},
                ]},
            ],
        }
        t = lib.normalize_template(raw)
        self.assertEqual(t.template_id, "demo_block")
        self.assertEqual(t.creator_id, lib.JACOB_CREATOR_ID)  # default filled
        self.assertEqual(len(t.days), 2)
        self.assertEqual(t.days[1].day_index, 1)  # defaults to enumeration index
        first = t.days[0].exercises[0]
        self.assertEqual(first.exercise_id, "back_squat")
        self.assertEqual(first.muscle_groups, ("legs",))
        self.assertTrue(first.is_required)  # default
        # A normalized template still validates against the catalog.
        self.assertEqual(lib.validate_template_against_exercise_catalog(t), [])


if __name__ == "__main__":
    unittest.main()
