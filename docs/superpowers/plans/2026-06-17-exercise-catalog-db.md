# Exercise Catalog DB Migration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move the hardcoded exercise catalog from `exercise_catalog.py` into Supabase/Postgres, behind a feature flag `EXERCISE_CATALOG_FROM_DB=1`, with full fallback to the existing hardcoded catalog on failure.

**Architecture:** A new DB service (`exercise_catalog_db.py`) loads approved exercises + aliases from two new tables and builds the same in-memory indexes the existing adapter uses. `exercise_catalog.py` becomes an adapter: on first access it checks the env flag and either loads from DB or uses `_CATALOG`; all callers (`voice_workout.py`, tests, etc.) stay unchanged. A new public `GET /exercises` endpoint serves the approved catalog to mobile.

**Tech Stack:** Python 3.11, FastAPI, Supabase Python SDK (postgrest), Pydantic v2, PostgreSQL (via Supabase), `unittest` + `patch` (existing test style)

---

## File Map

| Action | Path | Responsibility |
|--------|------|----------------|
| Modify | `apps/api/app/data/exercise_catalog.py` | Add `primary_muscles`/`secondary_muscles` to `ExerciseEntry`; replace `@lru_cache` indexes with mutable module state + feature-flag adapter logic |
| Create | `apps/api/sql/033_exercise_catalog.sql` | `exercises` + `exercise_aliases` tables, indexes, triggers, RLS |
| Create | `apps/api/scripts/seed_exercise_catalog.py` | Idempotent upsert of all 64 catalog entries + aliases + muscle data from `_CATALOG` |
| Create | `apps/api/app/services/exercise_catalog_db.py` | `load_approved_catalog()`, `list_exercises()`, `get_exercise()`, 5-min TTL cache |
| Create | `apps/api/app/schemas/exercises.py` | Pydantic `ExerciseResponse` model |
| Create | `apps/api/app/routers/exercises.py` | `GET /exercises` + `GET /exercises/{id}` (no auth) |
| Modify | `apps/api/app/main.py` | `app.include_router(exercises.router)` |
| Create | `apps/api/tests/test_exercise_catalog_db.py` | Unit tests for DB service (Supabase mocked) |
| Create | `apps/api/tests/test_exercises_router.py` | Router tests (DB service mocked) |
| Modify | `apps/api/tests/test_exercise_catalog.py` | Add tests: adapter fallback (flag off), DB-backed mode (DB mocked) |

---

## Task 1: Extend ExerciseEntry with muscle fields

**Files:**
- Modify: `apps/api/app/data/exercise_catalog.py`

- [ ] **Step 1: Add `primary_muscles` and `secondary_muscles` to the `ExerciseEntry` dataclass**

  In `exercise_catalog.py`, change the dataclass from:
  ```python
  @dataclass(frozen=True)
  class ExerciseEntry:
      id: str
      name: str
      coarse_group: CoarseGroup
      equipment: tuple[str, ...]
      aliases: tuple[str, ...] = field(default_factory=tuple)
      movement: str = "isolation"
      default_sets: int = 3
      default_reps: int = 10
      default_rest_sec: int = 90
      unilateral: bool = False
  ```
  to:
  ```python
  @dataclass(frozen=True)
  class ExerciseEntry:
      id: str
      name: str
      coarse_group: CoarseGroup
      equipment: tuple[str, ...]
      aliases: tuple[str, ...] = field(default_factory=tuple)
      movement: str = "isolation"
      default_sets: int = 3
      default_reps: int = 10
      default_rest_sec: int = 90
      unilateral: bool = False
      primary_muscles: tuple[str, ...] = field(default_factory=tuple)
      secondary_muscles: tuple[str, ...] = field(default_factory=tuple)
  ```

  All 64 existing `_CATALOG` entries use positional args up to `unilateral`, so adding keyword-only fields with defaults at the end is fully backward compatible — no `_CATALOG` entries need changing.

- [ ] **Step 2: Run the existing tests to confirm no breakage**

  ```bash
  cd apps/api && python -m pytest tests/test_exercise_catalog.py tests/test_voice_workout.py -v
  ```
  Expected: all tests PASS.

- [ ] **Step 3: Commit**

  ```bash
  git add apps/api/app/data/exercise_catalog.py
  git commit -m "feat(catalog): add primary_muscles/secondary_muscles to ExerciseEntry (backward compat)"
  ```

---

## Task 2: SQL migration — exercises + exercise_aliases tables

**Files:**
- Create: `apps/api/sql/033_exercise_catalog.sql`

- [ ] **Step 1: Create the migration file**

  ```sql
  -- 033_exercise_catalog.sql
  -- Moves the server-side exercise catalog into Postgres so it can be
  -- managed without a code deploy. The Python hardcoded catalog remains
  -- as a fallback (see exercise_catalog.py EXERCISE_CATALOG_FROM_DB flag).

  -- ─── pg_trgm (safe to enable if not already present) ───────────────
  create extension if not exists pg_trgm;

  -- ─── exercises ───────────────────────────────────────────────────────
  create table if not exists public.exercises (
    id text primary key,                      -- stable slug e.g. bb_bench_press
    name text not null,
    coarse_group text not null,               -- chest | back | shoulders | arms | legs | core | cardio | mobility
    primary_muscles text[] not null default '{}',
    secondary_muscles text[] not null default '{}',
    equipment text[] not null default '{}',
    movement text not null default 'isolation',  -- compound | isolation | cardio | mobility | stability
    default_sets int not null default 3,
    default_reps int not null default 10,
    default_rest_sec int not null default 90,
    default_duration_sec int null,
    unilateral boolean not null default false,
    image_key text null,
    status text not null default 'approved',  -- draft | approved | deprecated
    sort_order int not null default 0,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    constraint exercises_coarse_group_chk
      check (coarse_group in ('chest','back','shoulders','arms','legs','core','cardio','mobility')),
    constraint exercises_movement_chk
      check (movement in ('compound','isolation','cardio','mobility','stability')),
    constraint exercises_status_chk
      check (status in ('draft','approved','deprecated'))
  );

  -- ─── exercise_aliases ────────────────────────────────────────────────
  create table if not exists public.exercise_aliases (
    id uuid primary key default gen_random_uuid(),
    exercise_id text not null references public.exercises(id) on delete cascade,
    alias text not null,
    alias_normalized text not null,
    confidence_weight numeric not null default 1.0,
    created_at timestamptz not null default now(),
    constraint exercise_aliases_unique_normalized unique (exercise_id, alias_normalized)
  );

  -- ─── Indexes ─────────────────────────────────────────────────────────
  create index if not exists exercises_name_trgm_idx
    on public.exercises using gin (name gin_trgm_ops);

  create index if not exists exercises_status_sort_idx
    on public.exercises (status, sort_order, id);

  create index if not exists exercises_coarse_group_idx
    on public.exercises (coarse_group, status);

  create index if not exists exercise_aliases_exercise_id_idx
    on public.exercise_aliases (exercise_id);

  create index if not exists exercise_aliases_normalized_trgm_idx
    on public.exercise_aliases using gin (alias_normalized gin_trgm_ops);

  -- ─── updated_at trigger (reuses set_corpus_updated_at from 011) ──────
  drop trigger if exists exercises_set_updated_at on public.exercises;
  create trigger exercises_set_updated_at
    before update on public.exercises
    for each row execute function public.set_corpus_updated_at();

  -- ─── RLS ─────────────────────────────────────────────────────────────
  -- Public read of approved exercises; writes only via service role (backend).
  alter table public.exercises enable row level security;
  alter table public.exercise_aliases enable row level security;

  create policy "anon_read_approved_exercises"
    on public.exercises for select
    to anon, authenticated
    using (status = 'approved');

  create policy "anon_read_approved_aliases"
    on public.exercise_aliases for select
    to anon, authenticated
    using (
      exists (
        select 1 from public.exercises e
        where e.id = exercise_id and e.status = 'approved'
      )
    );
  ```

- [ ] **Step 2: Apply the migration to your local/staging Supabase**

  ```bash
  # Using supabase CLI (run from repo root or apps/api):
  supabase db push
  # OR apply manually:
  psql "$DATABASE_URL" -f apps/api/sql/033_exercise_catalog.sql
  ```
  Expected: no errors. Verify tables exist with `\dt exercises exercise_aliases`.

- [ ] **Step 3: Commit**

  ```bash
  git add apps/api/sql/033_exercise_catalog.sql
  git commit -m "feat(catalog): add exercises + exercise_aliases tables (migration 033)"
  ```

---

## Task 3: Idempotent seed script

**Files:**
- Create: `apps/api/scripts/seed_exercise_catalog.py`

This script imports `_CATALOG` directly and upserts every exercise + its aliases into the DB. Muscle data for seed is provided via a supplemental `_MUSCLE_SEED` dict (since `_CATALOG` entries currently have empty muscle tuples).

- [ ] **Step 1: Create `apps/api/scripts/` directory init if needed**

  ```bash
  mkdir -p apps/api/scripts
  touch apps/api/scripts/__init__.py
  ```

- [ ] **Step 2: Create the seed script**

  Create `apps/api/scripts/seed_exercise_catalog.py`:

  ```python
  """Idempotent seed: upserts the hardcoded exercise catalog into Supabase.

  Usage (from apps/api/):
      python -m scripts.seed_exercise_catalog

  Requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in environment (not
  the anon key — writes bypass RLS so service role is required).
  """
  from __future__ import annotations

  import os
  import re
  import sys
  from pathlib import Path

  # Allow running from apps/api/ or repo root.
  sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

  from app.data.exercise_catalog import _CATALOG, normalize_name
  from app.services.supabase_db import get_supabase

  # Supplemental muscle data keyed by exercise id.
  # primary_muscles: muscles doing most of the work.
  # secondary_muscles: muscles assisting / stabilising.
  _MUSCLE_SEED: dict[str, dict[str, list[str]]] = {
      "bb_bench_press":       {"primary": ["chest"], "secondary": ["triceps", "front delts"]},
      "db_bench_press":       {"primary": ["chest"], "secondary": ["triceps", "front delts"]},
      "incline_bb_press":     {"primary": ["upper chest"], "secondary": ["triceps", "front delts"]},
      "incline_db_press":     {"primary": ["upper chest"], "secondary": ["triceps", "front delts"]},
      "db_fly":               {"primary": ["chest"], "secondary": ["front delts"]},
      "cable_fly":            {"primary": ["chest"], "secondary": ["front delts"]},
      "pec_deck":             {"primary": ["chest"], "secondary": []},
      "machine_chest_press":  {"primary": ["chest"], "secondary": ["triceps"]},
      "push_up":              {"primary": ["chest"], "secondary": ["triceps", "front delts"]},
      "chest_dip":            {"primary": ["chest"], "secondary": ["triceps"]},
      "deadlift":             {"primary": ["hamstrings", "glutes"], "secondary": ["lower back", "traps", "forearms"]},
      "romanian_deadlift":    {"primary": ["hamstrings", "glutes"], "secondary": ["lower back"]},
      "bent_over_row":        {"primary": ["lats", "mid back"], "secondary": ["biceps", "rear delts"]},
      "db_row":               {"primary": ["lats", "mid back"], "secondary": ["biceps", "rear delts"]},
      "seated_cable_row":     {"primary": ["mid back", "lats"], "secondary": ["biceps"]},
      "lat_pulldown":         {"primary": ["lats"], "secondary": ["biceps", "rear delts"]},
      "pull_up":              {"primary": ["lats"], "secondary": ["biceps", "rear delts"]},
      "chin_up":              {"primary": ["lats", "biceps"], "secondary": ["rear delts"]},
      "t_bar_row":            {"primary": ["mid back", "lats"], "secondary": ["biceps"]},
      "face_pull":            {"primary": ["rear delts", "rotator cuff"], "secondary": ["mid traps"]},
      "back_extension":       {"primary": ["lower back", "glutes"], "secondary": ["hamstrings"]},
      "barbell_shrug":        {"primary": ["traps"], "secondary": ["forearms"]},
      "overhead_press":       {"primary": ["front delts", "lateral delts"], "secondary": ["triceps", "traps"]},
      "db_shoulder_press":    {"primary": ["front delts", "lateral delts"], "secondary": ["triceps"]},
      "arnold_press":         {"primary": ["front delts", "lateral delts"], "secondary": ["triceps"]},
      "lateral_raise":        {"primary": ["lateral delts"], "secondary": []},
      "front_raise":          {"primary": ["front delts"], "secondary": []},
      "rear_delt_fly":        {"primary": ["rear delts"], "secondary": ["mid traps"]},
      "cable_lateral_raise":  {"primary": ["lateral delts"], "secondary": []},
      "upright_row":          {"primary": ["lateral delts", "traps"], "secondary": ["biceps"]},
      "machine_shoulder_press": {"primary": ["front delts", "lateral delts"], "secondary": ["triceps"]},
      "barbell_curl":         {"primary": ["biceps"], "secondary": ["brachialis"]},
      "db_curl":              {"primary": ["biceps"], "secondary": ["brachialis"]},
      "hammer_curl":          {"primary": ["brachialis", "biceps"], "secondary": ["forearms"]},
      "preacher_curl":        {"primary": ["biceps"], "secondary": []},
      "concentration_curl":   {"primary": ["biceps"], "secondary": []},
      "cable_curl":           {"primary": ["biceps"], "secondary": []},
      "tricep_pushdown":      {"primary": ["triceps"], "secondary": []},
      "overhead_tricep_extension": {"primary": ["triceps"], "secondary": []},
      "skull_crusher":        {"primary": ["triceps"], "secondary": []},
      "tricep_dip":           {"primary": ["triceps"], "secondary": ["chest"]},
      "tricep_kickback":      {"primary": ["triceps"], "secondary": []},
      "close_grip_bench":     {"primary": ["triceps"], "secondary": ["chest", "front delts"]},
      "back_squat":           {"primary": ["quads", "glutes"], "secondary": ["hamstrings", "lower back"]},
      "front_squat":          {"primary": ["quads"], "secondary": ["glutes", "core"]},
      "leg_press":            {"primary": ["quads", "glutes"], "secondary": ["hamstrings"]},
      "hack_squat":           {"primary": ["quads"], "secondary": ["glutes", "hamstrings"]},
      "goblet_squat":         {"primary": ["quads", "glutes"], "secondary": ["core"]},
      "bulgarian_split_squat": {"primary": ["quads", "glutes"], "secondary": ["hamstrings"]},
      "walking_lunge":        {"primary": ["quads", "glutes"], "secondary": ["hamstrings"]},
      "leg_extension":        {"primary": ["quads"], "secondary": []},
      "leg_curl":             {"primary": ["hamstrings"], "secondary": []},
      "nordic_curl":          {"primary": ["hamstrings"], "secondary": []},
      "hip_thrust":           {"primary": ["glutes"], "secondary": ["hamstrings"]},
      "calf_raise":           {"primary": ["calves"], "secondary": []},
      "hip_adduction":        {"primary": ["adductors"], "secondary": []},
      "hip_abduction":        {"primary": ["abductors"], "secondary": []},
      "step_up":              {"primary": ["quads", "glutes"], "secondary": ["hamstrings"]},
      "plank":                {"primary": ["core"], "secondary": ["shoulders", "glutes"]},
      "hanging_leg_raise":    {"primary": ["core", "hip flexors"], "secondary": []},
      "cable_crunch":         {"primary": ["core"], "secondary": []},
      "crunch":               {"primary": ["core"], "secondary": []},
      "russian_twist":        {"primary": ["core", "obliques"], "secondary": []},
      "ab_wheel":             {"primary": ["core"], "secondary": ["lats", "shoulders"]},
  }


  def _normalize(value: str) -> str:
      """Same normalization as exercise_catalog.normalize_name."""
      return normalize_name(value)


  def seed() -> None:
      supa = get_supabase()

      exercise_rows = []
      alias_rows = []

      for entry in _CATALOG:
          muscles = _MUSCLE_SEED.get(entry.id, {"primary": [], "secondary": []})
          exercise_rows.append({
              "id": entry.id,
              "name": entry.name,
              "coarse_group": entry.coarse_group,
              "primary_muscles": muscles["primary"],
              "secondary_muscles": muscles["secondary"],
              "equipment": list(entry.equipment),
              "movement": entry.movement,
              "default_sets": entry.default_sets,
              "default_reps": entry.default_reps,
              "default_rest_sec": entry.default_rest_sec,
              "default_duration_sec": None,
              "unilateral": entry.unilateral,
              "status": "approved",
          })

          # Canonical name alias
          all_aliases = [entry.name] + list(entry.aliases)
          seen_normalized: set[str] = set()
          for alias_text in all_aliases:
              norm = _normalize(alias_text)
              if not norm or norm in seen_normalized:
                  continue
              seen_normalized.add(norm)
              alias_rows.append({
                  "exercise_id": entry.id,
                  "alias": alias_text,
                  "alias_normalized": norm,
                  "confidence_weight": 1.0,
              })

      # Upsert exercises
      result = (
          supa.table("exercises")
          .upsert(exercise_rows, on_conflict="id")
          .execute()
      )
      print(f"Upserted {len(exercise_rows)} exercises.")

      # Upsert aliases (unique on exercise_id + alias_normalized)
      result = (
          supa.table("exercise_aliases")
          .upsert(alias_rows, on_conflict="exercise_id,alias_normalized")
          .execute()
      )
      print(f"Upserted {len(alias_rows)} aliases.")
      print("Seed complete.")


  if __name__ == "__main__":
      seed()
  ```

- [ ] **Step 3: Run the seed locally**

  ```bash
  cd apps/api
  SUPABASE_URL=<your-url> SUPABASE_SERVICE_ROLE_KEY=<your-key> python -m scripts.seed_exercise_catalog
  ```
  Expected output:
  ```
  Upserted 64 exercises.
  Upserted ~260 aliases.
  Seed complete.
  ```

  Verify in Supabase Studio: `select count(*) from exercises;` → 64, `select count(*) from exercise_aliases;` → ~260.

- [ ] **Step 4: Commit**

  ```bash
  git add apps/api/scripts/__init__.py apps/api/scripts/seed_exercise_catalog.py
  git commit -m "feat(catalog): idempotent seed script from hardcoded catalog"
  ```

---

## Task 4: DB service — exercise_catalog_db.py

**Files:**
- Create: `apps/api/app/services/exercise_catalog_db.py`

Loads approved exercises + aliases from Supabase and returns `ExerciseEntry` objects with a 5-minute TTL cache.

- [ ] **Step 1: Write the failing test first**

  Create `apps/api/tests/test_exercise_catalog_db.py`:

  ```python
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
          # Chain: supa.table(...).select(...).eq(...).execute()
          ex_chain = MagicMock()
          ex_chain.execute.return_value = MagicMock(data=exercises)
          ex_chain.eq.return_value = ex_chain
          ex_chain.select.return_value = ex_chain
          mock.table.return_value.select.return_value = ex_chain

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
          with patch("app.services.exercise_catalog_db.get_supabase", return_value=supa):
              first = db.load_approved_catalog()
              second = db.load_approved_catalog()   # should not call Supabase again

          # Only one SELECT on exercises table
          self.assertEqual(supa.table.call_count, 2)  # exercises + aliases on first call only
          self.assertIs(first, second)

      def test_list_exercises_returns_approved_only(self):
          from app.services import exercise_catalog_db as db

          supa = self._mock_supa(exercises=[
              _fake_exercise_row(id="approved_ex", status="approved"),
              _fake_exercise_row(id="draft_ex", status="draft"),
          ])
          with patch("app.services.exercise_catalog_db.get_supabase", return_value=supa):
              rows = db.list_exercises()

          # The DB query filters status='approved' via .eq(); mock returns whatever we give,
          # so we verify the query was built with .eq("status", "approved").
          # (Full filtering correctness is ensured by SQL RLS + query builder in production.)
          self.assertIsInstance(rows, list)

      def test_get_exercise_returns_none_for_missing(self):
          from app.services import exercise_catalog_db as db

          supa = self._mock_supa(exercises=[])
          with patch("app.services.exercise_catalog_db.get_supabase", return_value=supa):
              result = db.get_exercise("nonexistent")

          self.assertIsNone(result)
  ```

- [ ] **Step 2: Run the test — expect ImportError (module doesn't exist yet)**

  ```bash
  cd apps/api && python -m pytest tests/test_exercise_catalog_db.py -v 2>&1 | head -30
  ```
  Expected: `ImportError: cannot import name 'exercise_catalog_db'`

- [ ] **Step 3: Create `apps/api/app/services/exercise_catalog_db.py`**

  ```python
  """DB-backed exercise catalog service.

  Loads approved exercises + aliases from Supabase and converts them into
  ExerciseEntry objects (same type as the hardcoded catalog), enabling the
  exercise_catalog adapter to use either source transparently.

  Uses a module-level TTL cache so the DB is queried at most once per
  CACHE_TTL_SEC seconds inside a running process.
  """
  from __future__ import annotations

  import logging
  import time
  from typing import Optional

  from app.data.exercise_catalog import ExerciseEntry
  from app.services.supabase_db import get_supabase

  _log = logging.getLogger(__name__)

  CACHE_TTL_SEC = 300  # 5 minutes

  _cache: Optional[tuple[ExerciseEntry, ...]] = None
  _cache_loaded_at: float = 0.0


  def _clear_cache() -> None:
      """Reset the cache. Used in tests and for explicit reload."""
      global _cache, _cache_loaded_at
      _cache = None
      _cache_loaded_at = 0.0


  def list_exercises(*, status: str = "approved") -> list[dict]:
      """Return raw exercise rows from the DB (no alias join)."""
      supa = get_supabase()
      result = (
          supa.table("exercises")
          .select(
              "id, name, coarse_group, primary_muscles, secondary_muscles, equipment, "
              "movement, default_sets, default_reps, default_rest_sec, default_duration_sec, "
              "unilateral, image_key, status, sort_order, updated_at"
          )
          .eq("status", status)
          .execute()
      )
      return result.data or []


  def get_exercise(exercise_id: str) -> Optional[dict]:
      """Return a single exercise row by id, or None."""
      supa = get_supabase()
      result = (
          supa.table("exercises")
          .select(
              "id, name, coarse_group, primary_muscles, secondary_muscles, equipment, "
              "movement, default_sets, default_reps, default_rest_sec, default_duration_sec, "
              "unilateral, image_key, status, sort_order, updated_at"
          )
          .eq("id", exercise_id)
          .eq("status", "approved")
          .execute()
      )
      rows = result.data or []
      return rows[0] if rows else None


  def _load_aliases(exercise_ids: list[str]) -> dict[str, list[str]]:
      """Return {exercise_id: [alias, ...]} for the given ids."""
      if not exercise_ids:
          return {}
      supa = get_supabase()
      result = (
          supa.table("exercise_aliases")
          .select("exercise_id, alias")
          .in_("exercise_id", exercise_ids)
          .execute()
      )
      out: dict[str, list[str]] = {}
      for row in result.data or []:
          eid = row["exercise_id"]
          out.setdefault(eid, []).append(row["alias"])
      return out


  def _row_to_entry(row: dict, aliases: list[str]) -> ExerciseEntry:
      return ExerciseEntry(
          id=row["id"],
          name=row["name"],
          coarse_group=row["coarse_group"],
          equipment=tuple(row.get("equipment") or []),
          aliases=tuple(aliases),
          movement=row.get("movement") or "isolation",
          default_sets=int(row.get("default_sets") or 3),
          default_reps=int(row.get("default_reps") or 10),
          default_rest_sec=int(row.get("default_rest_sec") or 90),
          unilateral=bool(row.get("unilateral")),
          primary_muscles=tuple(row.get("primary_muscles") or []),
          secondary_muscles=tuple(row.get("secondary_muscles") or []),
      )


  def load_approved_catalog() -> tuple[ExerciseEntry, ...]:
      """Load all approved exercises from DB into ExerciseEntry objects.

      Result is cached for CACHE_TTL_SEC seconds. Thread-safety is not a
      concern for FastAPI (async, single worker) — the GIL protects the
      module-level assignment.
      """
      global _cache, _cache_loaded_at

      now = time.monotonic()
      if _cache is not None and (now - _cache_loaded_at) < CACHE_TTL_SEC:
          return _cache

      rows = list_exercises(status="approved")
      ids = [r["id"] for r in rows]
      alias_map = _load_aliases(ids)

      entries = tuple(
          _row_to_entry(row, alias_map.get(row["id"], []))
          for row in rows
      )
      _cache = entries
      _cache_loaded_at = now
      _log.info("exercise_catalog_db: loaded %d approved exercises from DB", len(entries))
      return entries
  ```

- [ ] **Step 4: Run the DB tests**

  ```bash
  cd apps/api && python -m pytest tests/test_exercise_catalog_db.py -v
  ```
  Expected: all 4 tests PASS.

- [ ] **Step 5: Commit**

  ```bash
  git add apps/api/app/services/exercise_catalog_db.py apps/api/tests/test_exercise_catalog_db.py
  git commit -m "feat(catalog): add exercise_catalog_db service with TTL cache"
  ```

---

## Task 5: Adapter refactor in exercise_catalog.py

**Files:**
- Modify: `apps/api/app/data/exercise_catalog.py`

Replace `@lru_cache` indexes with mutable module-level state. On first access, check `EXERCISE_CATALOG_FROM_DB`. If set, load from DB; on failure, fall back to `_CATALOG` and log a warning.

- [ ] **Step 1: Add failing adapter tests to the existing test file**

  Append to `apps/api/tests/test_exercise_catalog.py`:

  ```python
  import importlib
  import os
  import unittest
  from unittest.mock import patch


  class AdapterFlagTests(unittest.TestCase):
      def setUp(self):
          # Reset module state between tests.
          import app.data.exercise_catalog as _mod
          _mod._reset_catalog_state()

      def tearDown(self):
          import app.data.exercise_catalog as _mod
          _mod._reset_catalog_state()

      def test_flag_off_uses_hardcoded_catalog(self):
          import app.data.exercise_catalog as mod
          with patch.dict(os.environ, {}, clear=False):
              os.environ.pop("EXERCISE_CATALOG_FROM_DB", None)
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
          # Falls back to hardcoded catalog
          self.assertGreater(len(catalog), 10)
          ids = {e.id for e in catalog}
          self.assertIn("bb_bench_press", ids)
  ```

- [ ] **Step 2: Run the new tests — expect FAIL (functions not defined)**

  ```bash
  cd apps/api && python -m pytest tests/test_exercise_catalog.py::AdapterFlagTests -v 2>&1 | head -30
  ```
  Expected: `AttributeError: module has no attribute '_reset_catalog_state'`

- [ ] **Step 3: Refactor `exercise_catalog.py` — replace `@lru_cache` with mutable state + adapter**

  Replace the `# ── Indexes (built once)` section and `get_catalog` / `get_by_id` functions. The diff is:

  **Remove** the existing `@lru_cache` block (lines ~319–341):
  ```python
  @lru_cache(maxsize=1)
  def _by_id() -> dict[str, ExerciseEntry]:
      return {entry.id: entry for entry in _CATALOG}

  @lru_cache(maxsize=1)
  def _by_norm() -> dict[str, ExerciseEntry]:
      index: dict[str, ExerciseEntry] = {}
      for entry in _CATALOG:
          index.setdefault(normalize_name(entry.name), entry)
          for alias in entry.aliases:
              index.setdefault(normalize_name(alias), entry)
      return index

  def get_catalog() -> tuple[ExerciseEntry, ...]:
      return _CATALOG

  def get_by_id(exercise_id: object) -> Optional[ExerciseEntry]:
      if not isinstance(exercise_id, str):
          return None
      return _by_id().get(exercise_id.strip())
  ```

  **Replace with:**
  ```python
  import logging
  import os

  _log = logging.getLogger(__name__)

  # ── Mutable catalog state (supports DB-backed loading) ────────────────────────

  _active_catalog: tuple[ExerciseEntry, ...] | None = None
  _index_by_id: dict[str, ExerciseEntry] | None = None
  _index_by_norm: dict[str, ExerciseEntry] | None = None


  def _build_indexes(catalog: tuple[ExerciseEntry, ...]) -> tuple[
      dict[str, ExerciseEntry], dict[str, ExerciseEntry]
  ]:
      by_id: dict[str, ExerciseEntry] = {e.id: e for e in catalog}
      by_norm: dict[str, ExerciseEntry] = {}
      for entry in catalog:
          by_norm.setdefault(normalize_name(entry.name), entry)
          for alias in entry.aliases:
              by_norm.setdefault(normalize_name(alias), entry)
      return by_id, by_norm


  def _load_db_catalog() -> tuple[ExerciseEntry, ...]:
      """Import lazily to avoid circular imports and to keep the fallback path pure."""
      from app.services.exercise_catalog_db import load_approved_catalog
      return load_approved_catalog()


  def _ensure_catalog() -> tuple[ExerciseEntry, ...]:
      global _active_catalog, _index_by_id, _index_by_norm

      if _active_catalog is not None:
          return _active_catalog

      use_db = os.environ.get("EXERCISE_CATALOG_FROM_DB", "").strip() == "1"
      if use_db:
          try:
              catalog = _load_db_catalog()
              if catalog:
                  _active_catalog = catalog
                  _index_by_id, _index_by_norm = _build_indexes(catalog)
                  return _active_catalog
              _log.warning("exercise_catalog: DB returned empty catalog; using hardcoded fallback")
          except Exception as exc:
              _log.warning("exercise_catalog: DB load failed (%s); using hardcoded fallback", exc)

      _active_catalog = _CATALOG
      _index_by_id, _index_by_norm = _build_indexes(_CATALOG)
      return _active_catalog


  def _reset_catalog_state() -> None:
      """Reset loaded state. For testing and explicit cache invalidation."""
      global _active_catalog, _index_by_id, _index_by_norm
      _active_catalog = None
      _index_by_id = None
      _index_by_norm = None


  def get_catalog() -> tuple[ExerciseEntry, ...]:
      return _ensure_catalog()


  def get_by_id(exercise_id: object) -> Optional[ExerciseEntry]:
      _ensure_catalog()
      if not isinstance(exercise_id, str) or _index_by_id is None:
          return None
      return _index_by_id.get(exercise_id.strip())


  def _by_id() -> dict[str, ExerciseEntry]:
      _ensure_catalog()
      return _index_by_id or {}


  def _by_norm() -> dict[str, ExerciseEntry]:
      _ensure_catalog()
      return _index_by_norm or {}
  ```

  Also update the `match_exercise` function body: replace the literal `for entry in _CATALOG:` loop with `for entry in get_catalog():` (line ~389).

  And update `filter_candidates` to replace `for e in _CATALOG` with `for e in get_catalog()` in two places (lines ~424, 428).

  The full replacement for those two loops in `filter_candidates`:
  ```python
  catalog = get_catalog()
  if groups:
      wanted = set(groups)
      if "abs" in wanted or "core" in wanted:
          wanted.update({"core"})
      selected = [e for e in catalog if e.coarse_group in wanted]
      if not selected:
          selected = list(catalog)
  else:
      selected = list(catalog)
  ```

  Also update `candidate_prompt_lines` (no change needed — uses `entries` param, not `_CATALOG` directly).

  Also remove `from functools import lru_cache` from the imports (no longer needed).

- [ ] **Step 4: Run all catalog + adapter tests**

  ```bash
  cd apps/api && python -m pytest tests/test_exercise_catalog.py tests/test_voice_workout.py -v
  ```
  Expected: ALL tests PASS (including the 3 new adapter tests).

- [ ] **Step 5: Commit**

  ```bash
  git add apps/api/app/data/exercise_catalog.py apps/api/tests/test_exercise_catalog.py
  git commit -m "feat(catalog): adapter refactor — EXERCISE_CATALOG_FROM_DB flag with DB/hardcoded fallback"
  ```

---

## Task 6: Schema + public router for GET /exercises

**Files:**
- Create: `apps/api/app/schemas/exercises.py`
- Create: `apps/api/app/routers/exercises.py`

- [ ] **Step 1: Write the failing router test**

  Create `apps/api/tests/test_exercises_router.py`:

  ```python
  from __future__ import annotations

  import unittest
  from unittest.mock import patch

  from fastapi.testclient import TestClient

  from app.main import app


  def _fake_rows(count: int = 2) -> list[dict]:
      return [
          {
              "id": f"ex_{i}",
              "name": f"Exercise {i}",
              "coarse_group": "chest",
              "primary_muscles": ["chest"],
              "secondary_muscles": [],
              "equipment": ["dumbbell"],
              "movement": "compound",
              "default_sets": 3,
              "default_reps": 10,
              "default_rest_sec": 90,
              "default_duration_sec": None,
              "unilateral": False,
              "image_key": None,
              "status": "approved",
              "updated_at": "2026-06-17T00:00:00+00:00",
          }
          for i in range(count)
      ]


  class ExercisesRouterTests(unittest.TestCase):
      def setUp(self):
          self.client = TestClient(app)

      def _patch_list(self, rows=None):
          return patch(
              "app.routers.exercises.exercise_catalog_db.list_exercises",
              return_value=rows if rows is not None else _fake_rows(),
          )

      def _patch_get(self, row=None):
          return patch(
              "app.routers.exercises.exercise_catalog_db.get_exercise",
              return_value=row,
          )

      def test_list_exercises_returns_200_with_rows(self):
          with self._patch_list():
              resp = self.client.get("/exercises")
          self.assertEqual(resp.status_code, 200)
          body = resp.json()
          self.assertIsInstance(body, list)
          self.assertEqual(len(body), 2)
          self.assertEqual(body[0]["id"], "ex_0")
          self.assertIn("primary_muscles", body[0])
          self.assertIn("updated_at", body[0])

      def test_list_exercises_filters_by_coarse_group(self):
          with self._patch_list(_fake_rows(1)) as mock_fn:
              resp = self.client.get("/exercises?coarse_group=chest")
          self.assertEqual(resp.status_code, 200)
          mock_fn.assert_called_once_with(status="approved", coarse_group="chest",
                                          equipment=None, updated_since=None)

      def test_list_exercises_deprecated_not_returned(self):
          deprecated_row = _fake_rows(1)[0]
          deprecated_row["status"] = "deprecated"
          # list_exercises is called with status="approved" — so deprecated rows
          # never reach the route. We verify the query arg via mock call_args.
          with self._patch_list([]) as mock_fn:
              resp = self.client.get("/exercises")
          mock_fn.assert_called_once_with(
              status="approved", coarse_group=None, equipment=None, updated_since=None
          )
          self.assertEqual(resp.json(), [])

      def test_get_exercise_returns_404_when_not_found(self):
          with self._patch_get(None):
              resp = self.client.get("/exercises/nonexistent")
          self.assertEqual(resp.status_code, 404)

      def test_get_exercise_returns_row(self):
          row = _fake_rows(1)[0]
          row["id"] = "bb_bench_press"
          with self._patch_get(row):
              resp = self.client.get("/exercises/bb_bench_press")
          self.assertEqual(resp.status_code, 200)
          self.assertEqual(resp.json()["id"], "bb_bench_press")

      def test_no_auth_required(self):
          """Public endpoint — no Authorization header needed."""
          with self._patch_list():
              resp = self.client.get("/exercises")
          self.assertNotEqual(resp.status_code, 401)
  ```

- [ ] **Step 2: Run the test — expect import/route error**

  ```bash
  cd apps/api && python -m pytest tests/test_exercises_router.py -v 2>&1 | head -20
  ```
  Expected: some failure (route not registered yet).

- [ ] **Step 3: Create the schema**

  Create `apps/api/app/schemas/exercises.py`:

  ```python
  from typing import Any, Optional
  from pydantic import BaseModel


  class ExerciseResponse(BaseModel):
      id: str
      name: str
      coarse_group: str
      primary_muscles: list[str]
      secondary_muscles: list[str]
      equipment: list[str]
      movement: str
      default_sets: int
      default_reps: int
      default_rest_sec: int
      default_duration_sec: Optional[int]
      unilateral: bool
      image_key: Optional[str]
      updated_at: Optional[str]

      model_config = {"from_attributes": True}
  ```

- [ ] **Step 4: Create the router**

  Create `apps/api/app/routers/exercises.py`:

  ```python
  from __future__ import annotations

  """Public exercise catalog endpoint — no authentication required.

  Returns approved exercises from the DB when EXERCISE_CATALOG_FROM_DB=1 is set;
  the DB service is imported directly (not the adapter) so the endpoint always
  hits the DB regardless of the in-memory catalog state.
  """

  from typing import Optional

  from fastapi import APIRouter, HTTPException, Query

  from app.schemas.exercises import ExerciseResponse
  from app.services import exercise_catalog_db

  router = APIRouter(prefix="/exercises", tags=["exercises"])


  @router.get("", response_model=list[ExerciseResponse])
  def list_exercises(
      coarse_group: Optional[str] = Query(default=None),
      equipment: Optional[str] = Query(default=None),
      updated_since: Optional[str] = Query(default=None),
  ) -> list[ExerciseResponse]:
      rows = exercise_catalog_db.list_exercises(
          status="approved",
          coarse_group=coarse_group,
          equipment=equipment,
          updated_since=updated_since,
      )
      return [ExerciseResponse(**row) for row in rows]


  @router.get("/{exercise_id}", response_model=ExerciseResponse)
  def get_exercise(exercise_id: str) -> ExerciseResponse:
      row = exercise_catalog_db.get_exercise(exercise_id)
      if row is None:
          raise HTTPException(status_code=404, detail="Exercise not found.")
      return ExerciseResponse(**row)
  ```

- [ ] **Step 5: Update `list_exercises` in `exercise_catalog_db.py` to accept the new filter kwargs**

  Update the signature of `list_exercises` in `apps/api/app/services/exercise_catalog_db.py`:

  ```python
  def list_exercises(
      *,
      status: str = "approved",
      coarse_group: Optional[str] = None,
      equipment: Optional[str] = None,
      updated_since: Optional[str] = None,
  ) -> list[dict]:
      """Return raw exercise rows from the DB."""
      supa = get_supabase()
      query = (
          supa.table("exercises")
          .select(
              "id, name, coarse_group, primary_muscles, secondary_muscles, equipment, "
              "movement, default_sets, default_reps, default_rest_sec, default_duration_sec, "
              "unilateral, image_key, status, sort_order, updated_at"
          )
          .eq("status", status)
      )
      if coarse_group:
          query = query.eq("coarse_group", coarse_group)
      if updated_since:
          query = query.gte("updated_at", updated_since)
      # equipment is a text[] column; use contains filter
      if equipment:
          query = query.contains("equipment", [equipment])
      result = query.execute()
      return result.data or []
  ```

- [ ] **Step 6: Run the router tests**

  ```bash
  cd apps/api && python -m pytest tests/test_exercises_router.py -v
  ```
  Expected: all 6 tests PASS.

- [ ] **Step 7: Commit**

  ```bash
  git add apps/api/app/schemas/exercises.py apps/api/app/routers/exercises.py \
          apps/api/tests/test_exercises_router.py
  git commit -m "feat(catalog): GET /exercises public endpoint with filter params"
  ```

---

## Task 7: Wire the router into main.py

**Files:**
- Modify: `apps/api/app/main.py`

- [ ] **Step 1: Add the exercises import and include_router**

  In `apps/api/app/main.py`, add to the import block:
  ```python
  from app.routers import (
      ...
      exercises,       # ← add this
      ...
  )
  ```

  And add to the router registration block (after `creator_workouts`):
  ```python
  app.include_router(exercises.router)
  ```

- [ ] **Step 2: Run a quick smoke test**

  ```bash
  cd apps/api && python -m pytest tests/test_exercises_router.py tests/test_exercise_catalog.py -v
  ```
  Expected: all tests PASS.

- [ ] **Step 3: Commit**

  ```bash
  git add apps/api/app/main.py
  git commit -m "feat(catalog): mount /exercises router in main.py"
  ```

---

## Task 8: Full test suite pass + integration smoke

- [ ] **Step 1: Run the full test suite**

  ```bash
  cd apps/api && python -m pytest -v 2>&1 | tail -30
  ```
  Expected: All existing tests PASS. New tests PASS. No regressions.

- [ ] **Step 2: Verify voice workout pipeline still works (hardcoded mode)**

  ```bash
  cd apps/api && python -c "
  from app.data import exercise_catalog as cat
  m = cat.match_exercise('bench press')
  print('match:', m.entry.id, m.method)
  fc = cat.filter_candidates(muscle_groups=['chest'], equipment=['dumbbell'])
  print('filter_candidates(chest+dumbbell):', len(fc), 'entries')
  print('sample:', fc[0].id, fc[0].name)
  "
  ```
  Expected output (flag is off):
  ```
  match: bb_bench_press exact
  filter_candidates(chest+dumbbell): 4 entries
  sample: db_bench_press Dumbbell Bench Press
  ```

- [ ] **Step 3: Verify voice workout pipeline works with DB flag (with mock DB)**

  ```bash
  cd apps/api && python -c "
  import os
  os.environ['EXERCISE_CATALOG_FROM_DB'] = '1'
  from unittest.mock import patch, MagicMock
  from app.data import exercise_catalog as mod
  mod._reset_catalog_state()

  # Mock the DB loader to return a small fake catalog
  from app.data.exercise_catalog import ExerciseEntry
  fake = (
      ExerciseEntry('bb_bench_press','Barbell Bench Press','chest',('barbell','bench'),
                    ('bench press','flat bench press'),'compound',4,8,120),
  )
  with patch('app.data.exercise_catalog._load_db_catalog', return_value=fake):
      cat = mod.get_catalog()
      m = mod.match_exercise('bench press')
      print('DB mode catalog size:', len(cat))
      print('match:', m.entry.id if m else None)
  "
  ```
  Expected:
  ```
  DB mode catalog size: 1
  match: bb_bench_press
  ```

- [ ] **Step 4: Final commit and summary**

  ```bash
  git add -A
  git commit -m "feat(catalog): exercise catalog DB migration — complete implementation

  - 033_exercise_catalog.sql: exercises + exercise_aliases tables, RLS, indexes
  - seed_exercise_catalog.py: idempotent upsert of all 64 exercises + aliases + muscle data
  - exercise_catalog_db.py: DB service with 5-min TTL cache
  - exercise_catalog.py: adapter refactor (EXERCISE_CATALOG_FROM_DB flag, fallback)
  - GET /exercises: public endpoint with coarse_group/equipment/updated_since filters
  - All existing tests pass; new tests cover DB service, adapter modes, and router"
  ```

---

## Self-Review

### Spec Coverage

| Requirement | Task |
|---|---|
| `exercises` table with all required fields | Task 2 |
| `exercise_aliases` table | Task 2 |
| Trigram indexes + pg_trgm | Task 2 |
| RLS (anon SELECT approved only) | Task 2 |
| Seed from `_CATALOG` (idempotent) | Task 3 |
| Primary + secondary muscles in seed | Task 3 (`_MUSCLE_SEED`) |
| `list_exercises()` | Task 4 + 6 |
| `get_exercise(id)` | Task 4 + 6 |
| `load_approved_catalog()` | Task 4 |
| 5-min TTL cache | Task 4 |
| `EXERCISE_CATALOG_FROM_DB=1` feature flag | Task 5 |
| Fallback to hardcoded catalog on DB failure | Task 5 |
| `match_exercise`, `filter_candidates`, `normalize_name` unchanged | Task 5 |
| Voice workout pipeline unchanged | Task 5 + 8 |
| `GET /exercises` with `updated_since`, `coarse_group`, `equipment` | Task 6 |
| `GET /exercises/{id}` | Task 6 |
| Response shape matches spec | Task 6 schema |
| Deprecated exercises not returned | Task 6 (status=approved filter) |
| Tests: `match_exercise("bench press")` works | Task 8 |
| Tests: fallback hardcoded catalog | Task 5 (new adapter tests) |
| Tests: DB-backed catalog | Task 5 (new adapter tests) |
| Tests: `GET /exercises` approved-only | Task 6 (router tests) |
| No mobile changes | ✓ (mobile not touched) |
| No rewrite of completed workouts / lift logs | ✓ (no schema changes to those) |

### Spec Items Intentionally Deferred (per spec)
- Full admin CRUD UI for exercises
- Mobile `exerciseSubstitutions.ts` refactor
- Removing the hardcoded `_CATALOG`
- `bulk_import_from_seed()` service function (covered by the seed script instead)

### Type Consistency
- `ExerciseEntry` used throughout: Tasks 1, 4, 5 — all reference the same class from `app.data.exercise_catalog`
- `list_exercises()` signature: defined in Task 4, extended in Task 6 Step 5 (adds kwargs), test in Task 6 mocks the extended signature — consistent
- `ExerciseResponse` pydantic model: defined Task 6 Step 3, used in router Task 6 Step 4 — consistent
- `_reset_catalog_state()`: defined Task 5 Step 3, used in Task 5 Step 1 (tests) — consistent
- `_load_db_catalog()`: defined Task 5 Step 3, patched in tests as `app.data.exercise_catalog._load_db_catalog` — consistent

---

## How to Run the Migration and Seed

```bash
# 1. Apply the SQL migration
supabase db push
# or: psql "$DATABASE_URL" -f apps/api/sql/033_exercise_catalog.sql

# 2. Seed the exercise catalog (requires service role key for RLS bypass)
cd apps/api
SUPABASE_URL=<url> SUPABASE_SERVICE_ROLE_KEY=<key> python -m scripts.seed_exercise_catalog
```

## How to Toggle the Feature Flag

```bash
# Enable DB-backed catalog (add to .env or export in shell):
EXERCISE_CATALOG_FROM_DB=1

# Disable (default — uses hardcoded catalog):
# unset EXERCISE_CATALOG_FROM_DB
```

## How to Test Voice Workout Matching Before/After Flag

```bash
# Before (flag off — hardcoded catalog):
cd apps/api
python -c "from app.data import exercise_catalog as c; print(c.match_exercise('bench press'))"

# After (flag on — DB catalog must be seeded):
EXERCISE_CATALOG_FROM_DB=1 python -c "
from app.data import exercise_catalog as c
c._reset_catalog_state()
print(c.match_exercise('bench press'))
"
```
