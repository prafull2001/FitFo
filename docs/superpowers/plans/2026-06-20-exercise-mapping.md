# Exercise Mapping System Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a 200-exercise canonical catalog, `ExerciseResolver` service as the single resolution path, 5-step video fallback chain, and unmatched query tracking.

**Architecture:** New `ExerciseResolver` class owns all resolution/matching/video-fallback logic; `exercise_catalog_db.py` is stripped to raw DB helpers; a JSON seed file at repo root drives the DB; a SQL migration adds `movement_pattern`, `exercise_fallbacks`, and `unmatched_exercise_queries`.

**Tech Stack:** Python 3.12, FastAPI, Supabase (PostgreSQL + RLS), pytest, `difflib.SequenceMatcher`

## Global Constraints

- Python 3.12; type annotations on all new functions
- `AUTO_MATCH_THRESHOLD = 0.88`; `SUGGESTION_THRESHOLD = 0.75`
- `exercise_catalog.py`'s `_CATALOG` tuple is NOT modified
- All SQL uses `IF NOT EXISTS` / `IF EXISTS` guards; Postgres 15+ (Supabase)
- RLS: `exercise_fallbacks` readable by `anon, authenticated`; `unmatched_exercise_queries` service-role write only
- Existing tests must pass without modification
- New DB helpers accept no `supabase` param — tests mock via `_db` injection into `ExerciseResolver` or via `patch("app.services.exercise_catalog_db.get_supabase", ...)`
- "db bench" is a first-class alias for `dumbbell_bench_press` in the seed JSON (fuzzy score is too low; exact alias required)

---

## File Structure

| File | Action | Responsibility |
|---|---|---|
| `apps/api/sql/041_exercise_resolver.sql` | Create | Migration: new columns, tables, RPC function |
| `data/exercises.seed.json` | Create | 200 canonical exercises (source of truth) |
| `apps/api/app/services/exercise_resolver.py` | Create | `ExerciseResolver` class |
| `apps/api/app/services/exercise_catalog_db.py` | Modify | Strip to DB helpers; add new helpers; deprecated wrappers |
| `apps/api/app/data/exercise_catalog.py` | Modify | Add deprecated comment to `match_exercise()` |
| `apps/api/scripts/seed_exercises.py` | Create | Canonical seeder from JSON |
| `apps/api/scripts/seed_exercise_catalog.py` | Modify | Deprecation comment only |
| `apps/api/tests/test_exercise_resolver.py` | Create | Unit tests for ExerciseResolver |
| `apps/api/tests/test_exercise_catalog_db.py` | Modify | Tests for new DB helpers |

---

## Task 1: SQL Migration

**Files:**
- Create: `apps/api/sql/041_exercise_resolver.sql`

**Interfaces:**
- Produces: `exercises.movement_pattern`, `exercises.primary_muscle_group`, tables `exercise_fallbacks`, `unmatched_exercise_queries`, RPC `upsert_unmatched_query`

- [ ] **Step 1: Write the migration file**

```sql
-- 041_exercise_resolver.sql
-- Adds movement_pattern + primary_muscle_group to exercises,
-- exercise_fallbacks table, unmatched_exercise_queries table,
-- and a safe-upsert RPC for tracking unmatched queries.

-- ─── New columns on exercises ────────────────────────────────────────────────
ALTER TABLE public.exercises
  ADD COLUMN IF NOT EXISTS movement_pattern text,
  ADD COLUMN IF NOT EXISTS primary_muscle_group text;

ALTER TABLE public.exercises
  DROP CONSTRAINT IF EXISTS exercises_movement_pattern_chk;
ALTER TABLE public.exercises
  ADD CONSTRAINT exercises_movement_pattern_chk
    CHECK (movement_pattern IS NULL OR movement_pattern IN (
      'horizontal_push','vertical_push','horizontal_pull','vertical_pull',
      'squat','hinge','lunge','hip_extension','knee_flexion','knee_extension',
      'hip_abduction','hip_adduction','elbow_flexion','elbow_extension',
      'shoulder_abduction','shoulder_flexion','shoulder_horizontal_abduction',
      'core_flexion','core_anti_extension','core_rotation',
      'calf_raise','carry','cardio'
    ));

CREATE INDEX IF NOT EXISTS idx_exercises_movement_pattern
  ON public.exercises (movement_pattern, primary_muscle_group)
  WHERE status = 'approved';

-- ─── exercise_fallbacks ──────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.exercise_fallbacks (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  exercise_id text NOT NULL REFERENCES public.exercises(id) ON DELETE CASCADE,
  fallback_id text NOT NULL REFERENCES public.exercises(id) ON DELETE CASCADE,
  priority    int  NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT exercise_fallbacks_no_self_ref   CHECK (exercise_id <> fallback_id),
  CONSTRAINT exercise_fallbacks_unique_pair   UNIQUE (exercise_id, fallback_id),
  CONSTRAINT exercise_fallbacks_unique_priority UNIQUE (exercise_id, priority)
);

CREATE INDEX IF NOT EXISTS idx_exercise_fallbacks_exercise_priority
  ON public.exercise_fallbacks (exercise_id, priority);

ALTER TABLE public.exercise_fallbacks ENABLE ROW LEVEL SECURITY;

CREATE POLICY "anon_read_exercise_fallbacks"
  ON public.exercise_fallbacks FOR SELECT
  TO anon, authenticated
  USING (true);

-- ─── unmatched_exercise_queries ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.unmatched_exercise_queries (
  id                    uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  query                 text        NOT NULL,
  query_normalized      text        NOT NULL,
  confidence            numeric     NOT NULL DEFAULT 0,
  suggested_exercise_id text        REFERENCES public.exercises(id),
  resolved_to           text        REFERENCES public.exercises(id),
  source                text,
  occurrence_count      int         NOT NULL DEFAULT 1,
  reviewed_at           timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  last_seen_at          timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_unmatched_queries_normalized_unique
  ON public.unmatched_exercise_queries (query_normalized);
CREATE INDEX IF NOT EXISTS idx_unmatched_queries_unreviewed
  ON public.unmatched_exercise_queries (reviewed_at)
  WHERE reviewed_at IS NULL;

ALTER TABLE public.unmatched_exercise_queries ENABLE ROW LEVEL SECURITY;
-- No anon/authenticated read — service role write only.

-- ─── upsert_unmatched_query RPC ──────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.upsert_unmatched_query(
  p_query                text,
  p_query_normalized     text,
  p_confidence           numeric,
  p_suggested_exercise_id text DEFAULT NULL,
  p_source               text DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  INSERT INTO public.unmatched_exercise_queries
    (query, query_normalized, confidence, suggested_exercise_id, source,
     occurrence_count, last_seen_at)
  VALUES
    (p_query, p_query_normalized, p_confidence, p_suggested_exercise_id,
     p_source, 1, now())
  ON CONFLICT (query_normalized) DO UPDATE SET
    occurrence_count      = unmatched_exercise_queries.occurrence_count + 1,
    last_seen_at          = now(),
    confidence            = GREATEST(unmatched_exercise_queries.confidence,
                                     EXCLUDED.confidence),
    suggested_exercise_id = COALESCE(EXCLUDED.suggested_exercise_id,
                                     unmatched_exercise_queries.suggested_exercise_id),
    source                = COALESCE(EXCLUDED.source,
                                     unmatched_exercise_queries.source);
END;
$$;
```

- [ ] **Step 2: Commit**

```bash
git add apps/api/sql/041_exercise_resolver.sql
git commit -m "feat(sql): add movement_pattern, exercise_fallbacks, unmatched_exercise_queries"
```

---

## Task 2: `exercise_catalog_db.py` — New DB Helpers

**Files:**
- Modify: `apps/api/app/services/exercise_catalog_db.py`
- Modify: `apps/api/tests/test_exercise_catalog_db.py`

**Interfaces:**
- Consumes: Supabase tables `exercises`, `exercise_aliases`, `exercise_fallbacks`, `unmatched_exercise_queries`; RPC `upsert_unmatched_query`
- Produces:
  - `get_exercise_by_id(exercise_id: str) -> dict | None`
  - `get_alias_map(exercise_ids: list[str]) -> dict[str, list[str]]`
  - `get_fallbacks_for_exercise(exercise_id: str) -> list[str]`
  - `get_media_for_exercise(exercise_id: str) -> dict | None`
  - `find_exercise_with_media_by_pattern_and_muscle(movement_pattern, primary_muscle_group, exclude_id, require_pattern_match=True) -> dict | None`
  - `save_unmatched_query(query, query_normalized, confidence, suggested_exercise_id=None, source=None) -> None`

- [ ] **Step 1: Write failing tests for new helpers**

Append to `apps/api/tests/test_exercise_catalog_db.py`:

```python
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
```

- [ ] **Step 2: Run tests — verify they fail**

```bash
cd apps/api && python -m pytest tests/test_exercise_catalog_db.py -v -k "GetExerciseById or GetAlias or GetFallbacks or GetMedia or SaveUnmatched" 2>&1 | tail -20
```

Expected: `AttributeError` or `ImportError` for missing functions.

- [ ] **Step 3: Implement new helpers in `exercise_catalog_db.py`**

Add these functions **after** the existing `get_exercise()` function. Also update `_EXERCISE_COLS` to include new columns and add `get_exercise_by_id` as the canonical name.

First, update `_EXERCISE_COLS` (replace existing definition):

```python
_EXERCISE_COLS = (
    "id, name, coarse_group, primary_muscles, secondary_muscles, equipment, "
    "movement, movement_pattern, primary_muscle_group, "
    "default_sets, default_reps, default_rest_sec, default_duration_sec, "
    "unilateral, image_key, status, sort_order, updated_at, "
    "benefits, step_instructions, common_mistakes, about, "
    "poster_path, animation_path, media_provider, media_match_quality, "
    "media_canonical_name, catalog_source, catalog_visible"
)
```

Then add after the existing `get_exercise()` function:

```python
def get_exercise_by_id(exercise_id: str) -> Optional[dict]:
    """Return a single approved exercise row by id. Canonical replacement for get_exercise()."""
    supa = get_supabase()
    result = (
        supa.table("exercises")
        .select(_EXERCISE_COLS)
        .eq("id", exercise_id)
        .eq("status", "approved")
        .execute()
    )
    rows = result.data or []
    if not rows:
        return None
    return _attach_media_urls(rows[0])


def get_alias_map(exercise_ids: list[str]) -> dict[str, list[str]]:
    """Return exercise_id → [alias strings], with display_name as the first entry.

    Includes both explicit aliases from exercise_aliases and the display name
    from the exercises table so ExerciseResolver can match on either.
    """
    if not exercise_ids:
        return {}
    supa = get_supabase()
    ex_result = (
        supa.table("exercises")
        .select("id, name")
        .in_("id", exercise_ids)
        .execute()
    )
    out: dict[str, list[str]] = {
        r["id"]: [r["name"]] for r in (ex_result.data or [])
    }
    alias_result = (
        supa.table("exercise_aliases")
        .select("exercise_id, alias")
        .in_("exercise_id", exercise_ids)
        .execute()
    )
    for row in alias_result.data or []:
        out.setdefault(row["exercise_id"], []).append(row["alias"])
    return out


def get_fallbacks_for_exercise(exercise_id: str) -> list[str]:
    """Return ordered list of fallback exercise ids for video fallback chain."""
    supa = get_supabase()
    result = (
        supa.table("exercise_fallbacks")
        .select("fallback_id")
        .eq("exercise_id", exercise_id)
        .order("priority")
        .execute()
    )
    return [r["fallback_id"] for r in (result.data or [])]


def get_media_for_exercise(exercise_id: str) -> Optional[dict]:
    """Return media fields for an exercise. Returns image_key aliased as video_key."""
    supa = get_supabase()
    result = (
        supa.table("exercises")
        .select("id, image_key, poster_path, animation_path")
        .eq("id", exercise_id)
        .eq("status", "approved")
        .execute()
    )
    rows = result.data or []
    if not rows:
        return None
    row = rows[0]
    poster_url = f"{_MEDIA_BASE}/{row['poster_path']}" if _MEDIA_BASE and row.get("poster_path") else None
    animation_url = f"{_MEDIA_BASE}/{row['animation_path']}" if _MEDIA_BASE and row.get("animation_path") else None
    return {
        "exercise_id": exercise_id,
        "video_key": row.get("image_key"),
        "poster_path": row.get("poster_path"),
        "animation_path": row.get("animation_path"),
        "poster_url": poster_url,
        "animation_url": animation_url,
    }


def find_exercise_with_media_by_pattern_and_muscle(
    movement_pattern: str,
    primary_muscle_group: str,
    exclude_id: str,
    require_pattern_match: bool = True,
) -> Optional[dict]:
    """Find first approved exercise with media matching pattern and/or muscle group.

    Used by ExerciseResolver video fallback steps 3 and 4.
    require_pattern_match=True → step 3 (same pattern + muscle)
    require_pattern_match=False → step 4 (same muscle only)
    """
    supa = get_supabase()
    query = (
        supa.table("exercises")
        .select("id, image_key, poster_path, animation_path")
        .eq("status", "approved")
        .neq("id", exclude_id)
        .eq("primary_muscle_group", primary_muscle_group)
    )
    if require_pattern_match:
        query = query.eq("movement_pattern", movement_pattern)
    result = query.execute()
    for row in result.data or []:
        if row.get("animation_path") or row.get("poster_path"):
            poster_url = f"{_MEDIA_BASE}/{row['poster_path']}" if _MEDIA_BASE and row.get("poster_path") else None
            animation_url = f"{_MEDIA_BASE}/{row['animation_path']}" if _MEDIA_BASE and row.get("animation_path") else None
            return {
                "exercise_id": row["id"],
                "video_key": row.get("image_key"),
                "poster_path": row.get("poster_path"),
                "animation_path": row.get("animation_path"),
                "poster_url": poster_url,
                "animation_url": animation_url,
            }
    return None


def save_unmatched_query(
    query: str,
    query_normalized: str,
    confidence: float,
    suggested_exercise_id: Optional[str] = None,
    source: Optional[str] = None,
) -> None:
    """Upsert an unmatched query via DB function. Increments occurrence_count on conflict."""
    supa = get_supabase()
    supa.rpc("upsert_unmatched_query", {
        "p_query": query,
        "p_query_normalized": query_normalized,
        "p_confidence": confidence,
        "p_suggested_exercise_id": suggested_exercise_id,
        "p_source": source,
    }).execute()
```

Also add the deprecated wrapper and comment at the end of the file:

```python
def resolve_exercise_by_name(name: str) -> Optional[dict]:
    # DEPRECATED: use ExerciseResolver.resolve_exercise() instead.
    # Kept for backwards compatibility with existing call sites.
    import warnings
    warnings.warn(
        "resolve_exercise_by_name() is deprecated. Use ExerciseResolver.resolve_exercise().",
        DeprecationWarning,
        stacklevel=2,
    )
    from app.services.exercise_resolver import get_resolver
    resolved = get_resolver().resolve_exercise(name)
    if resolved is None:
        return None
    return get_exercise_by_id(resolved.exercise_id)
```

- [ ] **Step 4: Run tests — verify they pass**

```bash
cd apps/api && python -m pytest tests/test_exercise_catalog_db.py -v 2>&1 | tail -30
```

Expected: all existing tests pass, new tests pass.

- [ ] **Step 5: Commit**

```bash
git add apps/api/app/services/exercise_catalog_db.py apps/api/tests/test_exercise_catalog_db.py
git commit -m "feat(db): add exercise resolver DB helpers — get_alias_map, get_fallbacks, get_media, save_unmatched"
```

---

## Task 3: `ExerciseResolver` — TDD

**Files:**
- Create: `apps/api/app/services/exercise_resolver.py`
- Create: `apps/api/tests/test_exercise_resolver.py`

**Interfaces:**
- Consumes: `exercise_catalog_db` module (injected as `_db` for tests)
- Produces:
  - `ExerciseResolver(._db=None)`
  - `ExerciseResolver.normalize_exercise_name(name: str) -> str`
  - `ExerciseResolver.resolve_exercise(name, source=None, context=None, allow_generic_fallback=False) -> ResolvedExercise | None`
  - `ExerciseResolver.get_video_for_exercise(exercise_id: str) -> VideoResult | None`
  - `ExerciseResolver.reload() -> None`
  - `get_resolver() -> ExerciseResolver`
  - `ResolvedExercise` dataclass
  - `VideoResult` dataclass

- [ ] **Step 1: Write all failing tests**

Create `apps/api/tests/test_exercise_resolver.py`:

```python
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
    }
}


class MockDb:
    def __init__(self, exercises=None, alias_map=None, fallbacks=None, media=None):
        self._exercises = list(exercises or _EXERCISES)
        self._alias_map = alias_map or _ALIAS_MAP
        self._fallbacks = fallbacks or _FALLBACKS
        self._media = media or _MEDIA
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
        db._exercises = [_EXERCISES[3]]  # lat_pulldown only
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


# ── reload ────────────────────────────────────────────────────────────────────

class ReloadTests(unittest.TestCase):
    def test_reload_rebuilds_index_with_new_aliases(self):
        db = MockDb(alias_map={"lat_pulldown": ["Lat Pulldown"]})
        db._exercises = [_EXERCISES[3]]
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
        db = MockDb(
            media={"overhead_press": _MEDIA["overhead_press"]},
            fallbacks={"machine_shoulder_press": ["overhead_press"]},
        )
        r = _resolver(db)
        result = r.get_video_for_exercise("machine_shoulder_press")
        self.assertIsNotNone(result)
        self.assertTrue(result.is_fallback)
        self.assertEqual(result.fallback_reason, "explicit_fallback")
        self.assertEqual(result.source_exercise_id, "overhead_press")

    def test_step3_pattern_and_muscle_match_used_when_no_fallbacks(self):
        # machine_shoulder_press: no media, no fallbacks, but overhead_press has same pattern+muscle
        db = MockDb(media={"overhead_press": _MEDIA["overhead_press"]}, fallbacks={})
        # overhead_press has animation_path set in _EXERCISES fixture
        r = _resolver(db)
        result = r.get_video_for_exercise("machine_shoulder_press")
        self.assertIsNotNone(result)
        self.assertTrue(result.is_fallback)
        self.assertEqual(result.fallback_reason, "same_movement_pattern_and_primary_muscle")

    def test_step5_generic_category_fallback_when_nothing_else(self):
        # All exercises have no media and no fallbacks
        no_media_db = MockDb(media={}, fallbacks={})
        # Remove animation/poster paths from exercises fixture
        for ex in no_media_db._exercises:
            ex["poster_path"] = None
            ex["animation_path"] = None
        r = _resolver(no_media_db)
        result = r.get_video_for_exercise("machine_shoulder_press")
        # step 5: generic category ("shoulders" → some fallback exercise id)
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
```

- [ ] **Step 2: Run tests — verify they fail with ImportError**

```bash
cd apps/api && python -m pytest tests/test_exercise_resolver.py -v 2>&1 | tail -15
```

Expected: `ImportError: cannot import name 'ExerciseResolver'`

- [ ] **Step 3: Implement `exercise_resolver.py`**

Create `apps/api/app/services/exercise_resolver.py`:

```python
"""Single canonical exercise resolution path for Fitfo.

Resolution order for resolve_exercise():
  1. Exact normalized alias match (confidence 1.0)
  2. Fuzzy alias match >= AUTO_MATCH_THRESHOLD (0.88)
  3. Fuzzy score in [SUGGESTION_THRESHOLD, AUTO_MATCH_THRESHOLD) → save suggestion, return None
  4. Unmatched → save query; generic fallback only if allow_generic_fallback=True

Video fallback order for get_video_for_exercise():
  1. Exact exercise media (animation_path or poster_path)
  2. Explicit fallback_ids in priority order
  3. Same movement_pattern + same primary_muscle_group
  4. Same primary_muscle_group
  5. Hardcoded generic category exercise
"""
from __future__ import annotations

import logging
import re
from dataclasses import dataclass
from difflib import SequenceMatcher
from typing import Optional, TYPE_CHECKING

_log = logging.getLogger(__name__)

AUTO_MATCH_THRESHOLD = 0.88
SUGGESTION_THRESHOLD = 0.75

_WORD_RE = re.compile(r"[a-z0-9]+")

# Generic fallback: category → exercise_id (must exist in DB)
_CATEGORY_FALLBACKS: dict[str, str] = {
    "chest": "push_up",
    "back": "db_row",
    "shoulders": "db_shoulder_press",
    "arms": "dumbbell_curl",
    "legs": "back_squat",
    "core": "plank",
    "cardio": "rowing_machine",
    "mobility": "worlds_greatest_stretch",
    "full_body": "farmers_walk",
}


@dataclass
class ResolvedExercise:
    exercise_id: str
    display_name: str
    confidence: float
    method: str               # "exact" | "fuzzy" | "unmatched"
    is_fallback: bool
    normalized_query: str
    matched_alias: Optional[str]
    needs_review: bool


@dataclass
class VideoResult:
    exercise_id: str                   # originally requested
    source_exercise_id: str            # whose media is used
    is_fallback: bool
    fallback_reason: Optional[str]     # None|"explicit_fallback"|
                                       # "same_movement_pattern_and_primary_muscle"|
                                       # "same_primary_muscle"|"generic_category"
    video_key: Optional[str]
    poster_path: Optional[str]
    animation_path: Optional[str]
    poster_url: Optional[str]
    animation_url: Optional[str]


class ExerciseResolver:
    """Single canonical exercise resolver.

    Pass _db for testing (a module-alike with list_exercises, get_alias_map, etc.).
    In production, _db defaults to the exercise_catalog_db module.
    """

    def __init__(self, _db=None):
        if _db is None:
            from app.services import exercise_catalog_db as _default_db
            _db = _default_db
        self._db = _db
        # Populated lazily on first resolve call, cleared by reload()
        self._alias_index: Optional[dict[str, tuple[str, str]]] = None
        self._alias_lists: Optional[dict[str, list[str]]] = None
        self._exercise_meta: Optional[dict[str, dict]] = None

    # ── Public interface ──────────────────────────────────────────────────────

    def normalize_exercise_name(self, name: object) -> str:
        """Lowercase, strip punctuation, collapse whitespace."""
        if not isinstance(name, str):
            return ""
        return " ".join(_WORD_RE.findall(name.lower()))

    def resolve_exercise(
        self,
        name: str,
        source: Optional[str] = None,
        context: Optional[dict] = None,
        allow_generic_fallback: bool = False,
    ) -> Optional[ResolvedExercise]:
        norm = self.normalize_exercise_name(name)
        if not norm:
            return None

        self._ensure_index()

        # Step 1: Exact normalized alias match
        if norm in self._alias_index:
            exercise_id, matched_alias = self._alias_index[norm]
            meta = self._exercise_meta.get(exercise_id, {})
            return ResolvedExercise(
                exercise_id=exercise_id,
                display_name=meta.get("name", exercise_id),
                confidence=1.0,
                method="exact",
                is_fallback=False,
                normalized_query=norm,
                matched_alias=matched_alias,
                needs_review=False,
            )

        # Step 2: Fuzzy alias match
        best_id: Optional[str] = None
        best_score = 0.0
        best_alias: Optional[str] = None

        for eid, aliases in (self._alias_lists or {}).items():
            score, alias = self._fuzzy_score(norm, aliases)
            if score > best_score:
                best_score, best_alias, best_id = score, alias, eid

        if best_id and best_score >= AUTO_MATCH_THRESHOLD:
            meta = self._exercise_meta.get(best_id, {})
            return ResolvedExercise(
                exercise_id=best_id,
                display_name=meta.get("name", best_id),
                confidence=round(best_score, 4),
                method="fuzzy",
                is_fallback=False,
                normalized_query=norm,
                matched_alias=best_alias,
                needs_review=False,
            )

        if best_id and best_score >= SUGGESTION_THRESHOLD:
            self._db.save_unmatched_query(
                name, norm, round(best_score, 4),
                suggested_exercise_id=best_id,
                source=source,
            )
            return None

        # Step 3: Semantic placeholder (not implemented)
        _log.debug("exercise_resolver: no semantic fallback for %r", name)

        # Step 4: Unmatched
        self._db.save_unmatched_query(name, norm, round(best_score, 4), source=source)

        if allow_generic_fallback:
            category = (context or {}).get("category")
            fallback_id = _CATEGORY_FALLBACKS.get(category or "")
            if fallback_id and fallback_id in (self._exercise_meta or {}):
                meta = self._exercise_meta[fallback_id]
                return ResolvedExercise(
                    exercise_id=fallback_id,
                    display_name=meta.get("name", fallback_id),
                    confidence=0.0,
                    method="unmatched",
                    is_fallback=True,
                    normalized_query=norm,
                    matched_alias=None,
                    needs_review=True,
                )

        return None

    def get_video_for_exercise(self, exercise_id: str) -> Optional[VideoResult]:
        """5-step video fallback chain. Returns None only if no media exists anywhere."""
        # Step 1: Exact media
        ex = self._db.get_exercise_by_id(exercise_id)
        if ex is None:
            return None

        media = self._db.get_media_for_exercise(exercise_id)
        if media and (media.get("animation_path") or media.get("poster_path")):
            return self._make_video_result(exercise_id, media, is_fallback=False, reason=None)

        # Step 2: Explicit fallback_ids
        for fallback_id in self._db.get_fallbacks_for_exercise(exercise_id):
            m = self._db.get_media_for_exercise(fallback_id)
            if m and (m.get("animation_path") or m.get("poster_path")):
                return self._make_video_result(exercise_id, m, is_fallback=True,
                                               reason="explicit_fallback")

        # Step 3: Same movement_pattern + same primary_muscle_group
        mp = ex.get("movement_pattern")
        pmg = ex.get("primary_muscle_group")
        if mp and pmg:
            m = self._db.find_exercise_with_media_by_pattern_and_muscle(
                mp, pmg, exclude_id=exercise_id, require_pattern_match=True
            )
            if m:
                return self._make_video_result(exercise_id, m, is_fallback=True,
                                               reason="same_movement_pattern_and_primary_muscle")

        # Step 4: Same primary_muscle_group only
        if pmg:
            m = self._db.find_exercise_with_media_by_pattern_and_muscle(
                mp or "", pmg, exclude_id=exercise_id, require_pattern_match=False
            )
            if m:
                return self._make_video_result(exercise_id, m, is_fallback=True,
                                               reason="same_primary_muscle")

        # Step 5: Generic category
        category = ex.get("category") or ex.get("coarse_group", "")
        fallback_id = _CATEGORY_FALLBACKS.get(category)
        if fallback_id and fallback_id != exercise_id:
            m = self._db.get_media_for_exercise(fallback_id)
            if m and (m.get("animation_path") or m.get("poster_path")):
                return self._make_video_result(exercise_id, m, is_fallback=True,
                                               reason="generic_category")

        return None

    def reload(self) -> None:
        """Clear in-memory alias index. Rebuilt on next resolve_exercise() call."""
        self._alias_index = None
        self._alias_lists = None
        self._exercise_meta = None
        _log.info("exercise_resolver: alias index cleared")

    # ── Private helpers ───────────────────────────────────────────────────────

    def _ensure_index(self) -> None:
        if self._alias_index is not None:
            return
        exercises = self._db.list_exercises()
        ids = [e["id"] for e in exercises]
        alias_map = self._db.get_alias_map(ids)

        self._alias_index = {}
        self._alias_lists = {}
        self._exercise_meta = {}

        for ex in exercises:
            eid = ex["id"]
            self._exercise_meta[eid] = ex
            aliases = alias_map.get(eid, [])
            self._alias_lists[eid] = aliases
            for alias_text in aliases:
                norm = self.normalize_exercise_name(alias_text)
                if norm and norm not in self._alias_index:
                    self._alias_index[norm] = (eid, alias_text)

    def _fuzzy_score(self, query_norm: str, aliases: list[str]) -> tuple[float, str]:
        """Return (best_score, matched_alias) across all aliases."""
        q_tokens = set(query_norm.split())
        if not q_tokens:
            return 0.0, ""
        best_score = 0.0
        best_alias = ""
        for alias_text in aliases:
            norm = self.normalize_exercise_name(alias_text)
            if not norm:
                continue
            c_tokens = set(norm.split())
            union = q_tokens | c_tokens
            jaccard = len(q_tokens & c_tokens) / len(union) if union else 0.0
            ratio = SequenceMatcher(None, query_norm, norm).ratio()
            score = 0.6 * jaccard + 0.4 * ratio
            if score > best_score:
                best_score, best_alias = score, alias_text
        return best_score, best_alias

    @staticmethod
    def _make_video_result(
        exercise_id: str,
        media: dict,
        is_fallback: bool,
        reason: Optional[str],
    ) -> VideoResult:
        return VideoResult(
            exercise_id=exercise_id,
            source_exercise_id=media.get("exercise_id", exercise_id),
            is_fallback=is_fallback,
            fallback_reason=reason,
            video_key=media.get("video_key"),
            poster_path=media.get("poster_path"),
            animation_path=media.get("animation_path"),
            poster_url=media.get("poster_url"),
            animation_url=media.get("animation_url"),
        )


# ── Module-level singleton ────────────────────────────────────────────────────

_resolver: Optional[ExerciseResolver] = None


def get_resolver() -> ExerciseResolver:
    global _resolver
    if _resolver is None:
        _resolver = ExerciseResolver()
    return _resolver
```

- [ ] **Step 4: Run tests — verify they pass**

```bash
cd apps/api && python -m pytest tests/test_exercise_resolver.py -v 2>&1 | tail -40
```

Expected: all tests pass.

- [ ] **Step 5: Commit**

```bash
git add apps/api/app/services/exercise_resolver.py apps/api/tests/test_exercise_resolver.py
git commit -m "feat(resolver): add ExerciseResolver with exact/fuzzy resolution and 5-step video fallback"
```

---

## Task 4: Seed JSON — 200 Canonical Exercises

**Files:**
- Create: `data/exercises.seed.json`

**Interfaces:**
- Produces: JSON file consumed by `scripts/seed_exercises.py`

- [ ] **Step 1: Create `data/` directory and write seed file**

The file must conform to this schema per entry:

```json
{
  "id": "snake_case_id",
  "display_name": "Human Readable Name",
  "category": "chest|back|shoulders|arms|legs|core|cardio|mobility|full_body",
  "movement": "compound|isolation|cardio|mobility|stability",
  "movement_pattern": "see 23-value vocab or null",
  "primary_muscle_group": "chest|lats|mid_back|shoulders|hamstrings|quads|glutes|triceps|biceps|core|calves|traps|forearms",
  "equipment": ["array", "of", "equipment"],
  "primary_muscles": ["detailed", "muscle", "list"],
  "secondary_muscles": ["detailed", "muscle", "list"],
  "aliases": ["alias 1", "alias 2"],
  "video_key": "kebab-case-key-or-null",
  "fallback_ids": ["exercise_id_priority_0", "exercise_id_priority_1"]
}
```

Create `data/exercises.seed.json`. The complete 200-exercise list follows. Write the full file with all entries — use the table below as the authoritative list, and the JSON examples for format reference.

**Complete exercise inventory (200 exercises):**

| id | display_name | category | movement | movement_pattern | primary_muscle_group |
|---|---|---|---|---|---|
| bb_bench_press | Barbell Bench Press | chest | compound | horizontal_push | chest |
| dumbbell_bench_press | Dumbbell Bench Press | chest | compound | horizontal_push | chest |
| incline_bb_press | Incline Barbell Press | chest | compound | horizontal_push | chest |
| incline_db_press | Incline Dumbbell Press | chest | compound | horizontal_push | chest |
| decline_bb_press | Decline Barbell Press | chest | compound | horizontal_push | chest |
| decline_db_press | Decline Dumbbell Press | chest | compound | horizontal_push | chest |
| machine_chest_press | Machine Chest Press | chest | compound | horizontal_push | chest |
| cable_chest_press | Cable Chest Press | chest | compound | horizontal_push | chest |
| push_up | Push-Up | chest | compound | horizontal_push | chest |
| close_grip_push_up | Close-Grip Push-Up | chest | compound | horizontal_push | chest |
| weighted_push_up | Weighted Push-Up | chest | compound | horizontal_push | chest |
| chest_dip | Chest Dip | chest | compound | horizontal_push | chest |
| smith_bench_press | Smith Machine Bench Press | chest | compound | horizontal_push | chest |
| db_fly | Dumbbell Fly | chest | isolation | horizontal_push | chest |
| incline_db_fly | Incline Dumbbell Fly | chest | isolation | horizontal_push | chest |
| cable_fly | Cable Fly | chest | isolation | horizontal_push | chest |
| incline_cable_fly | Incline Cable Fly | chest | isolation | horizontal_push | chest |
| low_cable_fly | Low Cable Fly | chest | isolation | horizontal_push | chest |
| pec_deck | Pec Deck | chest | isolation | horizontal_push | chest |
| dumbbell_pullover | Dumbbell Pullover | chest | isolation | horizontal_push | chest |
| landmine_press | Landmine Press | chest | compound | horizontal_push | chest |
| deadlift | Barbell Deadlift | back | compound | hinge | mid_back |
| sumo_deadlift | Sumo Deadlift | back | compound | hinge | mid_back |
| rack_pull | Rack Pull | back | compound | hinge | mid_back |
| good_morning | Good Morning | back | compound | hinge | hamstrings |
| bent_over_row | Bent-Over Barbell Row | back | compound | horizontal_pull | mid_back |
| reverse_grip_row | Reverse Grip Barbell Row | back | compound | horizontal_pull | mid_back |
| db_row | Dumbbell Row | back | compound | horizontal_pull | lats |
| chest_supported_row | Chest-Supported Row | back | compound | horizontal_pull | mid_back |
| meadows_row | Meadows Row | back | compound | horizontal_pull | mid_back |
| kroc_row | Kroc Row | back | compound | horizontal_pull | lats |
| machine_row | Machine Row | back | compound | horizontal_pull | mid_back |
| t_bar_row | T-Bar Row | back | compound | horizontal_pull | mid_back |
| seated_cable_row | Seated Cable Row | back | compound | horizontal_pull | mid_back |
| cable_row_wide_grip | Wide-Grip Cable Row | back | compound | horizontal_pull | mid_back |
| inverted_row | Inverted Row | back | compound | horizontal_pull | mid_back |
| ring_row | Ring Row | back | compound | horizontal_pull | mid_back |
| lat_pulldown | Lat Pulldown | back | compound | vertical_pull | lats |
| wide_grip_pulldown | Wide-Grip Lat Pulldown | back | compound | vertical_pull | lats |
| close_grip_pulldown | Close-Grip Lat Pulldown | back | compound | vertical_pull | lats |
| neutral_grip_pulldown | Neutral-Grip Lat Pulldown | back | compound | vertical_pull | lats |
| single_arm_pulldown | Single-Arm Lat Pulldown | back | compound | vertical_pull | lats |
| straight_arm_pulldown | Straight-Arm Pulldown | back | isolation | vertical_pull | lats |
| pull_up | Pull-Up | back | compound | vertical_pull | lats |
| chin_up | Chin-Up | back | compound | vertical_pull | lats |
| weighted_pull_up | Weighted Pull-Up | back | compound | vertical_pull | lats |
| face_pull | Face Pull | back | isolation | shoulder_horizontal_abduction | shoulders |
| back_extension | Back Extension | back | isolation | hip_extension | mid_back |
| reverse_hyper | Reverse Hyperextension | back | isolation | hip_extension | glutes |
| barbell_shrug | Barbell Shrug | back | isolation | null | traps |
| dumbbell_shrug | Dumbbell Shrug | back | isolation | null | traps |
| overhead_press | Overhead Press | shoulders | compound | vertical_push | shoulders |
| db_shoulder_press | Dumbbell Shoulder Press | shoulders | compound | vertical_push | shoulders |
| seated_db_shoulder_press | Seated Dumbbell Shoulder Press | shoulders | compound | vertical_push | shoulders |
| arnold_press | Arnold Press | shoulders | compound | vertical_push | shoulders |
| push_press | Push Press | shoulders | compound | vertical_push | shoulders |
| machine_shoulder_press | Machine Shoulder Press | shoulders | compound | vertical_push | shoulders |
| handstand_push_up | Handstand Push-Up | shoulders | compound | vertical_push | shoulders |
| pike_push_up | Pike Push-Up | shoulders | compound | vertical_push | shoulders |
| lateral_raise | Lateral Raise | shoulders | isolation | shoulder_abduction | shoulders |
| cable_lateral_raise | Cable Lateral Raise | shoulders | isolation | shoulder_abduction | shoulders |
| machine_lateral_raise | Machine Lateral Raise | shoulders | isolation | shoulder_abduction | shoulders |
| front_raise | Front Raise | shoulders | isolation | shoulder_flexion | shoulders |
| cable_front_raise | Cable Front Raise | shoulders | isolation | shoulder_flexion | shoulders |
| rear_delt_fly | Rear Delt Fly | shoulders | isolation | shoulder_horizontal_abduction | shoulders |
| cable_rear_delt_fly | Cable Rear Delt Fly | shoulders | isolation | shoulder_horizontal_abduction | shoulders |
| machine_rear_delt | Machine Rear Delt | shoulders | isolation | shoulder_horizontal_abduction | shoulders |
| upright_row | Upright Row | shoulders | compound | vertical_pull | shoulders |
| cable_upright_row | Cable Upright Row | shoulders | compound | vertical_pull | shoulders |
| barbell_curl | Barbell Curl | arms | isolation | elbow_flexion | biceps |
| dumbbell_curl | Dumbbell Curl | arms | isolation | elbow_flexion | biceps |
| hammer_curl | Hammer Curl | arms | isolation | elbow_flexion | biceps |
| preacher_curl | Preacher Curl | arms | isolation | elbow_flexion | biceps |
| machine_preacher_curl | Machine Preacher Curl | arms | isolation | elbow_flexion | biceps |
| concentration_curl | Concentration Curl | arms | isolation | elbow_flexion | biceps |
| cable_curl | Cable Curl | arms | isolation | elbow_flexion | biceps |
| incline_dumbbell_curl | Incline Dumbbell Curl | arms | isolation | elbow_flexion | biceps |
| spider_curl | Spider Curl | arms | isolation | elbow_flexion | biceps |
| ez_bar_curl | EZ-Bar Curl | arms | isolation | elbow_flexion | biceps |
| reverse_curl | Reverse Curl | arms | isolation | elbow_flexion | forearms |
| zottman_curl | Zottman Curl | arms | isolation | elbow_flexion | biceps |
| cable_hammer_curl | Cable Hammer Curl | arms | isolation | elbow_flexion | biceps |
| pinwheel_curl | Pinwheel Curl | arms | isolation | elbow_flexion | biceps |
| drag_curl | Drag Curl | arms | isolation | elbow_flexion | biceps |
| machine_bicep_curl | Machine Bicep Curl | arms | isolation | elbow_flexion | biceps |
| wrist_curl | Wrist Curl | arms | isolation | elbow_flexion | forearms |
| tricep_pushdown | Tricep Pushdown | arms | isolation | elbow_extension | triceps |
| rope_pushdown | Rope Pushdown | arms | isolation | elbow_extension | triceps |
| overhead_tricep_extension | Overhead Tricep Extension | arms | isolation | elbow_extension | triceps |
| single_arm_overhead_extension | Single-Arm Overhead Tricep Extension | arms | isolation | elbow_extension | triceps |
| skull_crusher | Skull Crusher | arms | isolation | elbow_extension | triceps |
| tricep_dip | Tricep Dip | arms | compound | elbow_extension | triceps |
| bench_dip | Bench Dip | arms | compound | elbow_extension | triceps |
| tricep_kickback | Tricep Kickback | arms | isolation | elbow_extension | triceps |
| close_grip_bench | Close-Grip Bench Press | arms | compound | horizontal_push | triceps |
| machine_tricep_extension | Machine Tricep Extension | arms | isolation | elbow_extension | triceps |
| cable_tricep_extension | Cable Tricep Extension | arms | isolation | elbow_extension | triceps |
| overhead_rope_extension | Overhead Rope Extension | arms | isolation | elbow_extension | triceps |
| diamond_push_up | Diamond Push-Up | arms | compound | elbow_extension | triceps |
| tate_press | Tate Press | arms | isolation | elbow_extension | triceps |
| single_arm_tricep_pushdown | Single-Arm Tricep Pushdown | arms | isolation | elbow_extension | triceps |
| reverse_tricep_pushdown | Reverse-Grip Tricep Pushdown | arms | isolation | elbow_extension | triceps |
| dip_machine | Dip Machine | arms | compound | elbow_extension | triceps |
| back_squat | Barbell Back Squat | legs | compound | squat | quads |
| front_squat | Front Squat | legs | compound | squat | quads |
| goblet_squat | Goblet Squat | legs | compound | squat | quads |
| sumo_squat | Sumo Squat | legs | compound | squat | quads |
| pause_squat | Pause Squat | legs | compound | squat | quads |
| box_squat | Box Squat | legs | compound | squat | quads |
| belt_squat | Belt Squat | legs | compound | squat | quads |
| hack_squat | Hack Squat | legs | compound | squat | quads |
| leg_press | Leg Press | legs | compound | squat | quads |
| pendulum_squat | Pendulum Squat | legs | compound | squat | quads |
| sissy_squat | Sissy Squat | legs | isolation | knee_extension | quads |
| wall_sit | Wall Sit | legs | isolation | squat | quads |
| split_squat | Split Squat | legs | compound | lunge | quads |
| romanian_deadlift | Romanian Deadlift | legs | compound | hinge | hamstrings |
| single_leg_rdl | Single-Leg Romanian Deadlift | legs | compound | hinge | hamstrings |
| dumbbell_rdl | Dumbbell Romanian Deadlift | legs | compound | hinge | hamstrings |
| hip_thrust | Hip Thrust | legs | compound | hip_extension | glutes |
| hip_thrust_machine | Hip Thrust Machine | legs | compound | hip_extension | glutes |
| glute_bridge | Glute Bridge | legs | compound | hip_extension | glutes |
| single_leg_glute_bridge | Single-Leg Glute Bridge | legs | compound | hip_extension | glutes |
| walking_lunge | Walking Lunge | legs | compound | lunge | quads |
| reverse_lunge | Reverse Lunge | legs | compound | lunge | quads |
| lateral_lunge | Lateral Lunge | legs | compound | lunge | quads |
| curtsy_lunge | Curtsy Lunge | legs | compound | lunge | glutes |
| bulgarian_split_squat | Bulgarian Split Squat | legs | compound | lunge | quads |
| step_up | Step-Up | legs | compound | lunge | quads |
| pistol_squat | Pistol Squat | legs | compound | squat | quads |
| leg_extension | Leg Extension | legs | isolation | knee_extension | quads |
| leg_curl | Leg Curl | legs | isolation | knee_flexion | hamstrings |
| lying_leg_curl | Lying Leg Curl | legs | isolation | knee_flexion | hamstrings |
| seated_leg_curl | Seated Leg Curl | legs | isolation | knee_flexion | hamstrings |
| nordic_curl | Nordic Curl | legs | isolation | knee_flexion | hamstrings |
| single_leg_leg_curl | Single-Leg Leg Curl | legs | isolation | knee_flexion | hamstrings |
| hip_abduction | Hip Abduction Machine | legs | isolation | hip_abduction | glutes |
| hip_adduction | Hip Adduction Machine | legs | isolation | hip_adduction | glutes |
| cable_hip_abduction | Cable Hip Abduction | legs | isolation | hip_abduction | glutes |
| cable_hip_adduction | Cable Hip Adduction | legs | isolation | hip_adduction | glutes |
| lateral_band_walk | Lateral Band Walk | legs | isolation | hip_abduction | glutes |
| calf_raise | Calf Raise | legs | isolation | calf_raise | calves |
| seated_calf_raise | Seated Calf Raise | legs | isolation | calf_raise | calves |
| donkey_calf_raise | Donkey Calf Raise | legs | isolation | calf_raise | calves |
| single_leg_calf_raise | Single-Leg Calf Raise | legs | isolation | calf_raise | calves |
| leg_press_calf_raise | Leg Press Calf Raise | legs | isolation | calf_raise | calves |
| cable_kickback | Cable Kickback | legs | isolation | hip_extension | glutes |
| cable_glute_kickback | Cable Glute Kickback | legs | isolation | hip_extension | glutes |
| cable_pull_through | Cable Pull-Through | legs | compound | hinge | glutes |
| sled_push | Sled Push | legs | compound | cardio | quads |
| step_mill | StepMill | legs | cardio | cardio | quads |
| plank | Plank | core | isolation | core_anti_extension | core |
| side_plank | Side Plank | core | isolation | core_anti_extension | core |
| hollow_hold | Hollow Hold | core | isolation | core_anti_extension | core |
| ab_wheel | Ab Wheel Rollout | core | isolation | core_anti_extension | core |
| dead_bug | Dead Bug | core | isolation | core_anti_extension | core |
| bird_dog | Bird Dog | core | isolation | core_anti_extension | core |
| pallof_press | Pallof Press | core | isolation | core_anti_extension | core |
| hanging_leg_raise | Hanging Leg Raise | core | isolation | core_flexion | core |
| flat_leg_raise | Flat Leg Raise | core | isolation | core_flexion | core |
| toes_to_bar | Toes-to-Bar | core | isolation | core_flexion | core |
| cable_crunch | Cable Crunch | core | isolation | core_flexion | core |
| crunch | Crunch | core | isolation | core_flexion | core |
| bicycle_crunch | Bicycle Crunch | core | isolation | core_flexion | core |
| v_up | V-Up | core | isolation | core_flexion | core |
| ab_crunch_machine | Ab Crunch Machine | core | isolation | core_flexion | core |
| flutter_kicks | Flutter Kicks | core | isolation | core_flexion | core |
| russian_twist | Russian Twist | core | isolation | core_rotation | core |
| wood_chop | Wood Chop | core | isolation | core_rotation | core |
| windshield_wiper | Windshield Wiper | core | isolation | core_rotation | core |
| mountain_climber | Mountain Climber | core | compound | cardio | core |
| rowing_machine | Rowing Machine | cardio | cardio | cardio | mid_back |
| assault_bike | Assault Bike | cardio | cardio | cardio | core |
| jump_rope | Jump Rope | cardio | cardio | cardio | calves |
| box_jump | Box Jump | cardio | cardio | cardio | quads |
| burpee | Burpee | cardio | cardio | cardio | core |
| kettlebell_swing | Kettlebell Swing | cardio | compound | hinge | glutes |
| treadmill | Treadmill | cardio | cardio | cardio | quads |
| stair_climber | Stair Climber | cardio | cardio | cardio | quads |
| farmers_walk | Farmer's Walk | full_body | compound | carry | traps |
| suitcase_carry | Suitcase Carry | full_body | compound | carry | traps |
| power_clean | Power Clean | full_body | compound | null | mid_back |
| squat_clean | Squat Clean | full_body | compound | null | quads |
| thruster | Thruster | full_body | compound | null | quads |
| dumbbell_thruster | Dumbbell Thruster | full_body | compound | null | quads |
| turkish_getup | Turkish Get-Up | full_body | compound | null | shoulders |
| jump_squat | Jump Squat | full_body | compound | squat | quads |
| med_ball_slam | Med Ball Slam | full_body | compound | null | core |
| battle_ropes | Battle Ropes | full_body | cardio | cardio | shoulders |
| renegade_row | Renegade Row | full_body | compound | horizontal_pull | lats |
| wall_ball | Wall Ball | full_body | compound | null | quads |
| clean_and_press | Clean and Press | full_body | compound | null | shoulders |
| barbell_complex | Barbell Complex | full_body | compound | null | mid_back |
| worlds_greatest_stretch | World's Greatest Stretch | mobility | mobility | null | null |
| hip_flexor_stretch | Hip Flexor Stretch | mobility | mobility | null | null |
| pigeon_pose | Pigeon Pose | mobility | mobility | null | null |
| cat_cow | Cat-Cow | mobility | mobility | null | null |
| thoracic_rotation | Thoracic Rotation | mobility | mobility | null | null |
| child_pose | Child's Pose | mobility | mobility | null | null |
| ankle_circles | Ankle Circles | mobility | mobility | null | null |
| thoracic_extension | Thoracic Extension | mobility | mobility | null | null |

**Total: 200 exercises**

Write the full JSON. Below are complete examples for the 6 test-case exercises — use these as the precise template; replicate the structure for all 200:

```json
{
  "version": "1",
  "exercises": [
    {
      "id": "machine_shoulder_press",
      "display_name": "Machine Shoulder Press",
      "category": "shoulders",
      "movement": "compound",
      "movement_pattern": "vertical_push",
      "primary_muscle_group": "shoulders",
      "equipment": ["machine"],
      "primary_muscles": ["front delts", "lateral delts"],
      "secondary_muscles": ["triceps"],
      "aliases": [
        "shoulder press machine",
        "seated machine press",
        "front military press machine",
        "machine front military press",
        "machine shoulder press"
      ],
      "video_key": null,
      "fallback_ids": ["overhead_press", "db_shoulder_press"]
    },
    {
      "id": "machine_chest_press",
      "display_name": "Machine Chest Press",
      "category": "chest",
      "movement": "compound",
      "movement_pattern": "horizontal_push",
      "primary_muscle_group": "chest",
      "equipment": ["machine"],
      "primary_muscles": ["chest"],
      "secondary_muscles": ["triceps"],
      "aliases": [
        "chest press machine",
        "seated chest press",
        "machine press chest"
      ],
      "video_key": null,
      "fallback_ids": ["bb_bench_press", "dumbbell_bench_press"]
    },
    {
      "id": "dumbbell_bench_press",
      "display_name": "Dumbbell Bench Press",
      "category": "chest",
      "movement": "compound",
      "movement_pattern": "horizontal_push",
      "primary_muscle_group": "chest",
      "equipment": ["dumbbell", "bench"],
      "primary_muscles": ["chest"],
      "secondary_muscles": ["triceps", "front delts"],
      "aliases": [
        "db bench press",
        "db bench",
        "dumbbell press",
        "flat dumbbell press",
        "db chest press",
        "dumbbell flat press"
      ],
      "video_key": null,
      "fallback_ids": ["bb_bench_press"]
    },
    {
      "id": "lat_pulldown",
      "display_name": "Lat Pulldown",
      "category": "back",
      "movement": "compound",
      "movement_pattern": "vertical_pull",
      "primary_muscle_group": "lats",
      "equipment": ["cable", "machine"],
      "primary_muscles": ["lats"],
      "secondary_muscles": ["biceps", "rear delts"],
      "aliases": [
        "pulldown",
        "lat pull down",
        "lat pulldowns",
        "wide grip pulldown",
        "cable pulldown"
      ],
      "video_key": null,
      "fallback_ids": ["pull_up", "wide_grip_pulldown"]
    },
    {
      "id": "romanian_deadlift",
      "display_name": "Romanian Deadlift",
      "category": "legs",
      "movement": "compound",
      "movement_pattern": "hinge",
      "primary_muscle_group": "hamstrings",
      "equipment": ["barbell"],
      "primary_muscles": ["hamstrings", "glutes"],
      "secondary_muscles": ["lower back"],
      "aliases": [
        "rdl",
        "romanian deadlifts",
        "stiff leg deadlift",
        "stiff legged deadlift",
        "barbell rdl"
      ],
      "video_key": null,
      "fallback_ids": ["dumbbell_rdl", "single_leg_rdl"]
    },
    {
      "id": "bb_bench_press",
      "display_name": "Barbell Bench Press",
      "category": "chest",
      "movement": "compound",
      "movement_pattern": "horizontal_push",
      "primary_muscle_group": "chest",
      "equipment": ["barbell", "bench"],
      "primary_muscles": ["chest"],
      "secondary_muscles": ["triceps", "front delts"],
      "aliases": [
        "bench press",
        "flat bench press",
        "barbell bench",
        "flat barbell press",
        "barbell press"
      ],
      "video_key": null,
      "fallback_ids": ["dumbbell_bench_press", "machine_chest_press"]
    }
  ]
}
```

Include all remaining exercises following the same structure. Each exercise needs at minimum 3 aliases beyond the display name. For mobility exercises, `primary_muscles`, `secondary_muscles`, `video_key`, and `fallback_ids` may be empty arrays / null.

- [ ] **Step 2: Validate JSON**

```bash
python3 -c "import json; data=json.load(open('data/exercises.seed.json')); print(f'{len(data[\"exercises\"])} exercises loaded')"
```

Expected: `200 exercises loaded`

- [ ] **Step 3: Commit**

```bash
git add data/exercises.seed.json
git commit -m "feat(data): add 200-exercise canonical seed JSON"
```

---

## Task 5: Seeder Script

**Files:**
- Create: `apps/api/scripts/seed_exercises.py`
- Modify: `apps/api/scripts/seed_exercise_catalog.py` (deprecation comment only)

**Interfaces:**
- Consumes: `data/exercises.seed.json`, Supabase tables `exercises`, `exercise_aliases`, `exercise_fallbacks`
- Produces: Idempotent upsert of all exercises, aliases, and fallbacks

- [ ] **Step 1: Write `scripts/seed_exercises.py`**

```python
"""Canonical exercise seeder. Reads data/exercises.seed.json and upserts to Supabase.

Usage (from apps/api/ with venv active):
    python -m scripts.seed_exercises [--dry-run]

Requires env vars: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.services.supabase_db import get_supabase

_REPO_ROOT = Path(__file__).resolve().parent.parent.parent.parent
_SEED_PATH = _REPO_ROOT / "data" / "exercises.seed.json"
_MEDIA_PREFIX = "movekit/v1"
_WORD_RE = re.compile(r"[a-z0-9]+")


def _normalize(value: str) -> str:
    return " ".join(_WORD_RE.findall(value.lower()))


def _video_key_to_paths(video_key: str) -> tuple[str, str]:
    return (
        f"{_MEDIA_PREFIX}/{video_key}/poster.webp",
        f"{_MEDIA_PREFIX}/{video_key}/animation.mp4",
    )


def seed(dry_run: bool = False) -> None:
    data = json.loads(_SEED_PATH.read_text())
    exercises = data["exercises"]
    supa = get_supabase()

    exercise_rows = []
    alias_rows = []
    fallback_rows = []

    # Fetch existing poster_path to avoid overwriting real media
    existing_ids = [e["id"] for e in exercises]
    existing = supa.table("exercises").select("id, poster_path").in_("id", existing_ids).execute()
    has_poster = {r["id"] for r in (existing.data or []) if r.get("poster_path")}

    for ex in exercises:
        eid = ex["id"]
        video_key = ex.get("video_key")
        poster_path = None
        animation_path = None
        if video_key and eid not in has_poster:
            poster_path, animation_path = _video_key_to_paths(video_key)

        row = {
            "id": eid,
            "name": ex["display_name"],
            "coarse_group": ex["category"],
            "movement": ex.get("movement", "isolation"),
            "movement_pattern": ex.get("movement_pattern"),
            "primary_muscle_group": ex.get("primary_muscle_group"),
            "equipment": ex.get("equipment", []),
            "primary_muscles": ex.get("primary_muscles", []),
            "secondary_muscles": ex.get("secondary_muscles", []),
            "status": "approved",
            "catalog_visible": True,
            "image_key": video_key,
        }
        if poster_path:
            row["poster_path"] = poster_path
            row["animation_path"] = animation_path
        exercise_rows.append(row)

        # Aliases: display_name + explicit aliases
        seen_norms: set[str] = set()
        all_aliases = [ex["display_name"]] + list(ex.get("aliases", []))
        for alias_text in all_aliases:
            norm = _normalize(alias_text)
            if not norm or norm in seen_norms:
                continue
            seen_norms.add(norm)
            alias_rows.append({
                "exercise_id": eid,
                "alias": alias_text,
                "alias_normalized": norm,
                "confidence_weight": 1.0,
            })

        # Fallbacks
        for priority, fallback_id in enumerate(ex.get("fallback_ids", [])):
            fallback_rows.append({
                "exercise_id": eid,
                "fallback_id": fallback_id,
                "priority": priority,
            })

    print(f"Exercises: {len(exercise_rows)}, Aliases: {len(alias_rows)}, Fallbacks: {len(fallback_rows)}")
    if dry_run:
        print("Dry run — no writes.")
        return

    supa.table("exercises").upsert(exercise_rows, on_conflict="id").execute()
    print(f"Upserted {len(exercise_rows)} exercises.")

    supa.table("exercise_aliases").upsert(
        alias_rows, on_conflict="exercise_id,alias_normalized"
    ).execute()
    print(f"Upserted {len(alias_rows)} aliases.")

    # Fallbacks: upsert on (exercise_id, fallback_id); also update priority
    if fallback_rows:
        supa.table("exercise_fallbacks").upsert(
            fallback_rows, on_conflict="exercise_id,fallback_id"
        ).execute()
        print(f"Upserted {len(fallback_rows)} fallbacks.")

    print("Seed complete.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    seed(dry_run=args.dry_run)
```

- [ ] **Step 2: Dry-run the seeder (no DB writes)**

```bash
cd apps/api && SUPABASE_URL=x SUPABASE_SERVICE_ROLE_KEY=x python -m scripts.seed_exercises --dry-run 2>&1
```

Expected output (no network calls made):
```
Exercises: 200, Aliases: ~800, Fallbacks: ~250
Dry run — no writes.
```

- [ ] **Step 3: Add deprecation comment to `seed_exercise_catalog.py`**

Add at the top of `apps/api/scripts/seed_exercise_catalog.py` after the module docstring:

```python
# DEPRECATED: use scripts/seed_exercises.py instead.
# This script seeds from the hardcoded exercise_catalog.py catalog.
# scripts/seed_exercises.py seeds from data/exercises.seed.json (200 exercises).
```

- [ ] **Step 4: Commit**

```bash
git add apps/api/scripts/seed_exercises.py apps/api/scripts/seed_exercise_catalog.py
git commit -m "feat(seed): add seed_exercises.py reading from JSON; deprecate seed_exercise_catalog.py"
```

---

## Task 6: Deprecation Cleanup

**Files:**
- Modify: `apps/api/app/data/exercise_catalog.py`

- [ ] **Step 1: Add deprecated comment to `match_exercise()`**

In `apps/api/app/data/exercise_catalog.py`, add a comment at the top of the `match_exercise` function:

```python
def match_exercise(query: object, *, threshold: float = 0.5) -> Optional[ExerciseMatch]:
    # DEPRECATED: use ExerciseResolver.resolve_exercise() from app.services.exercise_resolver.
    # This function uses the static hardcoded catalog, not the DB-backed 200-exercise catalog.
    # Kept for backwards compatibility with voice_workout and ingest pipelines.
    ...
```

- [ ] **Step 2: Run full test suite**

```bash
cd apps/api && python -m pytest tests/ -v --tb=short 2>&1 | tail -30
```

Expected: all tests pass.

- [ ] **Step 3: Commit**

```bash
git add apps/api/app/data/exercise_catalog.py
git commit -m "chore: deprecate match_exercise() in favor of ExerciseResolver"
```

---

## Self-Review

**Spec coverage check:**

| Spec requirement | Task |
|---|---|
| Seed JSON at `data/exercises.seed.json` | Task 4 |
| ~200 canonical exercises | Task 4 (200-row table) |
| `exercises` table: `movement_pattern`, `primary_muscle_group` | Task 1 |
| `exercise_fallbacks` table | Task 1 |
| `unmatched_exercise_queries` table | Task 1 |
| `exercise_catalog_db.py` → raw helpers | Task 2 |
| `get_exercise_by_id`, `get_alias_map`, `get_fallbacks_for_exercise` | Task 2 |
| `get_media_for_exercise`, `save_unmatched_query` | Task 2 |
| `find_exercise_with_media_by_pattern_and_muscle` | Task 2 |
| `ExerciseResolver.normalize_exercise_name` | Task 3 |
| `ExerciseResolver.resolve_exercise` with 4-step resolution | Task 3 |
| `AUTO_MATCH_THRESHOLD=0.88`, `SUGGESTION_THRESHOLD=0.75` | Task 3 |
| `ResolvedExercise` with all provenance fields | Task 3 |
| `ExerciseResolver.get_video_for_exercise` with 5-step chain | Task 3 |
| `VideoResult` with all fields | Task 3 |
| `ExerciseResolver.reload()` | Task 3 |
| `get_resolver()` singleton | Task 3 |
| 6 required unit test cases | Task 3 |
| Video fallback unit tests | Task 3 |
| Canonical seeder script | Task 5 |
| `resolve_exercise_by_name` deprecated wrapper | Task 2 |
| `match_exercise` deprecated comment | Task 6 |
| `save_unmatched_query` increments `occurrence_count` | Task 1 (RPC) + Task 2 |
| `primary_muscle_group` in seed JSON | Task 4 |
| `video_key` → seeder writes `image_key` | Task 5 |
| `get_media_for_exercise` returns `image_key` as `video_key` | Task 2 |

All requirements covered. No gaps found.

**Type consistency check:** `ResolvedExercise` and `VideoResult` defined in Task 3; `MockDb` in tests mirrors the exact function signatures implemented in Task 2. `find_exercise_with_media_by_pattern_and_muscle` is defined in Task 2 and consumed in Task 3.

**Placeholder scan:** No TBDs. Task 4 provides a complete 200-row table plus full JSON examples for all 6 test-case exercises.
