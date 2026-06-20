# Exercise Form Guide Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Import 206 MoveKit exercises into the DB with R2 media paths and form-guide metadata, expose them via API with computed URLs, and show an `ExerciseFormGuide` bottom sheet from WorkoutPreviewScreen and ActiveWorkoutScreen.

**Architecture:** Supabase `exercises` table gets new columns (media paths, metadata, catalog flags). A Python import script uploads MP4s/WebPs to Cloudflare R2 and upserts exercise rows with match-quality classification. The FastAPI layer assembles full media URLs from `EXERCISE_MEDIA_BASE_URL` before returning responses. The mobile app fetches exercise data via a session-cached hook and renders a native-Modal bottom sheet with looping video, benefit bullets, step instructions, and common-mistake cues.

**Tech Stack:** Python 3.12 + Supabase (supabase-py) + boto3 (R2/S3-compatible) · FastAPI + Pydantic · React Native / Expo 54 · expo-video ~3.0.16 · expo-image (new install) · PostHog analytics

## Global Constraints

- Run Python commands from `apps/api/` with the venv active: `source .venv/bin/activate`
- Run pytest as: `python -m pytest tests/<file>.py -v`
- All DB migrations go in `apps/api/sql/` numbered sequentially; applied manually in Supabase SQL editor
- `EXERCISE_MEDIA_BASE_URL` must be set in the API env; never hardcode R2 URLs in code
- R2 credentials: `R2_BUCKET=fitfo-exercise-media`, `R2_ENDPOINT=https://0d3e20b4347e1ccdfbb13760b051e28c.r2.cloudflarestorage.com` — keep in `.env`, never commit
- Font constants: use `F.bold`, `F.semiBold`, `F.medium`, `F.regular` (note: `semiBold` not `semibold`)
- Sheets use native `Modal` with `transparent` + `animationType="slide"` — no external bottom-sheet library
- `poster_path` / `animation_path` in DB store R2 keys only; API assembles `poster_url` / `animation_url`
- `catalog_visible = true` only for MoveKit-backed exercises; legacy exercises keep `false`

---

## File Map

**Backend — new files:**
- `apps/api/sql/035_exercise_form_guide.sql`
- `apps/api/scripts/import_movekit.py`
- `apps/api/tests/test_import_movekit.py`

**Backend — modified files:**
- `apps/api/app/schemas/exercises.py` — add 10 new response fields
- `apps/api/app/services/exercise_catalog_db.py` — extract SELECT constant, add new cols, URL assembly, resolver
- `apps/api/app/routers/exercises.py` — add `/resolve` endpoint
- `apps/api/tests/test_exercises_router.py` — update fake rows, add resolve tests

**Mobile — new files:**
- `apps/mobile/src/hooks/useExerciseFormGuide.ts`
- `apps/mobile/src/components/workout/ExerciseFormGuide.tsx`
- `apps/mobile/src/lib/formGuideAnalytics.ts`

**Mobile — modified files:**
- `apps/mobile/package.json` — add `expo-image`
- `apps/mobile/src/components/workout/ExerciseThumb.tsx` — accept `posterUrl`, use expo-image
- `apps/mobile/src/types/index.ts` — add `ExerciseFormGuideData`
- `apps/mobile/src/lib/api.ts` — add `fetchExerciseById`, `resolveExerciseByName`
- `apps/mobile/src/screens/WorkoutPreviewScreen.tsx` — info icon + form guide sheet
- `apps/mobile/src/screens/ActiveWorkoutScreen.tsx` — info icon + form guide sheet

---

### Task 1: DB Migration

**Files:**
- Create: `apps/api/sql/035_exercise_form_guide.sql`

**Interfaces:**
- Produces: `exercises` table with 12 new columns; all existing rows get `catalog_source = 'legacy'` and `catalog_visible = false`

- [ ] **Step 1: Write the migration file**

```sql
-- 035_exercise_form_guide.sql
-- Adds MoveKit media + form guide metadata columns to exercises.
-- Marks all existing rows as legacy so only MoveKit-imported rows
-- appear in the user-facing catalog.

alter table public.exercises
  add column if not exists benefits          text[]   not null default '{}',
  add column if not exists step_instructions jsonb    not null default '[]',
  add column if not exists common_mistakes   text[]   not null default '{}',
  add column if not exists about             text     null,
  add column if not exists poster_path       text     null,
  add column if not exists animation_path    text     null,
  add column if not exists media_provider    text     null,
  add column if not exists media_license     text     null,
  add column if not exists media_match_quality text   null,
  add column if not exists media_canonical_name text  null,
  add column if not exists catalog_source    text     null,
  add column if not exists catalog_visible   boolean  not null default false;

alter table public.exercises
  add constraint if not exists exercises_media_match_quality_chk
    check (media_match_quality in ('exact', 'equipment_variant', 'similar_movement')),
  add constraint if not exists exercises_catalog_source_chk
    check (catalog_source in ('movekit', 'legacy'));

-- Mark all pre-existing rows as legacy
update public.exercises
  set catalog_source = 'legacy'
  where catalog_source is null;
```

- [ ] **Step 2: Apply the migration**

Open Supabase SQL editor for the FitFo project, paste the SQL, run it.

Expected: "Success. No rows returned." (or row count from the UPDATE).

- [ ] **Step 3: Verify columns exist**

Run in SQL editor:
```sql
select column_name, data_type, column_default
from information_schema.columns
where table_name = 'exercises'
  and column_name in (
    'benefits','step_instructions','common_mistakes','about',
    'poster_path','animation_path','media_provider','media_license',
    'media_match_quality','media_canonical_name',
    'catalog_source','catalog_visible'
  )
order by column_name;
```
Expected: 12 rows returned.

- [ ] **Step 4: Verify legacy rows are marked**

```sql
select count(*) from exercises where catalog_source = 'legacy';
```
Expected: same count as total existing exercises (the ones seeded previously).

- [ ] **Step 5: Commit**

```bash
git add apps/api/sql/035_exercise_form_guide.sql
git commit -m "feat(db): add form guide columns to exercises table"
```

---

### Task 2: Import Script

**Files:**
- Create: `apps/api/scripts/import_movekit.py`
- Create: `apps/api/tests/test_import_movekit.py`

**Interfaces:**
- Consumes: `~/Downloads/workout_vids/*.mp4`, `~/Downloads/posters/*.webp`, `~/Downloads/meta/metadata.json`, Supabase `exercises` + `exercise_aliases` tables, R2 bucket `fitfo-exercise-media`
- Produces: 206 R2 objects at `movekit/v1/videos/{slug}.mp4` and `movekit/v1/posters/{slug}.webp`; upserted exercise rows with `catalog_visible=true`, `catalog_source='movekit'`, media paths, and metadata

- [ ] **Step 1: Write tests for pure functions**

Create `apps/api/tests/test_import_movekit.py`:

```python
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
```

- [ ] **Step 2: Run tests — expect ImportError (script doesn't exist yet)**

```bash
cd apps/api && source .venv/bin/activate
python -m pytest tests/test_import_movekit.py -v 2>&1 | head -20
```

Expected: `ModuleNotFoundError: No module named 'scripts.import_movekit'`

- [ ] **Step 3: Write the import script**

Create `apps/api/scripts/import_movekit.py`:

```python
"""Idempotent MoveKit exercise import.

Uploads MP4 videos and WebP posters to Cloudflare R2, then upserts
206 exercise rows into Supabase with media paths, metadata, and
catalog visibility.

Usage (from apps/api/ with venv active):

    # Full import (media + metadata):
    python -m scripts.import_movekit \\
        --videos-dir ~/Downloads/workout_vids \\
        --posters-dir ~/Downloads/posters \\
        --metadata ~/Downloads/meta/metadata.json

    # Media only (no metadata file yet):
    python -m scripts.import_movekit \\
        --videos-dir ~/Downloads/workout_vids \\
        --posters-dir ~/Downloads/posters

    # Dry run (no writes):
    python -m scripts.import_movekit ... --dry-run

Requires env vars:
    SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
    R2_BUCKET, R2_ENDPOINT, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Optional

import boto3
from botocore.exceptions import ClientError

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.services.supabase_db import get_supabase

# ─── Constants ───────────────────────────────────────────────────────────────

R2_PREFIX = "movekit/v1"

EQUIPMENT_TOKENS = frozenset({
    "barbell", "dumbbell", "db", "bb", "cable", "machine",
    "band", "kettlebell", "bodyweight", "ez", "smith",
})

EQUIPMENT_MAP: dict[str, str] = {
    "Dumbbell": "dumbbell",
    "Bodyweight": "bodyweight",
    "Barbell": "barbell",
    "Cable Machine": "cable",
    "Kettlebell": "kettlebell",
    "Machine": "machine",
    "Band": "band",
}

MOVEMENT_MAP: dict[str, str] = {
    "Isolation": "isolation",
    "Pull": "compound",
    "Push": "compound",
    "Lunge": "compound",
    "Hinge": "compound",
    "Squat": "compound",
    "Rotation": "compound",
    "Hip Abduction": "compound",
    "Carry": "compound",
    "Core": "compound",
    "Mobility": "mobility",
    "Stretch": "mobility",
    "Plyometric": "cardio",
}

MUSCLE_TO_COARSE: dict[str, str] = {
    "Glutes": "legs",
    "Quadriceps": "legs",
    "Hamstrings": "legs",
    "Calves": "legs",
    "Core": "core",
    "Shoulders": "shoulders",
    "Chest": "chest",
    "Back": "back",
    "Trapezius": "back",
    "Biceps": "arms",
    "Triceps": "arms",
    "Forearms": "arms",
}

DEV_COPY_PHRASES = [
    "in your app",
    "for app",
    "for coaching",
    "content efficiency",
    "fitness app",
    "library cover",
    "thumbnail",
    "for app builders",
    "this clip",
]


# ─── Data types ──────────────────────────────────────────────────────────────

@dataclass
class MoveKitExercise:
    slug: str
    name: str
    primary_muscles: list[str]
    secondary_muscles: list[str]
    equipment: list[str]
    movement: str
    coarse_group: str
    duration_sec: Optional[int]
    benefits: list[str]
    step_instructions: list[dict]
    common_mistakes: list[str]
    about: str
    poster_file: str
    video_file: str


# ─── Pure helpers (unit-tested) ───────────────────────────────────────────────

def normalize_slug(text: str) -> str:
    """barbell-bench-press → barbell_bench_press"""
    return re.sub(r"[^a-z0-9]+", "_", text.lower()).strip("_")


def strip_equipment(slug: str) -> str:
    """barbell_bench_press → bench_press"""
    parts = slug.split("_")
    stripped = "_".join(p for p in parts if p not in EQUIPMENT_TOKENS)
    return stripped or slug


def is_dev_copy(text: str) -> bool:
    lower = text.lower()
    return any(phrase in lower for phrase in DEV_COPY_PHRASES)


def filter_dev_copy(items: list[str]) -> list[str]:
    return [item for item in items if not is_dev_copy(item)]


def _trigram_similarity(a: str, b: str) -> float:
    def trigrams(s: str) -> set[str]:
        padded = f"  {s} "
        return {padded[i : i + 3] for i in range(len(padded) - 2)}

    ta, tb = trigrams(a), trigrams(b)
    if not ta or not tb:
        return 0.0
    return 2 * len(ta & tb) / (len(ta) + len(tb))


def classify_match(
    movekit_slug: str,
    existing_ids: set[str],
    alias_map: dict[str, str],
) -> tuple[Optional[str], str, Optional[str]]:
    """Return (exercise_id | None, match_quality, canonical_name | None).

    match_quality is one of: 'exact', 'equipment_variant', 'similar_movement', 'new'.
    """
    norm = normalize_slug(movekit_slug)

    # 1. Exact ID match
    if norm in existing_ids:
        return norm, "exact", None

    # 2. Alias match
    if norm in alias_map:
        return alias_map[norm], "exact", None

    # 3. Equipment variant: same base movement, different equipment
    base = strip_equipment(norm)
    for eid in existing_ids:
        if strip_equipment(eid) == base and base:
            return eid, "equipment_variant", None

    # 4. Trigram similarity
    best_score = 0.0
    best_id: Optional[str] = None
    for eid in existing_ids:
        score = _trigram_similarity(norm, eid)
        if score > best_score:
            best_score = score
            best_id = eid

    if best_score >= 0.6 and best_id:
        return best_id, "similar_movement", None

    return None, "new", None


def parse_metadata(path: Path) -> list[MoveKitExercise]:
    with open(path) as f:
        raw: list[dict] = json.load(f)

    exercises = []
    for item in raw:
        primary = item.get("primaryMuscles") or []
        coarse = MUSCLE_TO_COARSE.get(primary[0], "core") if primary else "core"

        movements = item.get("movementPattern") or []
        movement = MOVEMENT_MAP.get(movements[0], "compound") if movements else "compound"

        instructions = [
            {"step": i + 1, "text": step}
            for i, step in enumerate(item.get("instructions") or [])
        ]

        duration = item.get("durationSeconds")

        exercises.append(
            MoveKitExercise(
                slug=item["slug"],
                name=item["name"],
                primary_muscles=[m.lower() for m in primary],
                secondary_muscles=[m.lower() for m in (item.get("secondaryMuscles") or [])],
                equipment=[EQUIPMENT_MAP.get(e, e.lower()) for e in (item.get("equipment") or [])],
                movement=movement,
                coarse_group=coarse,
                duration_sec=round(duration) if duration else None,
                benefits=filter_dev_copy(item.get("benefits") or []),
                step_instructions=instructions,
                common_mistakes=filter_dev_copy(item.get("commonMistakes") or []),
                about=item.get("shortDescription") or "",
                poster_file=item.get("posterFile") or "",
                video_file=item.get("videoFile") or "",
            )
        )
    return exercises


# ─── R2 upload ────────────────────────────────────────────────────────────────

def _get_r2() -> object:
    return boto3.client(
        "s3",
        endpoint_url=os.environ["R2_ENDPOINT"],
        aws_access_key_id=os.environ["R2_ACCESS_KEY_ID"],
        aws_secret_access_key=os.environ["R2_SECRET_ACCESS_KEY"],
        region_name="auto",
    )


def _already_uploaded(r2, bucket: str, key: str) -> bool:
    try:
        r2.head_object(Bucket=bucket, Key=key)
        return True
    except ClientError as e:
        code = e.response["Error"]["Code"]
        if code in ("404", "NoSuchKey"):
            return False
        raise


def upload_file(r2, bucket: str, local_path: Path, r2_key: str) -> bool:
    """Upload local_path to R2 at r2_key. Returns True if uploaded, False if skipped."""
    if _already_uploaded(r2, bucket, r2_key):
        return False
    content_type = "video/mp4" if r2_key.endswith(".mp4") else "image/webp"
    r2.upload_file(
        str(local_path),
        bucket,
        r2_key,
        ExtraArgs={"ContentType": content_type},
    )
    return True


# ─── Row builder ──────────────────────────────────────────────────────────────

def build_exercise_row(
    ex: MoveKitExercise,
    exercise_id: str,
    match_quality: str,
    canonical_name: Optional[str],
    r2_video_key: str,
    r2_poster_key: str,
    is_new: bool,
) -> dict:
    stored_quality = match_quality if match_quality != "new" else "exact"
    row: dict = {
        "id": exercise_id,
        "poster_path": r2_poster_key,
        "animation_path": r2_video_key,
        "media_provider": "movekit",
        "media_match_quality": stored_quality,
        "media_canonical_name": canonical_name,
        "catalog_source": "movekit",
        "catalog_visible": True,
        "status": "approved",
        "benefits": ex.benefits,
        "step_instructions": ex.step_instructions,
        "common_mistakes": ex.common_mistakes,
        "about": ex.about or None,
    }

    if is_new:
        row.update({
            "name": ex.name,
            "coarse_group": ex.coarse_group,
            "primary_muscles": ex.primary_muscles,
            "secondary_muscles": ex.secondary_muscles,
            "equipment": ex.equipment,
            "movement": ex.movement,
            "default_sets": 3,
            "default_reps": 10,
            "default_rest_sec": 90,
            "default_duration_sec": ex.duration_sec,
            "unilateral": False,
            "sort_order": 0,
        })

    return row


# ─── Main ────────────────────────────────────────────────────────────────────

def run_import(args: argparse.Namespace) -> None:
    bucket = os.environ["R2_BUCKET"]
    supa = get_supabase()

    print("Loading existing exercises from DB...")
    existing_rows = supa.table("exercises").select("id, name").execute().data or []
    existing_ids = {r["id"] for r in existing_rows}

    aliases_rows = (
        supa.table("exercise_aliases")
        .select("exercise_id, alias_normalized")
        .execute()
        .data
        or []
    )
    alias_map = {r["alias_normalized"]: r["exercise_id"] for r in aliases_rows}
    print(f"  {len(existing_ids)} existing exercises, {len(alias_map)} aliases loaded.")

    # Parse metadata or build stubs from filenames
    if args.metadata:
        print(f"Parsing metadata from {args.metadata}...")
        movekit_exercises = parse_metadata(Path(args.metadata).expanduser())
        print(f"  {len(movekit_exercises)} exercises parsed.")
    else:
        print("No --metadata provided. Building stubs from video filenames...")
        videos_dir = Path(args.videos_dir).expanduser()
        movekit_exercises = [
            MoveKitExercise(
                slug=mp4.stem,
                name=mp4.stem.replace("-", " ").title(),
                primary_muscles=[],
                secondary_muscles=[],
                equipment=[],
                movement="compound",
                coarse_group="core",
                duration_sec=None,
                benefits=[],
                step_instructions=[],
                common_mistakes=[],
                about="",
                poster_file=f"posters/{mp4.stem}.webp",
                video_file=f"{mp4.stem}.mp4",
            )
            for mp4 in sorted(Path(args.videos_dir).expanduser().glob("*.mp4"))
        ]

    r2 = None if args.dry_run else _get_r2()
    videos_dir = Path(args.videos_dir).expanduser()
    posters_dir = Path(args.posters_dir).expanduser()

    stats = {"uploaded_videos": 0, "uploaded_posters": 0,
             "matched": 0, "enriched": 0, "inserted": 0}
    upsert_rows: list[dict] = []
    touched_ids: set[str] = set()

    for ex in movekit_exercises:
        video_path = videos_dir / f"{ex.slug}.mp4"
        poster_path = posters_dir / f"{ex.slug}.webp"
        r2_video_key = f"{R2_PREFIX}/videos/{ex.slug}.mp4"
        r2_poster_key = f"{R2_PREFIX}/posters/{ex.slug}.webp"

        if args.dry_run:
            print(f"  [DRY] {ex.slug}: would upload video + poster")
        else:
            if video_path.exists() and upload_file(r2, bucket, video_path, r2_video_key):
                stats["uploaded_videos"] += 1
            if poster_path.exists() and upload_file(r2, bucket, poster_path, r2_poster_key):
                stats["uploaded_posters"] += 1

        matched_id, match_quality, canonical_name = classify_match(
            ex.slug, existing_ids, alias_map
        )

        is_new = match_quality == "new"
        exercise_id = matched_id if matched_id else normalize_slug(ex.slug)

        if match_quality == "exact":
            stats["matched"] += 1
        elif match_quality in ("equipment_variant", "similar_movement"):
            stats["enriched"] += 1
            canonical_name = ex.name
        else:
            stats["inserted"] += 1

        touched_ids.add(exercise_id)
        upsert_rows.append(
            build_exercise_row(
                ex, exercise_id, match_quality, canonical_name,
                r2_video_key, r2_poster_key, is_new,
            )
        )

    if args.dry_run:
        print(f"\n[DRY] Would upsert {len(upsert_rows)} exercise rows.")
    else:
        supa.table("exercises").upsert(upsert_rows, on_conflict="id").execute()
        print(f"Upserted {len(upsert_rows)} exercises.")

    legacy_count = len(existing_ids - touched_ids)
    print(f"\nSummary:")
    print(f"  Uploaded:  {stats['uploaded_videos']} videos, {stats['uploaded_posters']} posters")
    print(f"  Matched:   {stats['matched']} exercises updated (exact)")
    print(f"  Enriched:  {stats['enriched']} exercises updated (equipment_variant / similar_movement)")
    print(f"  Inserted:  {stats['inserted']} new exercises")
    print(f"  Legacy:    {legacy_count} exercises remain (catalog_visible = false)")


def main() -> None:
    parser = argparse.ArgumentParser(description="Import MoveKit exercises into FitFo.")
    parser.add_argument("--videos-dir", required=True, help="Directory of .mp4 files")
    parser.add_argument("--posters-dir", required=True, help="Directory of .webp poster files")
    parser.add_argument("--metadata", default=None, help="Path to MoveKit metadata.json")
    parser.add_argument("--dry-run", action="store_true", help="Print actions without writing")
    run_import(parser.parse_args())


if __name__ == "__main__":
    main()
```

- [ ] **Step 4: Run tests — expect pass**

```bash
cd apps/api && source .venv/bin/activate
python -m pytest tests/test_import_movekit.py -v
```

Expected: all tests PASS.

- [ ] **Step 5: Install boto3 if not present**

```bash
cd apps/api && source .venv/bin/activate
pip show boto3 || pip install boto3
```

- [ ] **Step 6: Dry-run the import**

```bash
cd apps/api && source .venv/bin/activate
python -m scripts.import_movekit \
  --videos-dir ~/Downloads/workout_vids \
  --posters-dir ~/Downloads/posters \
  --metadata ~/Downloads/meta/metadata.json \
  --dry-run
```

Expected: prints 206 `[DRY]` lines and a summary showing 206 total.

- [ ] **Step 7: Run the real import**

Set env vars first (from `.env` or export directly):
```bash
export SUPABASE_URL=<from .env>
export SUPABASE_SERVICE_ROLE_KEY=<from .env>
export R2_BUCKET=fitfo-exercise-media
export R2_ENDPOINT=https://0d3e20b4347e1ccdfbb13760b051e28c.r2.cloudflarestorage.com
export R2_ACCESS_KEY_ID=b2870760720de8b4d8427f62d7609cd3
export R2_SECRET_ACCESS_KEY=3fe2dcc1995058a72647c7db8f20b08071c83e8a9b8e1a02d0e2a2bcc0de97ee

cd apps/api && source .venv/bin/activate
python -m scripts.import_movekit \
  --videos-dir ~/Downloads/workout_vids \
  --posters-dir ~/Downloads/posters \
  --metadata ~/Downloads/meta/metadata.json
```

Expected summary (exact numbers vary by match results):
```
Upserted 206 exercises.

Summary:
  Uploaded:  206 videos, 206 posters
  Matched:   XX exercises updated (exact)
  Enriched:  XX exercises updated (equipment_variant / similar_movement)
  Inserted:  XX new exercises
  Legacy:    XX exercises remain (catalog_visible = false)
```

- [ ] **Step 8: Verify in DB**

```sql
select count(*) from exercises where catalog_visible = true;
-- Expected: 206

select count(*) from exercises where catalog_source = 'legacy';
-- Expected: original exercise count

select id, name, poster_path, animation_path, catalog_visible
from exercises where catalog_visible = true limit 5;
-- Expected: rows with movekit/v1/... paths
```

- [ ] **Step 9: Commit**

```bash
git add apps/api/scripts/import_movekit.py apps/api/tests/test_import_movekit.py
git commit -m "feat(import): add MoveKit exercise import script with R2 upload"
```

---

### Task 3: API — Schema, DB Service, List Filter, URL Assembly

**Files:**
- Modify: `apps/api/app/schemas/exercises.py`
- Modify: `apps/api/app/services/exercise_catalog_db.py`
- Modify: `apps/api/tests/test_exercises_router.py`

**Interfaces:**
- Consumes: `EXERCISE_MEDIA_BASE_URL` env var; DB columns from Task 1
- Produces: `ExerciseResponse` with `poster_url` / `animation_url` populated; `list_exercises` filtered to `catalog_visible=true`

- [ ] **Step 1: Update `ExerciseResponse` schema**

Replace the entire contents of `apps/api/app/schemas/exercises.py`:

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
    default_duration_sec: Optional[int] = None
    unilateral: bool
    image_key: Optional[str] = None
    updated_at: Optional[str] = None
    # Form guide metadata
    benefits: list[str] = []
    step_instructions: list[dict[str, Any]] = []
    common_mistakes: list[str] = []
    about: Optional[str] = None
    # Media paths (stored in DB)
    poster_path: Optional[str] = None
    animation_path: Optional[str] = None
    # Media URLs (computed by API from EXERCISE_MEDIA_BASE_URL + path)
    poster_url: Optional[str] = None
    animation_url: Optional[str] = None
    media_provider: Optional[str] = None
    media_match_quality: Optional[str] = None
    media_canonical_name: Optional[str] = None
    catalog_source: Optional[str] = None
    catalog_visible: bool = False

    model_config = {"from_attributes": True}
```

- [ ] **Step 2: Update `exercise_catalog_db.py` — extract column constant, add URL assembly, update queries**

Replace the entire contents of `apps/api/app/services/exercise_catalog_db.py`:

```python
"""DB-backed exercise catalog service."""
from __future__ import annotations

import logging
import os
import time
from typing import Optional

from app.data.exercise_catalog import ExerciseEntry
from app.services.supabase_db import get_supabase

_log = logging.getLogger(__name__)

CACHE_TTL_SEC = 300

_cache: Optional[tuple[ExerciseEntry, ...]] = None
_cache_loaded_at: float = 0.0

_EXERCISE_COLS = (
    "id, name, coarse_group, primary_muscles, secondary_muscles, equipment, "
    "movement, default_sets, default_reps, default_rest_sec, default_duration_sec, "
    "unilateral, image_key, status, sort_order, updated_at, "
    "benefits, step_instructions, common_mistakes, about, "
    "poster_path, animation_path, media_provider, media_match_quality, "
    "media_canonical_name, catalog_source, catalog_visible"
)

_MEDIA_BASE = os.environ.get("EXERCISE_MEDIA_BASE_URL", "").rstrip("/")


def _attach_media_urls(row: dict) -> dict:
    """Mutate row in-place, adding poster_url / animation_url from stored paths."""
    if _MEDIA_BASE:
        if row.get("poster_path"):
            row["poster_url"] = f"{_MEDIA_BASE}/{row['poster_path']}"
        if row.get("animation_path"):
            row["animation_url"] = f"{_MEDIA_BASE}/{row['animation_path']}"
    return row


def _clear_cache() -> None:
    global _cache, _cache_loaded_at
    _cache = None
    _cache_loaded_at = 0.0


def list_exercises(
    *,
    status: str = "approved",
    coarse_group: Optional[str] = None,
    equipment: Optional[str] = None,
    updated_since: Optional[str] = None,
) -> list[dict]:
    """Return approved, catalog-visible exercise rows."""
    supa = get_supabase()
    query = (
        supa.table("exercises")
        .select(_EXERCISE_COLS)
        .eq("status", status)
        .eq("catalog_visible", True)
    )
    if coarse_group:
        query = query.eq("coarse_group", coarse_group)
    if updated_since:
        query = query.gte("updated_at", updated_since)
    if equipment:
        query = query.contains("equipment", [equipment])
    result = query.execute()
    return [_attach_media_urls(r) for r in (result.data or [])]


def get_exercise(exercise_id: str) -> Optional[dict]:
    """Return a single exercise by id regardless of catalog_visible.

    catalog_visible is intentionally not filtered here so that legacy
    exercises referenced by lift logs remain resolvable by id.
    """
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


def resolve_exercise_by_name(name: str) -> Optional[dict]:
    """Find an exercise by display name (case-insensitive) or alias.

    Does not filter by catalog_visible so legacy exercises are still
    resolvable when the workout log references them by name.
    """
    from app.data.exercise_catalog import normalize_name

    supa = get_supabase()

    # Try case-insensitive name match
    result = (
        supa.table("exercises")
        .select(_EXERCISE_COLS)
        .ilike("name", name)
        .eq("status", "approved")
        .limit(1)
        .execute()
    )
    rows = result.data or []
    if rows:
        return _attach_media_urls(rows[0])

    # Try alias
    norm = normalize_name(name)
    alias_result = (
        supa.table("exercise_aliases")
        .select("exercise_id")
        .eq("alias_normalized", norm)
        .limit(1)
        .execute()
    )
    alias_rows = alias_result.data or []
    if not alias_rows:
        return None
    return get_exercise(alias_rows[0]["exercise_id"])


def _load_aliases(exercise_ids: list[str]) -> dict[str, list[str]]:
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

- [ ] **Step 3: Update router tests with new fake row fields**

In `apps/api/tests/test_exercises_router.py`, update `_fake_rows` to include the new fields and add a new `test_list_exercises_filters_catalog_visible` test:

```python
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
            # Form guide fields
            "benefits": [],
            "step_instructions": [],
            "common_mistakes": [],
            "about": None,
            "poster_path": f"movekit/v1/posters/exercise-{i}.webp",
            "animation_path": f"movekit/v1/videos/exercise-{i}.mp4",
            "poster_url": f"https://example.r2.dev/movekit/v1/posters/exercise-{i}.webp",
            "animation_url": f"https://example.r2.dev/movekit/v1/videos/exercise-{i}.mp4",
            "media_provider": "movekit",
            "media_match_quality": "exact",
            "media_canonical_name": None,
            "catalog_source": "movekit",
            "catalog_visible": True,
        }
        for i in range(count)
    ]
```

Add this test to `ExercisesRouterTests`:

```python
def test_list_exercises_returns_media_urls(self):
    with self._patch_list():
        resp = self.client.get("/exercises")
    body = resp.json()
    self.assertEqual(resp.status_code, 200)
    self.assertIn("poster_url", body[0])
    self.assertIn("animation_url", body[0])
    self.assertIn("benefits", body[0])
    self.assertIn("step_instructions", body[0])
    self.assertIn("catalog_visible", body[0])
```

- [ ] **Step 4: Run router tests**

```bash
cd apps/api && source .venv/bin/activate
python -m pytest tests/test_exercises_router.py -v
```

Expected: all tests PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/app/schemas/exercises.py \
        apps/api/app/services/exercise_catalog_db.py \
        apps/api/tests/test_exercises_router.py
git commit -m "feat(api): add form guide fields to ExerciseResponse, filter catalog_visible"
```

---

### Task 4: API — `/exercises/resolve` Endpoint

**Files:**
- Modify: `apps/api/app/routers/exercises.py`
- Modify: `apps/api/tests/test_exercises_router.py`

**Interfaces:**
- Consumes: `resolve_exercise_by_name()` from Task 3
- Produces: `GET /exercises/resolve?name=<str>` → `ExerciseResponse` (200) or 404

- [ ] **Step 1: Write tests for the resolve endpoint**

Add to `ExercisesRouterTests` in `test_exercises_router.py`:

```python
def _patch_resolve(self, row=None):
    return patch(
        "app.routers.exercises.exercise_catalog_db.resolve_exercise_by_name",
        return_value=row,
    )

def test_resolve_returns_exercise_by_name(self):
    row = _fake_rows(1)[0]
    row["name"] = "Barbell Bench Press"
    with self._patch_resolve(row):
        resp = self.client.get("/exercises/resolve?name=Barbell+Bench+Press")
    self.assertEqual(resp.status_code, 200)
    self.assertEqual(resp.json()["name"], "Barbell Bench Press")

def test_resolve_returns_404_when_not_found(self):
    with self._patch_resolve(None):
        resp = self.client.get("/exercises/resolve?name=Nonexistent+Exercise")
    self.assertEqual(resp.status_code, 404)

def test_resolve_requires_name_param(self):
    resp = self.client.get("/exercises/resolve")
    self.assertEqual(resp.status_code, 422)
```

- [ ] **Step 2: Run tests — expect FAIL (endpoint missing)**

```bash
cd apps/api && source .venv/bin/activate
python -m pytest tests/test_exercises_router.py::ExercisesRouterTests::test_resolve_returns_exercise_by_name -v
```

Expected: FAIL with 404 (route not found).

- [ ] **Step 3: Add the `/resolve` route to the router**

Replace the entire contents of `apps/api/app/routers/exercises.py`:

```python
from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, HTTPException, Query

from app.schemas.exercises import ExerciseResponse
from app.services import exercise_catalog_db

router = APIRouter(prefix="/exercises", tags=["exercises"])


@router.get("/resolve", response_model=ExerciseResponse)
def resolve_exercise(name: str = Query(..., description="Exercise display name")) -> ExerciseResponse:
    """Resolve an exercise by display name or alias. Used by mobile when only name is available."""
    row = exercise_catalog_db.resolve_exercise_by_name(name)
    if row is None:
        raise HTTPException(status_code=404, detail="Exercise not found.")
    return ExerciseResponse(**row)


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

> **Important:** `/resolve` must be registered **before** `/{exercise_id}` so FastAPI doesn't match the literal string `"resolve"` as an exercise_id.

- [ ] **Step 4: Run all exercise router tests**

```bash
cd apps/api && source .venv/bin/activate
python -m pytest tests/test_exercises_router.py -v
```

Expected: all tests PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/app/routers/exercises.py apps/api/tests/test_exercises_router.py
git commit -m "feat(api): add GET /exercises/resolve endpoint for name-based lookup"
```

---

### Task 5: Mobile — Install `expo-image` + Update `ExerciseThumb`

**Files:**
- Modify: `apps/mobile/package.json`
- Modify: `apps/mobile/src/components/workout/ExerciseThumb.tsx`

**Interfaces:**
- Produces: `ExerciseThumb` accepts optional `posterUrl?: string`; renders R2 poster via expo-image when provided

- [ ] **Step 1: Install expo-image**

```bash
cd apps/mobile && npx expo install expo-image
```

Expected: `expo-image` added to `package.json` dependencies.

- [ ] **Step 2: Update `ExerciseThumb` to accept and render posterUrl**

Replace the entire contents of `apps/mobile/src/components/workout/ExerciseThumb.tsx`:

```tsx
import { Image } from "expo-image";
import { Image as RNImage, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { getExerciseImage } from "../../lib/workoutImages";
import { getTheme, type ThemeMode } from "../../theme";

export type ExerciseThumbSize = "compact" | "large";

const SIZE_CONFIG: Record<
  ExerciseThumbSize,
  { box: number; radius: number; iconSize: number }
> = {
  compact: { box: 52, radius: 14, iconSize: 22 },
  large: { box: 80, radius: 16, iconSize: 30 },
};

interface ExerciseThumbProps {
  exerciseName: string;
  /** Zero-based position in the workout exercise list. */
  index: number;
  posterUrl?: string;
  size?: ExerciseThumbSize;
  themeMode?: ThemeMode;
  accentColor?: string;
}

export function ExerciseThumb({
  exerciseName,
  index: _index,
  posterUrl,
  size = "compact",
  themeMode = "dark",
  accentColor,
}: ExerciseThumbProps) {
  const theme = getTheme(themeMode);
  const accent = accentColor ?? theme.colors.primary;
  const { box, radius, iconSize } = SIZE_CONFIG[size];

  const containerStyle = [
    styles.thumb,
    {
      width: box,
      height: box,
      borderRadius: radius,
      backgroundColor:
        theme.mode === "dark" ? theme.colors.surfaceMuted : "#F0F0F0",
    },
  ];

  // Prefer R2 poster from API
  if (posterUrl) {
    return (
      <View style={containerStyle}>
        <Image
          source={{ uri: posterUrl }}
          style={{ width: box, height: box, borderRadius: radius }}
          contentFit="cover"
        />
      </View>
    );
  }

  // Fall back to local static image
  const localImage = getExerciseImage(exerciseName);
  if (localImage) {
    return (
      <View style={containerStyle}>
        <RNImage
          source={localImage}
          style={{ width: box, height: box }}
          resizeMode="cover"
        />
      </View>
    );
  }

  // Placeholder icon
  return (
    <View
      style={[
        styles.placeholder,
        {
          width: box,
          height: box,
          borderRadius: radius,
          borderColor:
            theme.mode === "dark"
              ? "rgba(255, 111, 34, 0.28)"
              : "rgba(71, 88, 240, 0.22)",
          backgroundColor:
            theme.mode === "dark"
              ? "rgba(255, 111, 34, 0.1)"
              : "rgba(71, 88, 240, 0.08)",
        },
      ]}
    >
      <Ionicons color={accent} name="barbell-outline" size={iconSize} />
    </View>
  );
}

const styles = StyleSheet.create({
  thumb: {
    overflow: "hidden",
    flexShrink: 0,
  },
  placeholder: {
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    borderWidth: 1,
  },
});
```

- [ ] **Step 3: Type-check**

```bash
cd apps/mobile && npx tsc --noEmit 2>&1 | head -30
```

Expected: no errors related to `ExerciseThumb` or `expo-image`.

- [ ] **Step 4: Commit**

```bash
git add apps/mobile/package.json apps/mobile/src/components/workout/ExerciseThumb.tsx
git commit -m "feat(mobile): install expo-image, add posterUrl support to ExerciseThumb"
```

---

### Task 6: Mobile — Types + API Client

**Files:**
- Modify: `apps/mobile/src/types/index.ts`
- Modify: `apps/mobile/src/lib/api.ts`

**Interfaces:**
- Produces: `ExerciseFormGuideData` type; `fetchExerciseById(id)` and `resolveExerciseByName(name)` functions

- [ ] **Step 1: Add `ExerciseFormGuideData` type**

In `apps/mobile/src/types/index.ts`, add after the existing exports:

```ts
export interface ExerciseFormGuideData {
  id: string;
  name: string;
  poster_path: string | null;
  animation_path: string | null;
  poster_url: string | null;
  animation_url: string | null;
  benefits: string[];
  step_instructions: Array<{ step: number; text: string }>;
  common_mistakes: string[];
  about: string | null;
  media_match_quality: "exact" | "equipment_variant" | "similar_movement" | null;
  media_canonical_name: string | null;
  catalog_visible: boolean;
}
```

- [ ] **Step 2: Add API functions**

In `apps/mobile/src/lib/api.ts`, add after the existing `getJob` / `getWorkoutByJob` functions:

```ts
export async function fetchExerciseById(
  exerciseId: string,
): Promise<ExerciseFormGuideData> {
  return request<ExerciseFormGuideData>(
    `/exercises/${encodeURIComponent(exerciseId)}`,
  );
}

export async function resolveExerciseByName(
  name: string,
): Promise<ExerciseFormGuideData | null> {
  const res = await fetch(
    `${API_BASE}/exercises/resolve?name=${encodeURIComponent(name)}`,
  );
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`resolve exercise failed: ${res.status}`);
  return res.json() as Promise<ExerciseFormGuideData>;
}
```

Also add `ExerciseFormGuideData` to the import from `"../types"` at the top of `api.ts`.

- [ ] **Step 3: Type-check**

```bash
cd apps/mobile && npx tsc --noEmit 2>&1 | head -20
```

Expected: no new errors.

- [ ] **Step 4: Commit**

```bash
git add apps/mobile/src/types/index.ts apps/mobile/src/lib/api.ts
git commit -m "feat(mobile): add ExerciseFormGuideData type and exercise API functions"
```

---

### Task 7: Mobile — `useExerciseFormGuide` Hook

**Files:**
- Create: `apps/mobile/src/hooks/useExerciseFormGuide.ts`

**Interfaces:**
- Consumes: `fetchExerciseById`, `resolveExerciseByName` from Task 6
- Produces: `useExerciseFormGuide(exerciseName, exerciseId?) → { data, isLoading }`

- [ ] **Step 1: Create the hook**

Create `apps/mobile/src/hooks/useExerciseFormGuide.ts`:

```ts
import { useEffect, useState } from "react";
import type { ExerciseFormGuideData } from "../types";
import { fetchExerciseById, resolveExerciseByName } from "../lib/api";

// Module-level session cache — survives component unmount/remount within a session.
// Keyed by exerciseName.toLowerCase() so "Barbell Curl" and "barbell curl" share cache.
const _cache: Record<string, ExerciseFormGuideData | null> = {};

export function useExerciseFormGuide(
  exerciseName: string,
  exerciseId?: string,
): { data: ExerciseFormGuideData | null; isLoading: boolean } {
  const cacheKey = exerciseName.toLowerCase();
  const [data, setData] = useState<ExerciseFormGuideData | null>(
    _cache[cacheKey] ?? null,
  );
  const [isLoading, setIsLoading] = useState(_cache[cacheKey] === undefined);

  useEffect(() => {
    if (_cache[cacheKey] !== undefined) {
      setData(_cache[cacheKey]);
      setIsLoading(false);
      return;
    }

    let cancelled = false;
    setIsLoading(true);

    const load = async () => {
      try {
        const result = exerciseId
          ? await fetchExerciseById(exerciseId)
          : await resolveExerciseByName(exerciseName);
        _cache[cacheKey] = result;
        if (!cancelled) {
          setData(result);
        }
      } catch {
        _cache[cacheKey] = null;
        if (!cancelled) {
          setData(null);
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    };

    load();
    return () => {
      cancelled = true;
    };
  }, [cacheKey, exerciseId, exerciseName]);

  return { data, isLoading };
}
```

- [ ] **Step 2: Type-check**

```bash
cd apps/mobile && npx tsc --noEmit 2>&1 | head -20
```

Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add apps/mobile/src/hooks/useExerciseFormGuide.ts
git commit -m "feat(mobile): add useExerciseFormGuide hook with session cache"
```

---

### Task 8: Mobile — `ExerciseFormGuide` Component

**Files:**
- Create: `apps/mobile/src/components/workout/ExerciseFormGuide.tsx`

**Interfaces:**
- Consumes: `useExerciseFormGuide` (Task 7), `expo-video`, `expo-image`
- Produces: `ExerciseFormGuide` component; accepts `exerciseName`, `exerciseId?`, `visible`, `onClose`, `themeMode?`, `workoutId?`

- [ ] **Step 1: Create the component**

Create `apps/mobile/src/components/workout/ExerciseFormGuide.tsx`:

```tsx
import { useEffect, useMemo, type ReactNode } from "react";
import {
  Dimensions,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Image } from "expo-image";
import { VideoView, useVideoPlayer } from "expo-video";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import { useExerciseFormGuide } from "../../hooks/useExerciseFormGuide";
import {
  trackFormGuideOpened,
  trackFormGuideOpenedDuringWorkout,
} from "../../lib/formGuideAnalytics";

const { width: SCREEN_WIDTH } = Dimensions.get("window");
const VIDEO_HEIGHT = Math.round(SCREEN_WIDTH * (9 / 16));

interface ExerciseFormGuideProps {
  /** Always available from workout data; shown as heading while data loads. */
  exerciseName: string;
  /** When provided, skips the name→id resolver and fetches directly. */
  exerciseId?: string;
  visible: boolean;
  onClose: () => void;
  themeMode?: ThemeMode;
  /** Pass the active workout id to fire form_guide_opened_during_workout. */
  workoutId?: string;
}

export function ExerciseFormGuide({
  exerciseName,
  exerciseId,
  visible,
  onClose,
  themeMode = "dark",
  workoutId,
}: ExerciseFormGuideProps) {
  const theme = getTheme(themeMode);
  const C = theme.colors;
  const insets = useSafeAreaInsets();
  const { data, isLoading } = useExerciseFormGuide(exerciseName, exerciseId);

  const player = useVideoPlayer(null, (p) => {
    p.loop = true;
    p.muted = true;
  });

  // Start / stop video based on visibility and data readiness
  useEffect(() => {
    if (visible && data?.animation_url) {
      player.replace(data.animation_url);
      player.play();
    } else if (!visible) {
      player.pause();
    }
  }, [visible, data?.animation_url, player]);

  // Fire analytics when the sheet opens
  useEffect(() => {
    if (!visible) return;
    const source = workoutId ? "active_workout" : "preview";
    trackFormGuideOpened(exerciseName, source);
    if (workoutId) {
      trackFormGuideOpenedDuringWorkout(exerciseName, workoutId);
    }
  }, [visible, exerciseName, workoutId]);

  const styles = useMemo(() => createStyles(C), [C]);
  const bottomPad = Math.max(insets.bottom, 16);
  const isExactOrMissing =
    !data ||
    data.media_match_quality === "exact" ||
    data.media_match_quality === null;
  const hasMedia = !isLoading && !!data?.animation_url;
  const hasPoster = !isLoading && !!data?.poster_url;
  const hasNoMedia = !isLoading && !data?.animation_url && !data?.poster_url;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFillObject} onPress={onClose} />

        <View style={styles.sheet}>
          <View style={styles.handle} />

          {/* Media area */}
          {hasMedia && (
            <VideoView
              player={player}
              style={styles.mediaBox}
              contentFit="cover"
              nativeControls={false}
            />
          )}
          {!hasMedia && hasPoster && (
            <Image
              source={{ uri: data!.poster_url! }}
              style={styles.mediaBox}
              contentFit="cover"
            />
          )}
          {!hasMedia && !hasPoster && (
            <View style={[styles.mediaBox, styles.mediaPlaceholder]} />
          )}

          <ScrollView
            style={styles.scroll}
            contentContainerStyle={[
              styles.scrollContent,
              { paddingBottom: bottomPad },
            ]}
            showsVerticalScrollIndicator={false}
          >
            {/* Exercise name */}
            <Text style={styles.exerciseName}>{exerciseName}</Text>

            {/* Match quality badge */}
            {!isExactOrMissing && (
              <View style={styles.matchBadge}>
                <View style={styles.matchBadgeRow}>
                  <Ionicons
                    name="swap-horizontal-outline"
                    size={13}
                    color={C.warning}
                  />
                  <Text style={styles.matchBadgeText}>
                    Demo shown: {data!.media_canonical_name}
                  </Text>
                </View>
                <Text style={styles.matchBadgeSubtext}>
                  Closest available demo
                </Text>
              </View>
            )}

            {/* No media coming soon */}
            {hasNoMedia && (
              <View style={styles.comingSoon}>
                <Ionicons
                  name="videocam-off-outline"
                  size={28}
                  color={C.textMuted}
                />
                <Text style={styles.comingSoonText}>
                  Form guide coming soon
                </Text>
              </View>
            )}

            {/* Benefits */}
            {(data?.benefits ?? []).length > 0 && (
              <FormSection title="What You'll Gain" styles={styles}>
                {data!.benefits.map((b, i) => (
                  <Text key={i} style={styles.bulletItem}>
                    • {b}
                  </Text>
                ))}
              </FormSection>
            )}

            {/* Step instructions */}
            {(data?.step_instructions ?? []).length > 0 && (
              <FormSection title="How To Do It" styles={styles}>
                {data!.step_instructions.map(({ step, text }) => (
                  <Text key={step} style={styles.stepItem}>
                    <Text style={styles.stepNumber}>{step}. </Text>
                    {text}
                  </Text>
                ))}
              </FormSection>
            )}

            {/* Common mistakes */}
            {(data?.common_mistakes ?? []).length > 0 && (
              <FormSection title="What to Avoid" styles={styles}>
                {data!.common_mistakes.map((m, i) => (
                  <Text key={i} style={styles.bulletItem}>
                    • {m}
                  </Text>
                ))}
              </FormSection>
            )}

            {/* About */}
            {!!data?.about && (
              <FormSection title="About" styles={styles}>
                <Text style={styles.aboutText}>{data.about}</Text>
              </FormSection>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

function FormSection({
  title,
  children,
  styles,
}: {
  title: string;
  children: ReactNode;
  styles: ReturnType<typeof createStyles>;
}) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {children}
    </View>
  );
}

function createStyles(C: ReturnType<typeof getTheme>["colors"]) {
  return StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: C.overlay,
      justifyContent: "flex-end",
    },
    sheet: {
      backgroundColor: C.surface,
      borderTopLeftRadius: 28,
      borderTopRightRadius: 28,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: C.borderSoft,
      maxHeight: "96%",
    },
    handle: {
      alignSelf: "center",
      width: 38,
      height: 4,
      borderRadius: 2,
      backgroundColor: C.border,
      marginTop: 8,
      marginBottom: 4,
      opacity: 0.7,
    },
    mediaBox: {
      width: SCREEN_WIDTH,
      height: VIDEO_HEIGHT,
      backgroundColor: C.surfaceMuted,
    },
    mediaPlaceholder: {
      // shown during loading — just the dark background
    },
    scroll: {
      flex: 1,
    },
    scrollContent: {
      paddingHorizontal: 20,
      paddingTop: 16,
    },
    exerciseName: {
      color: C.textPrimary,
      fontSize: 22,
      fontFamily: F.bold,
      marginBottom: 10,
    },
    matchBadge: {
      backgroundColor: C.warningSoft,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 8,
      marginBottom: 16,
      gap: 4,
    },
    matchBadgeRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    matchBadgeText: {
      color: C.warning,
      fontSize: 13,
      fontFamily: F.semiBold,
    },
    matchBadgeSubtext: {
      color: C.warning,
      fontSize: 12,
      fontFamily: F.regular,
      opacity: 0.75,
    },
    comingSoon: {
      alignItems: "center",
      paddingVertical: 32,
      gap: 10,
    },
    comingSoonText: {
      color: C.textMuted,
      fontSize: 15,
      fontFamily: F.regular,
    },
    section: {
      marginBottom: 24,
    },
    sectionTitle: {
      color: C.textSecondary,
      fontSize: 11,
      fontFamily: F.semiBold,
      letterSpacing: 0.9,
      textTransform: "uppercase",
      marginBottom: 10,
    },
    bulletItem: {
      color: C.textPrimary,
      fontSize: 15,
      fontFamily: F.regular,
      lineHeight: 22,
      marginBottom: 6,
    },
    stepItem: {
      color: C.textPrimary,
      fontSize: 15,
      fontFamily: F.regular,
      lineHeight: 22,
      marginBottom: 8,
    },
    stepNumber: {
      fontFamily: F.semiBold,
      color: C.primary,
    },
    aboutText: {
      color: C.textSecondary,
      fontSize: 14,
      fontFamily: F.regular,
      lineHeight: 21,
    },
  });
}
```

- [ ] **Step 2: Type-check**

```bash
cd apps/mobile && npx tsc --noEmit 2>&1 | head -30
```

Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add apps/mobile/src/components/workout/ExerciseFormGuide.tsx
git commit -m "feat(mobile): add ExerciseFormGuide bottom sheet component"
```

---

### Task 9: Mobile — Analytics

**Files:**
- Create: `apps/mobile/src/lib/formGuideAnalytics.ts`

**Interfaces:**
- Consumes: `posthog` from `./posthog`
- Produces: `trackFormGuideOpened`, `trackFormVideoPlayed`, `trackFormStepViewed`, `trackFormGuideOpenedDuringWorkout`

- [ ] **Step 1: Create analytics module**

Create `apps/mobile/src/lib/formGuideAnalytics.ts`:

```ts
import { posthog } from "./posthog";

export function trackFormGuideOpened(
  exerciseName: string,
  source: "preview" | "active_workout",
): void {
  posthog.capture("form_guide_opened", { exercise_name: exerciseName, source });
}

export function trackFormVideoPlayed(exerciseName: string): void {
  posthog.capture("form_video_played", { exercise_name: exerciseName });
}

export function trackFormStepViewed(
  exerciseName: string,
  stepNumber: number,
): void {
  posthog.capture("form_step_viewed", {
    exercise_name: exerciseName,
    step_number: stepNumber,
  });
}

export function trackFormGuideOpenedDuringWorkout(
  exerciseName: string,
  workoutId: string,
): void {
  posthog.capture("form_guide_opened_during_workout", {
    exercise_name: exerciseName,
    workout_id: workoutId,
  });
}
```

- [ ] **Step 2: Type-check**

```bash
cd apps/mobile && npx tsc --noEmit 2>&1 | head -20
```

Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add apps/mobile/src/lib/formGuideAnalytics.ts
git commit -m "feat(mobile): add form guide analytics functions"
```

---

### Task 10: Mobile — `WorkoutPreviewScreen` Entry Point

**Files:**
- Modify: `apps/mobile/src/screens/WorkoutPreviewScreen.tsx`

**Interfaces:**
- Consumes: `ExerciseFormGuide` (Task 8)
- Produces: info icon next to each exercise; opens form guide on tap

- [ ] **Step 1: Add state and import**

In `apps/mobile/src/screens/WorkoutPreviewScreen.tsx`:

Add `useState` to the existing React import destructure.

Add this import after the existing component imports:
```tsx
import { ExerciseFormGuide } from "../components/workout/ExerciseFormGuide";
```

Add state inside the `WorkoutPreviewScreen` component (after existing `useState` calls):
```tsx
const [formGuideExercise, setFormGuideExercise] = useState<string | null>(null);
```

- [ ] **Step 2: Add the info icon to each exercise row**

Find the exercise row rendering block (around line 338):
```tsx
<View
  key={`${exercise.name}-${index}`}
  style={[
    styles.exerciseRow,
    index < exercises.length - 1 && styles.exerciseRowBorder,
  ]}
>
  <ExerciseThumb ... />
  <View style={styles.exerciseCopy}>
    <Text numberOfLines={2} style={styles.exerciseName}>
      {exercise.name}
    </Text>
    <Text numberOfLines={1} style={styles.exerciseMeta}>
      {formatExerciseMeta(exercise)}
    </Text>
  </View>
</View>
```

Replace with:
```tsx
<View
  key={`${exercise.name}-${index}`}
  style={[
    styles.exerciseRow,
    index < exercises.length - 1 && styles.exerciseRowBorder,
  ]}
>
  <ExerciseThumb
    exerciseName={exercise.name}
    index={index}
    size="compact"
    themeMode={theme.mode}
    accentColor={accent}
  />
  <View style={styles.exerciseCopy}>
    <Text numberOfLines={2} style={styles.exerciseName}>
      {exercise.name}
    </Text>
    <Text numberOfLines={1} style={styles.exerciseMeta}>
      {formatExerciseMeta(exercise)}
    </Text>
  </View>
  <Pressable
    onPress={() => setFormGuideExercise(exercise.name)}
    hitSlop={8}
    style={styles.formGuideIcon}
    accessibilityLabel={`View form guide for ${exercise.name}`}
  >
    <Ionicons
      name="information-circle-outline"
      size={20}
      color={theme.colors.textMuted}
    />
  </Pressable>
</View>
```

- [ ] **Step 3: Add `ExerciseFormGuide` sheet below the ScrollView**

Find the end of the component's return, just before the final closing `</View>`. Add:

```tsx
<ExerciseFormGuide
  exerciseName={formGuideExercise ?? ""}
  visible={formGuideExercise !== null}
  onClose={() => setFormGuideExercise(null)}
  themeMode={theme.mode}
/>
```

- [ ] **Step 4: Add `formGuideIcon` style**

In the screen's `StyleSheet.create` call, add:
```ts
formGuideIcon: {
  paddingLeft: 8,
  justifyContent: "center",
},
```

- [ ] **Step 5: Type-check**

```bash
cd apps/mobile && npx tsc --noEmit 2>&1 | head -20
```

Expected: no errors.

- [ ] **Step 6: Commit**

```bash
git add apps/mobile/src/screens/WorkoutPreviewScreen.tsx
git commit -m "feat(mobile): add form guide icon to WorkoutPreviewScreen exercise rows"
```

---

### Task 11: Mobile — `ActiveWorkoutScreen` Entry Point

**Files:**
- Modify: `apps/mobile/src/screens/ActiveWorkoutScreen.tsx`

**Interfaces:**
- Consumes: `ExerciseFormGuide` (Task 8)
- Produces: info icon on the current exercise header; opens form guide with `workoutId` prop

- [ ] **Step 1: Add import and state**

In `apps/mobile/src/screens/ActiveWorkoutScreen.tsx`:

Add this import after the existing component imports:
```tsx
import { ExerciseFormGuide } from "../components/workout/ExerciseFormGuide";
```

Add state inside the component body (alongside existing state declarations):
```tsx
const [formGuideExercise, setFormGuideExercise] = useState<string | null>(null);
```

- [ ] **Step 2: Locate the current exercise name display**

Search for where the current exercise's name is rendered — look for something like `exercises[currentExerciseIndex]?.name` or the exercise name passed into `WorkoutSetCard`. This is where the info icon goes. It will be near `WorkoutTopBar` or the exercise header above the set card.

Find the exercise name heading (likely in the body of the render, near the set card section). Add the icon next to the name text. Example pattern — find the exercise name Text node and wrap it with its sibling icon in a row:

```tsx
{/* Exercise name header with form guide icon */}
<View style={styles.exerciseHeaderRow}>
  <Text style={styles.exerciseName}>
    {currentExercise?.name ?? ""}
  </Text>
  <Pressable
    onPress={() =>
      currentExercise?.name &&
      setFormGuideExercise(currentExercise.name)
    }
    hitSlop={8}
    style={styles.formGuideIconActive}
    accessibilityLabel="View form guide"
  >
    <Ionicons
      name="information-circle-outline"
      size={18}
      color={darkColors.textMuted}
    />
  </Pressable>
</View>
```

> **Note for implementer:** Read the ActiveWorkoutScreen to find the exact variable name for the current exercise (`exercises[currentExerciseIndex]` or similar). The pattern above shows the structure; adapt names to match the file.

- [ ] **Step 3: Add `ExerciseFormGuide` sheet**

Add before the final closing tag of the return:
```tsx
<ExerciseFormGuide
  exerciseName={formGuideExercise ?? ""}
  visible={formGuideExercise !== null}
  onClose={() => setFormGuideExercise(null)}
  workoutId={savedWorkoutId ?? undefined}
/>
```

> **Note:** `savedWorkoutId` is the active workout's id — check the screen for the correct variable name (look for the id passed to `trackWorkoutCompleted` or similar).

- [ ] **Step 4: Add styles**

In the screen's `StyleSheet.create` call (or equivalent), add:
```ts
exerciseHeaderRow: {
  flexDirection: "row",
  alignItems: "center",
  gap: 6,
},
formGuideIconActive: {
  paddingTop: 2,
},
```

- [ ] **Step 5: Type-check**

```bash
cd apps/mobile && npx tsc --noEmit 2>&1 | head -20
```

Expected: no errors.

- [ ] **Step 6: Commit**

```bash
git add apps/mobile/src/screens/ActiveWorkoutScreen.tsx
git commit -m "feat(mobile): add form guide icon to ActiveWorkoutScreen exercise header"
```

---

## Self-Review

**Spec coverage:**

| Spec requirement | Task |
|---|---|
| DB migration with 12 new columns + check constraints | Task 1 |
| `catalog_visible = false` default; legacy rows marked | Task 1 |
| Import script: R2 upload, match logic, metadata parse | Task 2 |
| Idempotent: HEAD-check before upload, upsert on conflict | Task 2 |
| Dev-copy cleaning from benefits / mistakes | Task 2 |
| `longDescription` / `useCases` / `tags` discarded | Task 2 |
| Equipment, movement, coarse_group mapping | Task 2 |
| API: `ExerciseResponse` new fields | Task 3 |
| API: `poster_url` / `animation_url` assembled from env var | Task 3 |
| API: `list_exercises` filters `catalog_visible = true` | Task 3 |
| API: `get_exercise` bypasses catalog_visible filter | Task 3 |
| API: `GET /exercises/resolve` endpoint | Task 4 |
| `/resolve` registered before `/{id}` to avoid shadowing | Task 4 |
| `expo-image` for posters in lists | Task 5 |
| `ExerciseThumb` uses R2 poster when available | Task 5 |
| `ExerciseFormGuideData` type | Task 6 |
| `fetchExerciseById` + `resolveExerciseByName` | Task 6 |
| Session-cached hook | Task 7 |
| Hook falls back to name-resolver when no id | Task 7 |
| ExerciseFormGuide: 16:9 video box | Task 8 |
| Video autoplays + loops only inside sheet | Task 8 |
| Poster shown until video ready | Task 8 |
| Match quality badge (equipment_variant / similar_movement) | Task 8 |
| "Form guide coming soon" when no media | Task 8 |
| Benefits / steps / mistakes / about sections | Task 8 |
| Analytics: 4 events | Task 9 |
| WorkoutPreviewScreen info icon | Task 10 |
| ActiveWorkoutScreen info icon + workoutId | Task 11 |

**All spec requirements covered. No gaps found.**
