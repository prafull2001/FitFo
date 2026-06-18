from __future__ import annotations

import unittest

from app.data import exercise_catalog as cat


class NormalizationTests(unittest.TestCase):
    def test_normalize_name_strips_punctuation_and_case(self) -> None:
        self.assertEqual(cat.normalize_name("  Incline Dumbbell-Press!! "), "incline dumbbell press")

    def test_normalize_name_handles_non_strings(self) -> None:
        self.assertEqual(cat.normalize_name(None), "")
        self.assertEqual(cat.normalize_name(123), "")

    def test_normalize_equipment_aliases(self) -> None:
        self.assertEqual(cat.normalize_equipment("dumbbells"), "dumbbell")
        self.assertEqual(cat.normalize_equipment("DB"), "dumbbell")
        self.assertEqual(cat.normalize_equipment("no equipment"), "bodyweight")
        self.assertIsNone(cat.normalize_equipment("spaceship"))

    def test_normalize_equipment_list_dedupes(self) -> None:
        self.assertEqual(
            cat.normalize_equipment_list(["dumbbells", "db", "bench"]),
            ["dumbbell", "bench"],
        )


class MatcherTests(unittest.TestCase):
    def test_match_by_id(self) -> None:
        match = cat.match_exercise("db_bench_press")
        assert match is not None
        self.assertEqual(match.method, "id")
        self.assertEqual(match.entry.name, "Dumbbell Bench Press")

    def test_match_exact_alias(self) -> None:
        match = cat.match_exercise("tricep pushdowns")
        assert match is not None
        self.assertEqual(match.entry.id, "tricep_pushdown")
        self.assertIn(match.method, {"exact", "fuzzy"})

    def test_match_fuzzy_word_order_and_extra_words(self) -> None:
        match = cat.match_exercise("incline db press")
        assert match is not None
        self.assertEqual(match.entry.id, "incline_db_press")

    def test_match_nordic_curl_aliases(self) -> None:
        for query in ("nordic curls", "nordic hamstring curl", "natural leg curl"):
            match = cat.match_exercise(query)
            assert match is not None, query
            self.assertEqual(match.entry.id, "nordic_curl")

    def test_match_returns_none_for_garbage(self) -> None:
        self.assertIsNone(cat.match_exercise("xyzzy floob machine"))

    def test_match_returns_none_for_empty(self) -> None:
        self.assertIsNone(cat.match_exercise(""))
        self.assertIsNone(cat.match_exercise(None))

    def test_unknown_id_falls_back_to_fuzzy_name(self) -> None:
        # An invalid id that still reads like a real exercise should resolve by name.
        match = cat.match_exercise("bench press")
        assert match is not None
        self.assertEqual(match.entry.coarse_group, "chest")


class CatalogIntegrityTests(unittest.TestCase):
    def test_ids_are_unique(self) -> None:
        ids = [e.id for e in cat.get_catalog()]
        self.assertEqual(len(ids), len(set(ids)))

    def test_every_entry_has_valid_group_and_equipment(self) -> None:
        valid_groups = set(cat.PLAN_MUSCLE_GROUPS) | {"core"}
        for e in cat.get_catalog():
            self.assertIn(e.coarse_group, valid_groups, e.id)
            for eq in e.equipment:
                self.assertIn(eq, cat.KNOWN_EQUIPMENT, f"{e.id}:{eq}")
            self.assertGreaterEqual(e.default_sets, 1)
            self.assertLessEqual(e.default_sets, 6)
            self.assertGreaterEqual(e.default_rest_sec, 30)
            self.assertLessEqual(e.default_rest_sec, 300)


class FilterTests(unittest.TestCase):
    def test_filter_by_muscle_group(self) -> None:
        chest = cat.filter_candidates(muscle_groups=["chest"])
        self.assertTrue(chest)
        self.assertTrue(all(e.coarse_group == "chest" for e in chest))

    def test_filter_arms_includes_biceps_and_triceps(self) -> None:
        arms = cat.filter_candidates(muscle_groups=["arms"])
        names = {e.id for e in arms}
        self.assertIn("barbell_curl", names)
        self.assertIn("tricep_pushdown", names)

    def test_equipment_filter_is_soft(self) -> None:
        # Bodyweight-only request still returns push-ups, not an empty list.
        bw = cat.filter_candidates(muscle_groups=["chest"], equipment=["bodyweight"])
        self.assertTrue(any(e.id == "push_up" for e in bw))

    def test_empty_filters_return_full_catalog_capped(self) -> None:
        everything = cat.filter_candidates(limit=1000)
        self.assertEqual(len(everything), len(cat.get_catalog()))

    def test_plan_muscle_groups_drops_core(self) -> None:
        entries = [
            cat.get_by_id("bb_bench_press"),
            cat.get_by_id("plank"),
            cat.get_by_id("barbell_curl"),
        ]
        groups = cat.plan_muscle_groups_for([e for e in entries if e])
        self.assertIn("chest", groups)
        self.assertIn("arms", groups)
        self.assertNotIn("core", groups)


if __name__ == "__main__":
    unittest.main()


import os
from unittest.mock import patch


class AdapterFlagTests(unittest.TestCase):
    def setUp(self):
        import app.data.exercise_catalog as _mod
        _mod._reset_catalog_state()

    def tearDown(self):
        import app.data.exercise_catalog as _mod
        _mod._reset_catalog_state()

    def test_flag_off_uses_hardcoded_catalog(self):
        import app.data.exercise_catalog as mod
        with patch.dict(os.environ, {"EXERCISE_CATALOG_FROM_DB": ""}, clear=False):
            # Ensure the flag is absent/empty so hardcoded path is taken
            os.environ.pop("EXERCISE_CATALOG_FROM_DB", None)
            mod._reset_catalog_state()
            catalog = mod.get_catalog()
        self.assertGreater(len(catalog), 0)
        ids = {e.id for e in catalog}
        self.assertIn("bb_bench_press", ids)

    def test_flag_on_uses_db_catalog(self):
        from app.data.exercise_catalog import ExerciseEntry
        fake_entry = ExerciseEntry(
            "fake_ex", "Fake Exercise", "chest", ("dumbbell",),
            ("fake alias",), "isolation", 3, 10, 90
        )
        with patch.dict(os.environ, {"EXERCISE_CATALOG_FROM_DB": "1"}):
            with patch(
                "app.data.exercise_catalog._load_db_catalog",
                return_value=(fake_entry,),
            ):
                import app.data.exercise_catalog as mod
                mod._reset_catalog_state()
                catalog = mod.get_catalog()
        self.assertEqual(len(catalog), 1)
        self.assertEqual(catalog[0].id, "fake_ex")

    def test_flag_on_falls_back_when_db_fails(self):
        with patch.dict(os.environ, {"EXERCISE_CATALOG_FROM_DB": "1"}):
            with patch(
                "app.data.exercise_catalog._load_db_catalog",
                side_effect=RuntimeError("DB offline"),
            ):
                import app.data.exercise_catalog as mod
                mod._reset_catalog_state()
                catalog = mod.get_catalog()
        self.assertGreater(len(catalog), 10)
        ids = {e.id for e in catalog}
        self.assertIn("bb_bench_press", ids)
