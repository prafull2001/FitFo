# Exercise Mapping System Design

**Date:** 2026-06-20  
**Status:** Approved

---

## Overview

Expand the existing exercise catalog from ~65 hardcoded exercises to ~200 canonical exercises in a JSON seed file, introduce a clean `ExerciseResolver` service as the single canonical resolution path, add two new DB tables (`exercise_fallbacks`, `unmatched_exercise_queries`), and wire a 5-step video fallback chain with full provenance tracking.

---

## Goals

- ~200 canonical exercises with rich alias coverage in a JSON seed file
- Single canonical Python resolution path: `ExerciseResolver.resolve_exercise(name)`
- 5-step video fallback chain returning structured provenance
- Automatic tracking of low-confidence and unmatched queries
- `exercise_catalog_db.py` reduced to raw DB access helpers only
- Backwards-compatible thin wrappers for existing call sites

---

## Non-Goals

- Real semantic/embedding-based matching (placeholder hook only)
- Replacing `poster_path` / `animation_path` with `video_key` — `video_key` is for seeding only
- Renaming the existing `movement` column (compound/isolation)

---

## Data Model

### Seed JSON — `data/exercises.seed.json` (repo root)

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
        "machine front military press"
      ],
      "video_key": "machine-shoulder-press",
      "fallback_ids": ["overhead_press", "db_shoulder_press"]
    }
  ]
}
```

**Field notes:**
- `id` — snake_case canonical identifier, source of truth
- `display_name` — human-readable label, not used for matching
- `category` — coarse group: `chest | back | shoulders | arms | legs | core | cardio | mobility`
- `movement` — `compound | isolation | cardio | mobility | stability` (existing column, unchanged)
- `movement_pattern` — biomechanical pattern (see vocabulary below)
- `primary_muscle_group` — single coarse string for video fallback matching
- `aliases` — additional names and common misspellings; the seeder also adds `display_name` as an alias
- `video_key` — logical media key (e.g. `"machine-shoulder-press"`); used by seeder to construct `poster_path` / `animation_path` if those columns are currently null: `movekit/v1/{video_key}/poster.webp` and `movekit/v1/{video_key}/animation.mp4`
- `fallback_ids` — ordered list of exercise ids for explicit video fallback (priority = array index)

### `movement_pattern` Vocabulary (23 values)

| Pattern | Example exercises |
|---|---|
| `horizontal_push` | barbell bench press, machine chest press, push-up |
| `vertical_push` | overhead press, machine shoulder press |
| `horizontal_pull` | bent-over row, seated cable row, machine row |
| `vertical_pull` | lat pulldown, pull-up, chin-up |
| `squat` | back squat, goblet squat, leg press, hack squat |
| `hinge` | deadlift, RDL, good morning |
| `lunge` | walking lunge, Bulgarian split squat, reverse lunge |
| `hip_extension` | hip thrust, glute bridge |
| `knee_flexion` | leg curl, Nordic curl |
| `knee_extension` | leg extension |
| `hip_abduction` | hip abduction machine, lateral band walk |
| `hip_adduction` | hip adduction machine |
| `elbow_flexion` | barbell curl, dumbbell curl, hammer curl |
| `elbow_extension` | tricep pushdown, skull crusher, overhead tricep extension |
| `shoulder_abduction` | lateral raise, cable lateral raise |
| `shoulder_flexion` | front raise |
| `shoulder_horizontal_abduction` | rear delt fly, face pull |
| `core_flexion` | crunch, hanging leg raise, cable crunch |
| `core_anti_extension` | plank, ab wheel rollout |
| `core_rotation` | Russian twist, wood chop, Pallof press |
| `calf_raise` | standing calf raise, seated calf raise |
| `carry` | farmer's walk, suitcase carry |
| `cardio` | rowing machine, assault bike, jump rope |

### `primary_muscle_group` Vocabulary

Single coarse string used for video fallback step 3/4. Values:

`chest | lats | mid_back | shoulders | hamstrings | quads | glutes | triceps | biceps | core | calves | traps | forearms`

---

## Database Changes — Migration `041_exercise_resolver.sql`

### New column on `exercises`

```sql
ALTER TABLE public.exercises
  ADD COLUMN IF NOT EXISTS movement_pattern text,
  ADD COLUMN IF NOT EXISTS primary_muscle_group text;

ALTER TABLE public.exercises
  DROP CONSTRAINT IF EXISTS exercises_movement_pattern_chk;
ALTER TABLE public.exercises
  ADD CONSTRAINT exercises_movement_pattern_chk
    CHECK (movement_pattern IN (
      'horizontal_push', 'vertical_push', 'horizontal_pull', 'vertical_pull',
      'squat', 'hinge', 'lunge', 'hip_extension', 'knee_flexion', 'knee_extension',
      'hip_abduction', 'hip_adduction', 'elbow_flexion', 'elbow_extension',
      'shoulder_abduction', 'shoulder_flexion', 'shoulder_horizontal_abduction',
      'core_flexion', 'core_anti_extension', 'core_rotation',
      'calf_raise', 'carry', 'cardio'
    ));

CREATE INDEX IF NOT EXISTS idx_exercises_movement_pattern
  ON public.exercises (movement_pattern, primary_muscle_group)
  WHERE status = 'approved';
```

### `exercise_fallbacks`

```sql
CREATE TABLE IF NOT EXISTS public.exercise_fallbacks (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  exercise_id text NOT NULL REFERENCES public.exercises(id) ON DELETE CASCADE,
  fallback_id text NOT NULL REFERENCES public.exercises(id) ON DELETE CASCADE,
  priority    int  NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT exercise_fallbacks_no_self_ref CHECK (exercise_id <> fallback_id),
  CONSTRAINT exercise_fallbacks_unique_pair UNIQUE (exercise_id, fallback_id),
  CONSTRAINT exercise_fallbacks_unique_priority UNIQUE (exercise_id, priority)
);

CREATE INDEX IF NOT EXISTS idx_exercise_fallbacks_exercise_priority
  ON public.exercise_fallbacks (exercise_id, priority);
```

### `unmatched_exercise_queries`

```sql
CREATE TABLE IF NOT EXISTS public.unmatched_exercise_queries (
  id                   uuid      PRIMARY KEY DEFAULT gen_random_uuid(),
  query                text      NOT NULL,
  query_normalized     text      NOT NULL,
  confidence           numeric   NOT NULL DEFAULT 0,
  suggested_exercise_id text     REFERENCES public.exercises(id),
  resolved_to          text      REFERENCES public.exercises(id),
  source               text,
  occurrence_count     int       NOT NULL DEFAULT 1,
  reviewed_at          timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  last_seen_at         timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_unmatched_queries_normalized_unique
  ON public.unmatched_exercise_queries (query_normalized);
CREATE INDEX IF NOT EXISTS idx_unmatched_queries_unreviewed
  ON public.unmatched_exercise_queries (reviewed_at)
  WHERE reviewed_at IS NULL;
```

`save_unmatched_query` upserts on `query_normalized` (unique index above). On conflict: increments `occurrence_count`, updates `last_seen_at`, and sets `confidence` to the higher of the existing vs new value.

`source` is a free-text caller tag, e.g. `"voice_workout"`, `"creator_import"`, `"ingest_pipeline"`, `"exercise_router"`. Used for admin triage.

RLS: `exercise_fallbacks` readable by `anon, authenticated` (same pattern as `exercises`). `unmatched_exercise_queries` is service-role write only; no anon read.

---

## `exercise_catalog_db.py` — Refactored to Raw DB Helpers

Keeps only:

| Function | Signature | Notes |
|---|---|---|
| `load_approved_catalog()` | `() -> tuple[ExerciseEntry, ...]` | unchanged; 5-min TTL cache |
| `get_exercise_by_id(id)` | `(str) -> dict \| None` | replaces `get_exercise()` |
| `get_alias_map(ids)` | `(list[str]) -> dict[str, list[str]]` | includes `display_name` as alias; refactored from `_load_aliases` |
| `get_fallbacks_for_exercise(id)` | `(str) -> list[str]` | ordered fallback exercise ids |
| `get_media_for_exercise(id)` | `(str) -> dict \| None` | returns `image_key` aliased as `video_key` in response |
| `save_unmatched_query(...)` | see below | upserts on `query_normalized`; increments `occurrence_count` |
| `list_exercises(...)` | unchanged | used by admin/catalog endpoints |

`get_media_for_exercise()` returns:
```python
{
  "exercise_id": str,
  "video_key": str | None,      # from image_key column
  "poster_path": str | None,
  "animation_path": str | None,
  "poster_url": str | None,     # constructed from EXERCISE_MEDIA_BASE_URL
  "animation_url": str | None,
}
```

Exact media check in `ExerciseResolver` considers a row as "has media" when `animation_path or poster_path` is non-null.

`save_unmatched_query()` signature:
```python
def save_unmatched_query(
    query: str,
    query_normalized: str,
    confidence: float,
    suggested_exercise_id: str | None = None,
    source: str | None = None,
) -> None
```
Upserts on `query_normalized`: if the row already exists, increments `occurrence_count` and updates `last_seen_at`. Sets `confidence` to the higher of existing vs new.

**Deprecated wrappers (kept for backwards compat):**
```python
# DEPRECATED: use ExerciseResolver.resolve_exercise() instead
def resolve_exercise_by_name(name: str) -> dict | None: ...
```
```python
# In exercise_catalog.py:
# DEPRECATED: use ExerciseResolver.resolve_exercise() instead
def match_exercise(query) -> ExerciseMatch | None: ...
```

---

## `ExerciseResolver` — `app/services/exercise_resolver.py`

### Constants
```python
AUTO_MATCH_THRESHOLD = 0.88    # fuzzy score for confident auto-resolve
SUGGESTION_THRESHOLD = 0.75    # fuzzy score for save-as-suggestion, no auto-resolve
```

### Return Types

```python
@dataclass
class ResolvedExercise:
    exercise_id: str
    display_name: str
    confidence: float
    method: str               # "exact" | "fuzzy" | "unmatched"
    is_fallback: bool
    normalized_query: str     # what was actually looked up
    matched_alias: str | None # which alias triggered the match
    needs_review: bool        # True when score 0.75–0.88 or unmatched

@dataclass
class VideoResult:
    exercise_id: str                   # originally requested id
    source_exercise_id: str            # whose media is being used
    is_fallback: bool
    fallback_reason: str | None        # None | "explicit_fallback" |
                                       # "same_movement_pattern_and_primary_muscle" |
                                       # "same_primary_muscle" | "generic_category"
    video_key: str | None
    poster_path: str | None
    animation_path: str | None
    poster_url: str | None
    animation_url: str | None
```

### Interface

```python
class ExerciseResolver:
    def normalize_exercise_name(self, name: str) -> str
    
    def resolve_exercise(
        self,
        name: str,
        source: str | None = None,
        context: dict | None = None,
        allow_generic_fallback: bool = False,
    ) -> ResolvedExercise | None
    
    def get_video_for_exercise(self, exercise_id: str) -> VideoResult | None
    
    def reload(self) -> None
```

### `normalize_exercise_name(name)`

Lowercase → strip punctuation → collapse whitespace. Same algorithm as `normalize_name()` in `exercise_catalog.py`.

### `resolve_exercise()` — Resolution Order

**Step 1 — Exact normalized alias match**
- Build in-memory alias index on first call (or after `reload()`): `normalized_alias_string → exercise_id`
- Built from `get_alias_map()` which includes `display_name` entries
- If hit: `confidence=1.0`, `method="exact"`, `needs_review=False`

**Step 2 — Fuzzy alias match**
- Score = token-set Jaccard overlap × 0.6 + character SequenceMatcher ratio × 0.4, maximized across all aliases for each exercise (same algorithm as existing `_fuzzy_score()`)
- Score ≥ `AUTO_MATCH_THRESHOLD` (0.88): `method="fuzzy"`, `needs_review=False`, auto-resolve
- Score in `[SUGGESTION_THRESHOLD, AUTO_MATCH_THRESHOLD)` (0.75–0.88): call `save_unmatched_query()` with `suggested_exercise_id`, return `None`

**Step 3 — Semantic fallback placeholder**
- Not implemented. Logs a debug message. Returns `None` from this step.

**Step 4 — Unmatched**
- Call `save_unmatched_query()` with no suggestion
- If `allow_generic_fallback=True` and `context` contains a category: return the hardcoded per-category generic exercise with `is_fallback=True`, `method="unmatched"`, `needs_review=True`
- Otherwise return `None`

### `get_video_for_exercise()` — Video Fallback Chain

**Step 1 — Exact media**
- `get_media_for_exercise(exercise_id)` returns row where `animation_path or poster_path` is non-null
- `is_fallback=False`, `fallback_reason=None`

**Step 2 — Explicit fallback_ids**
- `get_fallbacks_for_exercise(exercise_id)` in priority order
- First fallback_id whose media row has `animation_path or poster_path`
- `is_fallback=True`, `fallback_reason="explicit_fallback"`

**Step 3 — Same `movement_pattern` + same `primary_muscle_group`**
- Query `exercises` for rows matching both fields, with media, `status='approved'`
- Exclude the original `exercise_id`
- `is_fallback=True`, `fallback_reason="same_movement_pattern_and_primary_muscle"`

**Step 4 — Same `primary_muscle_group`**
- Query `exercises` for rows matching `primary_muscle_group`, with media
- `is_fallback=True`, `fallback_reason="same_primary_muscle"`

**Step 5 — Generic category**
- Hardcoded dict mapping `category → exercise_id` (e.g. `"shoulders" → "db_shoulder_press"`)
- `is_fallback=True`, `fallback_reason="generic_category"`
- Returns `None` if no category mapping exists

### Construction and Module Singleton

```python
_resolver: ExerciseResolver | None = None

def get_resolver() -> ExerciseResolver:
    global _resolver
    if _resolver is None:
        _resolver = ExerciseResolver()
    return _resolver
```

`ExerciseResolver.__init__` accepts an optional `supabase` client for dependency injection in tests. When not provided, uses `get_supabase()` lazily.

### `reload()`

Clears the in-memory alias index, fallback cache, and media cache. Thread-safe (sets to `None`, Python GIL covers single-assignment). Logs a message.

---

## Seeder — `scripts/seed_exercises.py`

Replaces `scripts/seed_exercise_catalog.py` as the canonical seeder. The old file remains with a deprecation comment.

**Steps:**
1. Load `data/exercises.seed.json`
2. For each exercise:
   - Upsert `exercises` on `id` — writes all fields including `movement_pattern`, `primary_muscle_group`; constructs `poster_path`/`animation_path` from `video_key` only if those columns are currently null
   - Upsert `exercise_aliases` on `(exercise_id, alias_normalized)` — seeds all `aliases` entries plus `display_name` normalized
   - Upsert `exercise_fallbacks` on `(exercise_id, fallback_id)` — priority = index in `fallback_ids` array
3. Report counts: exercises upserted, aliases upserted, fallbacks upserted

**R2 path construction:**
```
poster_path  = f"movekit/v1/{video_key}/poster.webp"
animation_path = f"movekit/v1/{video_key}/animation.mp4"
```
Only written when `video_key` is non-null and the existing DB row has null `poster_path`.

---

## Unit Tests — `apps/api/tests/test_exercise_resolver.py`

All tests mock the DB layer via constructor injection. No Supabase calls.

### Required resolution cases

| Input | Expected `exercise_id` | Expected `method` |
|---|---|---|
| `"machine shoulder press"` | `machine_shoulder_press` | `exact` |
| `"front military press machine"` | `machine_shoulder_press` | `exact` |
| `"seated chest press"` | `machine_chest_press` | `exact` |
| `"db bench"` | `dumbbell_bench_press` | `fuzzy` |
| `"lat pull down"` | `lat_pulldown` | `exact` |
| `"rdl"` | `romanian_deadlift` | `exact` |

**Note on `dumbbell_bench_press` vs `db_bench_press`:** The hardcoded fallback catalog in `exercise_catalog.py` uses id `db_bench_press`. The new seed JSON uses `dumbbell_bench_press` as the canonical id. These coexist: `db_bench_press` lives in the Python-only fallback path; `dumbbell_bench_press` is the DB-seeded canonical. The seeder should add `"db bench"` and `"db bench press"` as aliases for `dumbbell_bench_press`. Unit tests mock the DB layer and use `dumbbell_bench_press` throughout.

### Additional cases

- Garbage query `"xyzzy floob press"` → `None`, `save_unmatched_query` called
- Score in 0.75–0.88 range → `None`, `save_unmatched_query` called with `suggested_exercise_id`
- `allow_generic_fallback=True` with category context → returns fallback `ResolvedExercise`
- `needs_review=True` when method is `"unmatched"`
- `matched_alias` populated for exact and fuzzy hits

### Video fallback cases

- Exercise with media → `is_fallback=False`, `fallback_reason=None`
- Exercise without media, has `fallback_ids` → step 2 fires
- Exercise without media or fallbacks → step 3 fires (same `movement_pattern` + `primary_muscle_group`)
- Nothing until step 5 → `fallback_reason="generic_category"`

### Infrastructure

- `reload()` resets alias index and subsequent resolve uses freshly built index
- `save_unmatched_query` upserts: second call with same normalized query increments `occurrence_count`

---

## File Changes Summary

| File | Change |
|---|---|
| `data/exercises.seed.json` | **New** — ~200 exercises |
| `apps/api/sql/041_exercise_resolver.sql` | **New** — migration |
| `apps/api/app/services/exercise_resolver.py` | **New** — `ExerciseResolver` class |
| `apps/api/app/services/exercise_catalog_db.py` | **Refactor** — raw DB helpers only; deprecated wrapper kept |
| `apps/api/app/data/exercise_catalog.py` | **Minor** — `match_exercise()` deprecated wrapper added |
| `apps/api/scripts/seed_exercises.py` | **New** — canonical seeder |
| `apps/api/scripts/seed_exercise_catalog.py` | **Deprecation comment added** |
| `apps/api/tests/test_exercise_resolver.py` | **New** — unit tests |
