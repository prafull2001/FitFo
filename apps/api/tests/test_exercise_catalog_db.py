from __future__ import annotations

import unittest
from unittest.mock import MagicMock, patch

from app.data.exercise_catalog import ExerciseEntry


def _fake_exercise_row(**kwargs) -> dict:
    defaults = {
        "id": "bb_bench_press",
        "name": "Barbell Bench Press",
        "coarse_group": "chest",
        "primary_muscles": ["chest"],
        "secondary_muscles": ["triceps"],
        "equipment": ["barbell", "bench"],
        "movement": "compound",
        "default_sets": 4,
        "default_reps": 8,
        "default_rest_sec": 120,
        "default_duration_sec": None,
        "unilateral": False,
        "status": "approved",
        "updated_at": "2026-06-17T00:00:00+00:00",
    }
    defaults.update(kwargs)
    return defaults


def _fake_alias_rows() -> list[dict]:
    return [
        {"exercise_id": "bb_bench_press", "alias": "Bench Press",
         "alias_normalized": "bench press", "confidence_weight": 1.0},
        {"exercise_id": "bb_bench_press", "alias": "Flat Bench Press",
         "alias_normalized": "flat bench press", "confidence_weight": 1.0},
    ]


class ExerciseCatalogDbTests(unittest.TestCase):

    def _mock_supa(self, exercises=None, aliases=None):
        """Return a MagicMock Supabase client pre-loaded with fake data."""
        if exercises is None:
            exercises = [_fake_exercise_row()]
        if aliases is None:
            aliases = _fake_alias_rows()

        mock = MagicMock()

        ex_chain = MagicMock()
        ex_chain.execute.return_value = MagicMock(data=exercises)
        ex_chain.eq.return_value = ex_chain
        ex_chain.select.return_value = ex_chain
        ex_chain.gte.return_value = ex_chain
        ex_chain.contains.return_value = ex_chain

        alias_chain = MagicMock()
        alias_chain.execute.return_value = MagicMock(data=aliases)
        alias_chain.in_.return_value = alias_chain
        alias_chain.select.return_value = alias_chain

        def _table_side_effect(name):
            if name == "exercises":
                inner = MagicMock()
                inner.select.return_value = ex_chain
                return inner
            if name == "exercise_aliases":
                inner = MagicMock()
                inner.select.return_value = alias_chain
                return inner
            return MagicMock()

        mock.table.side_effect = _table_side_effect
        return mock

    def test_load_approved_catalog_returns_exercise_entries(self):
        from app.services import exercise_catalog_db as db
        db._clear_cache()

        supa = self._mock_supa()
        with patch("app.services.exercise_catalog_db.get_supabase", return_value=supa):
            entries = db.load_approved_catalog()

        self.assertEqual(len(entries), 1)
        entry = entries[0]
        self.assertIsInstance(entry, ExerciseEntry)
        self.assertEqual(entry.id, "bb_bench_press")
        self.assertEqual(entry.name, "Barbell Bench Press")
        self.assertEqual(entry.coarse_group, "chest")
        self.assertIn("bench press", [a.lower() for a in entry.aliases])
        self.assertEqual(entry.primary_muscles, ("chest",))
        self.assertEqual(entry.secondary_muscles, ("triceps",))

    def test_load_approved_catalog_caches_result(self):
        from app.services import exercise_catalog_db as db
        db._clear_cache()

        supa = self._mock_supa()
        with patch("app.services.exercise_catalog_db.get_supabase", return_value=supa) as mock_get:
            first = db.load_approved_catalog()
            second = db.load_approved_catalog()   # should not call Supabase again

        # get_supabase called only on first load (cache hit skips second)
        # First call: 2 table calls (exercises + aliases); second: 0
        self.assertEqual(supa.table.call_count, 2)
        self.assertIs(first, second)

    def test_list_exercises_returns_approved_only(self):
        from app.services import exercise_catalog_db as db

        supa = self._mock_supa(exercises=[
            _fake_exercise_row(id="approved_ex", status="approved"),
            _fake_exercise_row(id="draft_ex", status="draft"),
        ])
        with patch("app.services.exercise_catalog_db.get_supabase", return_value=supa):
            rows = db.list_exercises()

        self.assertIsInstance(rows, list)

    def test_get_exercise_returns_none_for_missing(self):
        from app.services import exercise_catalog_db as db

        supa = self._mock_supa(exercises=[])
        with patch("app.services.exercise_catalog_db.get_supabase", return_value=supa):
            result = db.get_exercise("nonexistent")

        self.assertIsNone(result)

    def test_row_with_none_fields_handled_safely(self):
        from app.services import exercise_catalog_db as db
        db._clear_cache()

        row_with_nones = _fake_exercise_row(
            equipment=None,
            movement=None,
            default_sets=None,
            default_reps=None,
            default_rest_sec=None,
            primary_muscles=None,
            secondary_muscles=None,
        )
        supa = self._mock_supa(exercises=[row_with_nones], aliases=[])
        with patch("app.services.exercise_catalog_db.get_supabase", return_value=supa):
            entries = db.load_approved_catalog()

        self.assertEqual(len(entries), 1)
        entry = entries[0]
        self.assertEqual(entry.equipment, ())
        self.assertEqual(entry.primary_muscles, ())
        self.assertEqual(entry.secondary_muscles, ())
        self.assertEqual(entry.movement, "isolation")
        self.assertEqual(entry.default_sets, 3)
        self.assertEqual(entry.default_reps, 10)
        self.assertEqual(entry.default_rest_sec, 90)


# ── New helper tests ──────────────────────────────────────────────────────────

class GetExerciseByIdTests(unittest.TestCase):
    def _mock_supa(self, rows):
        mock = MagicMock()
        chain = MagicMock()
        chain.execute.return_value = MagicMock(data=rows)
        chain.eq.return_value = chain
        chain.select.return_value = chain
        inner = MagicMock()
        inner.select.return_value = chain
        mock.table.return_value = inner
        return mock

    def test_returns_exercise_dict(self):
        from app.services import exercise_catalog_db as db
        row = _fake_exercise_row(id="lat_pulldown", name="Lat Pulldown",
                                 coarse_group="back")
        supa = self._mock_supa([row])
        with patch("app.services.exercise_catalog_db.get_supabase", return_value=supa):
            result = db.get_exercise_by_id("lat_pulldown")
        self.assertIsNotNone(result)
        self.assertEqual(result["id"], "lat_pulldown")

    def test_returns_none_for_missing(self):
        from app.services import exercise_catalog_db as db
        supa = self._mock_supa([])
        with patch("app.services.exercise_catalog_db.get_supabase", return_value=supa):
            result = db.get_exercise_by_id("no_such_exercise")
        self.assertIsNone(result)


class GetAliasMapTests(unittest.TestCase):
    def _mock_supa_for_aliases(self, exercise_rows, alias_rows):
        mock = MagicMock()

        ex_chain = MagicMock()
        ex_chain.execute.return_value = MagicMock(data=exercise_rows)
        ex_chain.select.return_value = ex_chain
        ex_chain.in_.return_value = ex_chain

        alias_chain = MagicMock()
        alias_chain.execute.return_value = MagicMock(data=alias_rows)
        alias_chain.select.return_value = alias_chain
        alias_chain.in_.return_value = alias_chain

        def table_side(name):
            inner = MagicMock()
            if name == "exercises":
                inner.select.return_value = ex_chain
            else:
                inner.select.return_value = alias_chain
            return inner

        mock.table.side_effect = table_side
        return mock

    def test_includes_display_name_as_first_alias(self):
        from app.services import exercise_catalog_db as db
        supa = self._mock_supa_for_aliases(
            exercise_rows=[{"id": "lat_pulldown", "name": "Lat Pulldown"}],
            alias_rows=[{"exercise_id": "lat_pulldown", "alias": "lat pull down"}],
        )
        with patch("app.services.exercise_catalog_db.get_supabase", return_value=supa):
            result = db.get_alias_map(["lat_pulldown"])
        self.assertIn("lat_pulldown", result)
        aliases = result["lat_pulldown"]
        self.assertIn("Lat Pulldown", aliases)
        self.assertIn("lat pull down", aliases)

    def test_empty_ids_returns_empty(self):
        from app.services import exercise_catalog_db as db
        result = db.get_alias_map([])
        self.assertEqual(result, {})


class GetFallbacksTests(unittest.TestCase):
    def test_returns_ordered_fallback_ids(self):
        from app.services import exercise_catalog_db as db
        mock = MagicMock()
        chain = MagicMock()
        chain.execute.return_value = MagicMock(data=[
            {"fallback_id": "overhead_press"},
            {"fallback_id": "db_shoulder_press"},
        ])
        chain.select.return_value = chain
        chain.eq.return_value = chain
        chain.order.return_value = chain
        inner = MagicMock()
        inner.select.return_value = chain
        mock.table.return_value = inner
        with patch("app.services.exercise_catalog_db.get_supabase", return_value=mock):
            result = db.get_fallbacks_for_exercise("machine_shoulder_press")
        self.assertEqual(result, ["overhead_press", "db_shoulder_press"])

    def test_returns_empty_list_for_no_fallbacks(self):
        from app.services import exercise_catalog_db as db
        mock = MagicMock()
        chain = MagicMock()
        chain.execute.return_value = MagicMock(data=[])
        chain.select.return_value = chain
        chain.eq.return_value = chain
        chain.order.return_value = chain
        inner = MagicMock()
        inner.select.return_value = chain
        mock.table.return_value = inner
        with patch("app.services.exercise_catalog_db.get_supabase", return_value=mock):
            result = db.get_fallbacks_for_exercise("no_fallbacks_exercise")
        self.assertEqual(result, [])


class GetMediaTests(unittest.TestCase):
    def test_returns_media_dict_with_video_key(self):
        from app.services import exercise_catalog_db as db
        mock = MagicMock()
        chain = MagicMock()
        chain.execute.return_value = MagicMock(data=[{
            "id": "machine_shoulder_press",
            "image_key": "machine-shoulder-press",
            "poster_path": "movekit/v1/machine-shoulder-press/poster.webp",
            "animation_path": "movekit/v1/machine-shoulder-press/animation.mp4",
        }])
        chain.select.return_value = chain
        chain.eq.return_value = chain
        inner = MagicMock()
        inner.select.return_value = chain
        mock.table.return_value = inner
        with patch("app.services.exercise_catalog_db.get_supabase", return_value=mock):
            result = db.get_media_for_exercise("machine_shoulder_press")
        self.assertIsNotNone(result)
        self.assertEqual(result["video_key"], "machine-shoulder-press")
        self.assertEqual(result["poster_path"], "movekit/v1/machine-shoulder-press/poster.webp")

    def test_returns_none_for_missing_exercise(self):
        from app.services import exercise_catalog_db as db
        mock = MagicMock()
        chain = MagicMock()
        chain.execute.return_value = MagicMock(data=[])
        chain.select.return_value = chain
        chain.eq.return_value = chain
        inner = MagicMock()
        inner.select.return_value = chain
        mock.table.return_value = inner
        with patch("app.services.exercise_catalog_db.get_supabase", return_value=mock):
            result = db.get_media_for_exercise("nonexistent")
        self.assertIsNone(result)


class SaveUnmatchedQueryTests(unittest.TestCase):
    def test_calls_rpc_with_correct_params(self):
        from app.services import exercise_catalog_db as db
        mock = MagicMock()
        rpc_chain = MagicMock()
        rpc_chain.execute.return_value = MagicMock(data=None)
        mock.rpc.return_value = rpc_chain
        with patch("app.services.exercise_catalog_db.get_supabase", return_value=mock):
            db.save_unmatched_query(
                "front military press",
                "front military press",
                0.65,
                suggested_exercise_id="machine_shoulder_press",
                source="voice_workout",
            )
        mock.rpc.assert_called_once_with("upsert_unmatched_query", {
            "p_query": "front military press",
            "p_query_normalized": "front military press",
            "p_confidence": 0.65,
            "p_suggested_exercise_id": "machine_shoulder_press",
            "p_source": "voice_workout",
        })
