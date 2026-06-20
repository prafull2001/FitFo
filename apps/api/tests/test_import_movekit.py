from __future__ import annotations

import json
import unittest
from pathlib import Path

from scripts.import_movekit import (
    MoveKitExercise,
    _trigram_similarity,
    classify_match,
    filter_dev_copy,
    is_dev_copy,
    normalize_slug,
    parse_metadata,
    strip_equipment,
)


class NormalizeSlugTests(unittest.TestCase):
    def test_kebab_to_underscore(self):
        self.assertEqual(normalize_slug("barbell-bench-press"), "barbell_bench_press")

    def test_spaces(self):
        self.assertEqual(normalize_slug("Band Row"), "band_row")

    def test_already_clean(self):
        self.assertEqual(normalize_slug("deadlift"), "deadlift")


class StripEquipmentTests(unittest.TestCase):
    def test_strips_barbell(self):
        self.assertEqual(strip_equipment("barbell_bench_press"), "bench_press")

    def test_strips_dumbbell(self):
        self.assertEqual(strip_equipment("dumbbell_lateral_raise"), "lateral_raise")

    def test_strips_db(self):
        self.assertEqual(strip_equipment("db_row"), "row")

    def test_strips_cable(self):
        self.assertEqual(strip_equipment("cable_fly"), "fly")

    def test_no_equipment_token_unchanged(self):
        self.assertEqual(strip_equipment("deadlift"), "deadlift")


class DevCopyTests(unittest.TestCase):
    def test_detects_in_your_app(self):
        self.assertTrue(is_dev_copy("Great for use in your app"))

    def test_detects_for_app(self):
        self.assertTrue(is_dev_copy("for app builders"))

    def test_detects_fitness_app(self):
        self.assertTrue(is_dev_copy("Perfect for fitness app content"))

    def test_clean_benefit_passes(self):
        self.assertFalse(is_dev_copy("Keeps shoulders packed during the pull"))

    def test_filter_removes_dev_items(self):
        items = [
            "Builds posterior chain strength.",
            "Great for fitness app thumbnails.",
            "Improves hip hinge mechanics.",
        ]
        result = filter_dev_copy(items)
        self.assertEqual(result, [
            "Builds posterior chain strength.",
            "Improves hip hinge mechanics.",
        ])


class ClassifyMatchTests(unittest.TestCase):
    def test_exact_id_match(self):
        existing = {"barbell_bench_press", "db_bench_press"}
        matched_id, quality, canonical = classify_match(
            "barbell-bench-press", existing, {}
        )
        self.assertEqual(matched_id, "barbell_bench_press")
        self.assertEqual(quality, "exact")
        self.assertIsNone(canonical)

    def test_alias_match(self):
        existing = {"bb_bench_press"}
        alias_map = {"barbell_bench_press": "bb_bench_press"}
        matched_id, quality, _ = classify_match(
            "barbell-bench-press", existing, alias_map
        )
        self.assertEqual(matched_id, "bb_bench_press")
        self.assertEqual(quality, "exact")

    def test_equipment_variant(self):
        existing = {"bb_bench_press"}
        matched_id, quality, _ = classify_match(
            "dumbbell-bench-press", existing, {}
        )
        # "dumbbell_bench_press" → strips "dumbbell" → "bench_press"
        # "bb_bench_press" → strips "bb" → "bench_press"
        self.assertEqual(quality, "equipment_variant")
        self.assertEqual(matched_id, "bb_bench_press")

    def test_new_exercise(self):
        existing = {"squat", "deadlift", "bench_press"}
        matched_id, quality, _ = classify_match(
            "cable-pull-through", existing, {}
        )
        self.assertIsNone(matched_id)
        self.assertEqual(quality, "new")

    def test_trigram_similarity_exact(self):
        score = _trigram_similarity("barbell_squat", "barbell_squat")
        self.assertAlmostEqual(score, 1.0, places=5)

    def test_trigram_similarity_unrelated(self):
        score = _trigram_similarity("squat", "bicep_curl")
        self.assertLess(score, 0.4)


class ParseMetadataTests(unittest.TestCase):
    def test_parses_and_cleans(self, tmp_path=None):
        import tempfile, os
        td = tempfile.mkdtemp()
        sample = [{
            "slug": "barbell-bench-press",
            "name": "Barbell Bench Press",
            "primaryMuscles": ["Chest"],
            "secondaryMuscles": ["Triceps"],
            "equipment": ["Barbell"],
            "movementPattern": ["Push"],
            "durationSeconds": None,
            "benefits": [
                "Builds chest mass.",
                "Great for fitness app thumbnails.",
            ],
            "useCases": ["For coaching platforms."],
            "instructions": ["Lie on bench.", "Press bar up."],
            "commonMistakes": ["Flaring elbows.", "Library cover mistake."],
            "shortDescription": "A compound chest press.",
            "longDescription": "User para.\n\nFor app and content use, discard.",
            "tags": ["chest"],
            "difficulty": "intermediate",
            "posterFile": "posters/barbell-bench-press.webp",
            "videoFile": "barbell-bench-press.mp4",
        }]
        path = Path(td) / "metadata.json"
        path.write_text(json.dumps(sample))

        exercises = parse_metadata(path)

        self.assertEqual(len(exercises), 1)
        ex = exercises[0]
        self.assertEqual(ex.slug, "barbell-bench-press")
        self.assertEqual(ex.name, "Barbell Bench Press")
        self.assertEqual(ex.about, "A compound chest press.")
        self.assertEqual(ex.benefits, ["Builds chest mass."])
        self.assertEqual(ex.common_mistakes, ["Flaring elbows."])
        self.assertEqual(ex.equipment, ["barbell"])
        self.assertEqual(ex.movement, "compound")
        self.assertEqual(ex.coarse_group, "chest")
        self.assertEqual(ex.step_instructions, [
            {"step": 1, "text": "Lie on bench."},
            {"step": 2, "text": "Press bar up."},
        ])
        self.assertIsNone(ex.duration_sec)
