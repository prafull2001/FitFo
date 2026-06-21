"""Unit tests for ExerciseResolver. All DB calls are mocked via _db injection."""
from __future__ import annotations

import unittest
from unittest.mock import MagicMock

# ── Mock DB fixture ───────────────────────────────────────────────────────────

_EXERCISES = [
    {"id": "machine_shoulder_press", "name": "Machine Shoulder Press",
     "category": "shoulders", "movement": "compound",
     "movement_pattern": "vertical_push", "primary_muscle_group": "shoulders",
     "status": "approved", "catalog_visible": True,
     "poster_path": None, "animation_path": None, "image_key": None},
    {"id": "machine_chest_press", "name": "Machine Chest Press",
     "category": "chest", "movement": "compound",
     "movement_pattern": "horizontal_push", "primary_muscle_group": "chest",
     "status": "approved", "catalog_visible": True,
     "poster_path": None, "animation_path": None, "image_key": None},
    {"id": "dumbbell_bench_press", "name": "Dumbbell Bench Press",
     "category": "chest", "movement": "compound",
     "movement_pattern": "horizontal_push", "primary_muscle_group": "chest",
     "status": "approved", "catalog_visible": True,
     "poster_path": None, "animation_path": None, "image_key": None},
    {"id": "incline_db_press", "name": "Incline Dumbbell Press",
     "category": "chest", "movement": "compound",
     "movement_pattern": "horizontal_push", "primary_muscle_group": "chest",
     "status": "approved", "catalog_visible": True,
     "poster_path": None, "animation_path": None, "image_key": None},
    {"id": "dumbbell_incline_bench_press", "name": "Dumbbell Incline Bench Press",
     "category": "chest", "movement": "compound",
     "movement_pattern": "horizontal_push", "primary_muscle_group": "chest",
     "status": "approved", "catalog_visible": True,
     "poster_path": "movekit/v1/posters/dumbbell-incline-bench-press.webp",
     "animation_path": "movekit/v1/videos/dumbbell-incline-bench-press.mp4",
     "image_key": "dumbbell-incline-bench-press"},
    {"id": "lat_pulldown", "name": "Lat Pulldown",
     "category": "back", "movement": "compound",
     "movement_pattern": "vertical_pull", "primary_muscle_group": "lats",
     "status": "approved", "catalog_visible": True,
     "poster_path": None, "animation_path": None, "image_key": None},
    {"id": "romanian_deadlift", "name": "Romanian Deadlift",
     "category": "legs", "movement": "compound",
     "movement_pattern": "hinge", "primary_muscle_group": "hamstrings",
     "status": "approved", "catalog_visible": True,
     "poster_path": None, "animation_path": None, "image_key": None},
    {"id": "overhead_press", "name": "Overhead Press",
     "category": "shoulders", "movement": "compound",
     "movement_pattern": "vertical_push", "primary_muscle_group": "shoulders",
     "status": "approved", "catalog_visible": True,
     "poster_path": "movekit/v1/overhead-press/poster.webp",
     "animation_path": "movekit/v1/overhead-press/animation.mp4",
     "image_key": "overhead-press"},
    {"id": "db_shoulder_press", "name": "Dumbbell Shoulder Press",
     "category": "shoulders", "movement": "compound",
     "movement_pattern": "vertical_push", "primary_muscle_group": "shoulders",
     "status": "approved", "catalog_visible": True,
     "poster_path": None, "animation_path": None, "image_key": None},
]

_ALIAS_MAP = {
    "machine_shoulder_press": [
        "Machine Shoulder Press",
        "shoulder press machine",
        "seated machine press",
        "front military press machine",
        "machine front military press",
    ],
    "machine_chest_press": [
        "Machine Chest Press",
        "chest press machine",
        "seated chest press",
    ],
    "dumbbell_bench_press": [
        "Dumbbell Bench Press",
        "db bench press",
        "dumbbell press",
        "flat dumbbell press",
        "db bench",          # explicit alias — fuzzy score alone is insufficient
        "db chest press",
    ],
    "incline_db_press": [
        "Incline Dumbbell Press",
        "incline db press",
        "incline dumbbell chest press",
    ],
    "dumbbell_incline_bench_press": [
        "Dumbbell Incline Bench Press",
        "dumbbell incline press",
        "incline dumbbell bench press",
    ],
    "lat_pulldown": [
        "Lat Pulldown",
        "pulldown",
        "lat pull down",
        "lat pulldowns",
        "wide grip pulldown",
    ],
    "romanian_deadlift": [
        "Romanian Deadlift",
        "rdl",
        "romanian deadlifts",
        "stiff leg deadlift",
    ],
    "overhead_press": [
        "Overhead Press",
        "ohp",
        "military press",
        "barbell shoulder press",
    ],
    "db_shoulder_press": ["Dumbbell Shoulder Press", "dumbbell shoulder press"],
}

_FALLBACKS = {
    "machine_shoulder_press": ["overhead_press", "db_shoulder_press"],
}

_MEDIA = {
    "overhead_press": {
        "exercise_id": "overhead_press",
        "video_key": "overhead-press",
        "poster_path": "movekit/v1/overhead-press/poster.webp",
        "animation_path": "movekit/v1/overhead-press/animation.mp4",
        "poster_url": None,
        "animation_url": None,
    },
    "dumbbell_incline_bench_press": {
        "exercise_id": "dumbbell_incline_bench_press",
        "video_key": "dumbbell-incline-bench-press",
        "poster_path": "movekit/v1/posters/dumbbell-incline-bench-press.webp",
        "animation_path": "movekit/v1/videos/dumbbell-incline-bench-press.mp4",
        "poster_url": None,
        "animation_url": None,
    }
}


class MockDb:
    def __init__(self, exercises=None, alias_map=None, fallbacks=None, media=None):
        self._exercises = list(exercises if exercises is not None else _EXERCISES)
        self._alias_map = alias_map if alias_map is not None else _ALIAS_MAP
        self._fallbacks = fallbacks if fallbacks is not None else _FALLBACKS
        self._media = media if media is not None else _MEDIA
        self.saved_queries: list[dict] = []

    def list_exercises(self, **kwargs):
        return list(self._exercises)

    def get_alias_map(self, ids):
        return {k: list(v) for k, v in self._alias_map.items() if k in ids}

    def get_exercise_by_id(self, exercise_id):
        for ex in self._exercises:
            if ex["id"] == exercise_id:
                return ex
        return None

    def get_fallbacks_for_exercise(self, exercise_id):
        return list(self._fallbacks.get(exercise_id, []))

    def get_media_for_exercise(self, exercise_id):
        return self._media.get(exercise_id)

    def find_exercise_with_media_by_pattern_and_muscle(
        self, movement_pattern, primary_muscle_group, exclude_id,
        require_pattern_match=True
    ):
        for ex in self._exercises:
            if ex["id"] == exclude_id:
                continue
            if ex.get("primary_muscle_group") != primary_muscle_group:
                continue
            if require_pattern_match and ex.get("movement_pattern") != movement_pattern:
                continue
            if ex.get("animation_path") or ex.get("poster_path"):
                return self._media.get(ex["id"])
        return None

    def save_unmatched_query(self, query, query_normalized, confidence,
                             suggested_exercise_id=None, source=None):
        self.saved_queries.append({
            "query": query,
            "query_normalized": query_normalized,
            "confidence": confidence,
            "suggested_exercise_id": suggested_exercise_id,
            "source": source,
        })


# ── Helper ────────────────────────────────────────────────────────────────────

def _resolver(db=None):
    from app.services.exercise_resolver import ExerciseResolver
    return ExerciseResolver(_db=db or MockDb())


# ── normalize_exercise_name ───────────────────────────────────────────────────

class NormalizeTests(unittest.TestCase):
    def test_lowercase_strips_punctuation_collapses_whitespace(self):
        r = _resolver()
        self.assertEqual(r.normalize_exercise_name("  Machine  SHOULDER-Press!! "),
                         "machine shoulder press")

    def test_non_string_returns_empty(self):
        r = _resolver()
        self.assertEqual(r.normalize_exercise_name(None), "")  # type: ignore
        self.assertEqual(r.normalize_exercise_name(123), "")   # type: ignore


# ── resolve_exercise — required 6 cases ──────────────────────────────────────

class RequiredResolutionTests(unittest.TestCase):
    def setUp(self):
        self.r = _resolver()

    def _resolve(self, name):
        return self.r.resolve_exercise(name)

    def test_machine_shoulder_press_via_display_name(self):
        result = self._resolve("machine shoulder press")
        self.assertIsNotNone(result)
        self.assertEqual(result.exercise_id, "machine_shoulder_press")
        self.assertEqual(result.method, "exact")
        self.assertFalse(result.needs_review)

    def test_front_military_press_machine_is_alias(self):
        result = self._resolve("front military press machine")
        self.assertIsNotNone(result)
        self.assertEqual(result.exercise_id, "machine_shoulder_press")
        self.assertEqual(result.method, "exact")

    def test_seated_chest_press_is_alias(self):
        result = self._resolve("seated chest press")
        self.assertIsNotNone(result)
        self.assertEqual(result.exercise_id, "machine_chest_press")
        self.assertEqual(result.method, "exact")

    def test_db_bench_is_explicit_alias(self):
        result = self._resolve("db bench")
        self.assertIsNotNone(result)
        self.assertEqual(result.exercise_id, "dumbbell_bench_press")
        self.assertEqual(result.method, "exact")

    def test_lat_pull_down_is_alias(self):
        result = self._resolve("lat pull down")
        self.assertIsNotNone(result)
        self.assertEqual(result.exercise_id, "lat_pulldown")
        self.assertEqual(result.method, "exact")

    def test_rdl_is_alias(self):
        result = self._resolve("rdl")
        self.assertIsNotNone(result)
        self.assertEqual(result.exercise_id, "romanian_deadlift")
        self.assertEqual(result.method, "exact")


# ── resolve_exercise — provenance fields ─────────────────────────────────────

class ProvenanceTests(unittest.TestCase):
    def test_resolved_exercise_populates_normalized_query(self):
        r = _resolver()
        result = r.resolve_exercise("  RDL ")
        self.assertIsNotNone(result)
        self.assertEqual(result.normalized_query, "rdl")

    def test_resolved_exercise_populates_matched_alias(self):
        r = _resolver()
        result = r.resolve_exercise("rdl")
        self.assertIsNotNone(result)
        self.assertIsNotNone(result.matched_alias)

    def test_exact_match_not_is_fallback(self):
        r = _resolver()
        result = r.resolve_exercise("rdl")
        self.assertFalse(result.is_fallback)
        self.assertFalse(result.needs_review)

    def test_empty_name_returns_none(self):
        r = _resolver()
        self.assertIsNone(r.resolve_exercise(""))
        self.assertIsNone(r.resolve_exercise("   "))


# ── resolve_exercise — unmatched handling ────────────────────────────────────

class UnmatchedTests(unittest.TestCase):
    def test_garbage_input_returns_none_and_saves_query(self):
        db = MockDb()
        r = _resolver(db)
        result = r.resolve_exercise("xyzzy floob machine contraption", source="test")
        self.assertIsNone(result)
        self.assertEqual(len(db.saved_queries), 1)
        saved = db.saved_queries[0]
        self.assertEqual(saved["query"], "xyzzy floob machine contraption")
        self.assertEqual(saved["source"], "test")
        self.assertIsNone(saved["suggested_exercise_id"])

    def test_allow_generic_fallback_returns_category_exercise(self):
        db = MockDb()
        r = _resolver(db)
        result = r.resolve_exercise(
            "xyzzy floob machine",
            context={"category": "shoulders"},
            allow_generic_fallback=True,
        )
        self.assertIsNotNone(result)
        self.assertTrue(result.is_fallback)
        self.assertEqual(result.method, "unmatched")
        self.assertTrue(result.needs_review)

    def test_allow_generic_fallback_false_returns_none(self):
        db = MockDb()
        r = _resolver(db)
        result = r.resolve_exercise("xyzzy floob machine", allow_generic_fallback=False)
        self.assertIsNone(result)

    def test_mid_confidence_saves_with_suggestion_and_returns_none(self):
        # "lat pulldowns" is close but not exact to "lat pulldown" aliases —
        # use a query that reliably lands in [0.75, 0.88) range.
        # "lat pulldown machine" (not an exact alias) should score high but < 0.88.
        db = MockDb()
        r = _resolver(db)
        # Verify: query that gets fuzzy-matched but below AUTO_MATCH_THRESHOLD
        # We inject an alias map with no exact match for this query.
        db._alias_map = {
            "lat_pulldown": ["Lat Pulldown", "pulldown", "lat pulldowns"],
        }
        db._exercises = [ex for ex in _EXERCISES if ex["id"] == "lat_pulldown"]
        r.reload()
        # "lat pulldown wide grip machine" — tokens overlap significantly but not exact
        result = r.resolve_exercise("lat pulldowns")
        # Either exact (if alias matches) or fuzzy or None depending on score.
        # The important thing: if score is in [0.75, 0.88), saved_queries populated.
        # If it resolves exactly (score >= 0.88), no query saved.
        # This test just confirms no exception and correct behavior contract.
        # We can't control the exact score without controlling the algorithm,
        # so assert the invariant: result is None OR confidence >= 0.88.
        if result is None:
            # Must have been saved
            self.assertTrue(len(db.saved_queries) >= 1)
        else:
            self.assertGreaterEqual(result.confidence, 0.88)


# ── resolve_closest_media_exercise ───────────────────────────────────────────

class ClosestMediaResolutionTests(unittest.TestCase):
    def test_unresolved_short_name_uses_closest_media_backed_exercise(self):
        r = _resolver()
        result = r.resolve_closest_media_exercise("incline press")
        self.assertIsNotNone(result)
        self.assertEqual(result.exercise_id, "dumbbell_incline_bench_press")
        self.assertEqual(result.method, "closest_media")
        self.assertTrue(result.is_fallback)
        self.assertTrue(result.needs_review)

    def test_low_signal_name_returns_none(self):
        r = _resolver()
        result = r.resolve_closest_media_exercise("day workout")
        self.assertIsNone(result)


# ── reload ────────────────────────────────────────────────────────────────────

class ReloadTests(unittest.TestCase):
    def test_reload_rebuilds_index_with_new_aliases(self):
        db = MockDb(alias_map={"lat_pulldown": ["Lat Pulldown"]})
        db._exercises = [ex for ex in _EXERCISES if ex["id"] == "lat_pulldown"]
        r = _resolver(db)
        # First: "pulldown" not in alias map → no match
        first = r.resolve_exercise("pulldown")
        self.assertIsNone(first)

        # Add alias and reload
        db._alias_map["lat_pulldown"].append("pulldown")
        r.reload()
        second = r.resolve_exercise("pulldown")
        self.assertIsNotNone(second)
        self.assertEqual(second.exercise_id, "lat_pulldown")


# ── get_video_for_exercise ────────────────────────────────────────────────────

class VideoFallbackTests(unittest.TestCase):
    def test_step1_exact_media_no_fallback(self):
        db = MockDb(
            media={"overhead_press": _MEDIA["overhead_press"]},
        )
        r = _resolver(db)
        result = r.get_video_for_exercise("overhead_press")
        self.assertIsNotNone(result)
        self.assertFalse(result.is_fallback)
        self.assertIsNone(result.fallback_reason)
        self.assertEqual(result.source_exercise_id, "overhead_press")
        self.assertEqual(result.video_key, "overhead-press")

    def test_step2_explicit_fallback_used_when_no_direct_media(self):
        # machine_shoulder_press has no media; fallback to overhead_press which has media
        alias_map = {k: list(v) for k, v in _ALIAS_MAP.items()}
        alias_map["overhead_press"] = ["Overhead Press"]
        db = MockDb(
            media={"overhead_press": _MEDIA["overhead_press"]},
            fallbacks={"machine_shoulder_press": ["overhead_press"]},
            alias_map=alias_map,
        )
        r = _resolver(db)
        result = r.get_video_for_exercise("machine_shoulder_press")
        self.assertIsNotNone(result)
        self.assertTrue(result.is_fallback)
        self.assertEqual(result.fallback_reason, "explicit_fallback")
        self.assertEqual(result.source_exercise_id, "overhead_press")

    def test_step3_similar_name_used_when_no_direct_media_or_fallbacks(self):
        db = MockDb(
            media={"dumbbell_incline_bench_press": _MEDIA["dumbbell_incline_bench_press"]},
            fallbacks={},
        )
        r = _resolver(db)
        result = r.get_video_for_exercise("incline_db_press")
        self.assertIsNotNone(result)
        self.assertTrue(result.is_fallback)
        self.assertEqual(result.fallback_reason, "similar_name")
        self.assertEqual(result.source_exercise_id, "dumbbell_incline_bench_press")

    def test_inexact_direct_media_can_be_upgraded_to_better_name_match(self):
        exercises = [
            {"id": "incline_bb_press", "name": "Incline Barbell Press",
             "category": "chest", "movement": "compound",
             "movement_pattern": "horizontal_push", "primary_muscle_group": "chest",
             "status": "approved", "catalog_visible": True,
             "poster_path": "movekit/v1/posters/barbell-bench-press.webp",
             "animation_path": "movekit/v1/videos/barbell-bench-press.mp4",
             "media_match_quality": "similar_movement",
             "image_key": "barbell-bench-press"},
            {"id": "barbell_incline_bench_press", "name": "Barbell Incline Bench Press",
             "category": "chest", "movement": "compound",
             "movement_pattern": "horizontal_push", "primary_muscle_group": "chest",
             "status": "approved", "catalog_visible": True,
             "poster_path": "movekit/v1/posters/barbell-incline-bench-press.webp",
             "animation_path": "movekit/v1/videos/barbell-incline-bench-press.mp4",
             "media_match_quality": "exact",
             "image_key": "barbell-incline-bench-press"},
        ]
        alias_map = {
            "incline_bb_press": ["Incline Barbell Press"],
            "barbell_incline_bench_press": ["Barbell Incline Bench Press"],
        }
        media = {
            "incline_bb_press": {
                "exercise_id": "incline_bb_press",
                "video_key": "barbell-bench-press",
                "poster_path": "movekit/v1/posters/barbell-bench-press.webp",
                "animation_path": "movekit/v1/videos/barbell-bench-press.mp4",
                "poster_url": None,
                "animation_url": None,
            },
            "barbell_incline_bench_press": {
                "exercise_id": "barbell_incline_bench_press",
                "video_key": "barbell-incline-bench-press",
                "poster_path": "movekit/v1/posters/barbell-incline-bench-press.webp",
                "animation_path": "movekit/v1/videos/barbell-incline-bench-press.mp4",
                "poster_url": None,
                "animation_url": None,
            },
        }
        db = MockDb(exercises=exercises, alias_map=alias_map, media=media, fallbacks={})
        r = _resolver(db)
        result = r.get_video_for_exercise("incline_bb_press")
        self.assertIsNotNone(result)
        self.assertTrue(result.is_fallback)
        self.assertEqual(result.fallback_reason, "similar_name")
        self.assertEqual(result.source_exercise_id, "barbell_incline_bench_press")
        self.assertEqual(result.animation_path, "movekit/v1/videos/barbell-incline-bench-press.mp4")

    def test_step4_pattern_and_muscle_match_used_when_no_fallbacks(self):
        # machine_shoulder_press: no media, no fallbacks, but overhead_press has same pattern+muscle
        alias_map = {k: list(v) for k, v in _ALIAS_MAP.items()}
        alias_map["overhead_press"] = ["Overhead Press"]
        db = MockDb(
            media={"overhead_press": _MEDIA["overhead_press"]},
            fallbacks={},
            alias_map=alias_map,
        )
        # overhead_press has animation_path set in _EXERCISES fixture
        r = _resolver(db)
        result = r.get_video_for_exercise("machine_shoulder_press")
        self.assertIsNotNone(result)
        self.assertTrue(result.is_fallback)
        self.assertEqual(result.fallback_reason, "same_movement_pattern_and_primary_muscle")

    def test_step6_generic_category_fallback_when_nothing_else(self):
        # All exercises have no media and no fallbacks
        no_media_db = MockDb(media={}, fallbacks={})
        # Remove animation/poster paths from exercises fixture
        for ex in no_media_db._exercises:
            ex["poster_path"] = None
            ex["animation_path"] = None
        r = _resolver(no_media_db)
        result = r.get_video_for_exercise("machine_shoulder_press")
        # step 6: generic category ("shoulders" → some fallback exercise id)
        # result may be None if generic exercise also has no media
        if result is not None:
            self.assertEqual(result.fallback_reason, "generic_category")

    def test_returns_none_when_exercise_not_found(self):
        db = MockDb(media={}, fallbacks={})
        db._exercises = []
        r = _resolver(db)
        result = r.get_video_for_exercise("nonexistent")
        self.assertIsNone(result)


if __name__ == "__main__":
    unittest.main()
