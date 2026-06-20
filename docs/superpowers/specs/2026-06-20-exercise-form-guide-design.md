# Exercise Form Guide — Design Spec
**Date:** 2026-06-20
**Status:** Approved

---

## Overview

FitFo purchased a MoveKit pack of 206 exercises, each with an MP4 video, WebP poster, and structured metadata (benefits, step-by-step instructions, common mistakes, about text). This feature:

1. Imports all 206 exercises into the `exercises` table as the official user-facing catalog.
2. Uploads videos + posters to Cloudflare R2.
3. Adds an `ExerciseFormGuide` bottom sheet in the mobile app so users can view form video, instructions, and cues during workouts.

---

## Assets

| Type | Location | Count | Format |
|---|---|---|---|
| Videos | `~/Downloads/workout_vids/` | 206 | `.mp4` |
| Posters | `~/Downloads/posters/` | 206 | `.webp` |
| Metadata | `~/Downloads/meta/metadata.json` | 206 | JSON array |

**Naming convention:** all assets share the same kebab-case slug (e.g. `barbell-bench-press.mp4`, `barbell-bench-press.webp`, `"slug": "barbell-bench-press"` in JSON).

---

## 1. Database: Migration `035_exercise_form_guide.sql`

### New columns on `exercises`

| Column | Type | Default | Notes |
|---|---|---|---|
| `benefits` | `text[]` | `'{}'` | User-facing benefit bullets |
| `step_instructions` | `jsonb` | `'[]'` | `[{"step": 1, "text": "..."}]` |
| `common_mistakes` | `text[]` | `'{}'` | Form cues to avoid |
| `about` | `text` | `null` | One-sentence description |
| `poster_path` | `text` | `null` | R2 path e.g. `movekit/v1/posters/barbell-bench-press.webp` |
| `animation_path` | `text` | `null` | R2 path e.g. `movekit/v1/videos/barbell-bench-press.mp4` |
| `media_provider` | `text` | `null` | `'movekit'` or null |
| `media_license` | `text` | `null` | License string from MoveKit |
| `media_match_quality` | `text` | `null` | See check constraint below |
| `media_canonical_name` | `text` | `null` | MoveKit name shown in "Demo shown: …" fallback label |
| `catalog_source` | `text` | `null` | `'movekit'` or `'legacy'` |
| `catalog_visible` | `boolean` | `false` | `true` = appears in user-facing catalog |

### Check constraints

```sql
constraint exercises_media_match_quality_chk
  check (media_match_quality in ('exact', 'equipment_variant', 'similar_movement'))

constraint exercises_catalog_source_chk
  check (catalog_source in ('movekit', 'legacy'))
```

### Migration behaviour

- All existing rows get `catalog_visible = false` by the migration (column default).
- Existing rows get `catalog_source = 'legacy'` set explicitly by an `UPDATE` in the migration.
- RLS is **not changed** — existing `status = 'approved'` policies remain. The `catalog_visible` filter is applied only in the user-facing list query, not in RLS, so lift logs and internal references to legacy exercises still work.

---

## 2. Import Script: `apps/api/scripts/import_movekit.py`

### Purpose
Idempotent upsert of all 206 MoveKit exercises. Safe to re-run. Uses Supabase service-role key + boto3 (S3-compatible) for R2.

### CLI

```bash
# Upload media to R2 + upsert exercise rows (no metadata yet):
python -m scripts.import_movekit \
  --videos-dir ~/Downloads/workout_vids \
  --posters-dir ~/Downloads/posters

# Full import including metadata:
python -m scripts.import_movekit \
  --videos-dir ~/Downloads/workout_vids \
  --posters-dir ~/Downloads/posters \
  --metadata ~/Downloads/meta/metadata.json

# Dry run — prints actions, no writes:
python -m scripts.import_movekit \
  --videos-dir ~/Downloads/workout_vids \
  --posters-dir ~/Downloads/posters \
  --metadata ~/Downloads/meta/metadata.json \
  --dry-run
```

### Environment variables required

```
SUPABASE_URL
SUPABASE_SERVICE_ROLE_KEY
R2_ACCOUNT_ID=0d3e20b4347e1ccdfbb13760b051e28c
R2_BUCKET=fitfo-exercise-media
R2_ENDPOINT=https://0d3e20b4347e1ccdfbb13760b051e28c.r2.cloudflarestorage.com
R2_ACCESS_KEY_ID=<key>
R2_SECRET_ACCESS_KEY=<secret>
EXERCISE_MEDIA_BASE_URL=https://pub-3333b9a8064359b23709fe696a211e.r2.dev
```

> **Note:** Store credentials in `.env`, never commit them.

### R2 key structure

```
movekit/v1/videos/{slug}.mp4
movekit/v1/posters/{slug}.webp
```

Upload is idempotent — R2 overwrites the same key on re-run. Script checks `HEAD` before uploading to skip already-uploaded files.

### Match logic (runs per MoveKit exercise)

1. **Slug normalisation:** `barbell-bench-press` → `barbell_bench_press`
2. **Exact ID match:** compare against `exercises.id` → `media_match_quality = 'exact'`, update existing row (preserve its id).
3. **Alias match:** compare against `exercise_aliases.alias_normalized` → `media_match_quality = 'exact'`, update the aliased exercise's row.
4. **Equipment variant:** strip equipment tokens (`barbell`, `dumbbell`, `db`, `bb`, `cable`, `machine`, `band`, `kettlebell`, `bodyweight`) from both the MoveKit slug and all existing IDs, compare base movement remainder → `media_match_quality = 'equipment_variant'`, `media_canonical_name = movekit_name`.
5. **Similar movement:** pg_trgm similarity ≥ 0.6 against existing exercise names (queried once, matched in Python) → `media_match_quality = 'similar_movement'`, `media_canonical_name = movekit_name`.
6. **No match → insert new exercise** with `id = normalised_slug`, `media_match_quality = 'exact'` (it is the canonical form, no mismatch label needed).

For all matched or new exercises: set `catalog_visible = true`, `catalog_source = 'movekit'`.

After processing all 206, any existing exercises **not** touched keep `catalog_visible = false` (already set by migration).

### Metadata field mapping

| MoveKit field | Action | → DB column |
|---|---|---|
| `slug` | derive R2 paths + match key | — |
| `name` | keep | `name` |
| `primaryMuscles` | lowercase, keep | `primary_muscles` |
| `secondaryMuscles` | lowercase, keep | `secondary_muscles` |
| `equipment` | map (see below) | `equipment` |
| `movementPattern` | map (see below) | `movement` |
| `durationSeconds` | round to int | `default_duration_sec` |
| `benefits` | filter dev copy, keep | `benefits` |
| `instructions` | convert to `[{step, text}]` | `step_instructions` |
| `commonMistakes` | filter dev copy, keep | `common_mistakes` |
| `shortDescription` | keep as-is | `about` |
| `longDescription` | **DISCARD** | — |
| `useCases` | **DISCARD** | — |
| `tags` | **DISCARD** | — |
| `difficulty` | **DISCARD** (not in schema) | — |
| `posterFile` | derive path | `poster_path` |
| `videoFile` | derive path | `animation_path` |

**Dev-copy filter** — strip any `benefits` or `commonMistakes` item containing these phrases:
`"in your app"`, `"for app"`, `"for coaching"`, `"content efficiency"`, `"fitness app"`, `"library cover"`, `"thumbnail"`, `"for app builders"`

**Equipment mapping:**

| MoveKit | DB |
|---|---|
| `Dumbbell` | `dumbbell` |
| `Bodyweight` | `bodyweight` |
| `Barbell` | `barbell` |
| `Cable Machine` | `cable` |
| `Kettlebell` | `kettlebell` |
| `Machine` | `machine` |
| `Band` | `band` |

**movementPattern → movement mapping:**

| MoveKit | DB |
|---|---|
| `Isolation` | `isolation` |
| `Pull`, `Push`, `Lunge`, `Hinge`, `Squat`, `Rotation`, `Hip Abduction`, `Carry`, `Core` | `compound` |
| `Mobility`, `Stretch` | `mobility` |
| `Plyometric` | `cardio` |

**primaryMuscles → coarse_group mapping (for new inserts):**

| MoveKit | DB |
|---|---|
| `Glutes`, `Quadriceps`, `Hamstrings`, `Calves` | `legs` |
| `Core` | `core` |
| `Shoulders` | `shoulders` |
| `Chest` | `chest` |
| `Back`, `Trapezius` | `back` |
| `Biceps`, `Triceps`, `Forearms` | `arms` |

**Defaults for new inserts:**
- `default_sets = 3`, `default_reps = 10`, `default_rest_sec = 90`
- `unilateral = false`
- `status = 'approved'`
- `sort_order = 0`
- `media_provider = 'movekit'`

### Output / summary

Script prints on completion:
```
Uploaded:   206 videos, 206 posters
Matched:    X exercises updated (exact)
Enriched:   Y exercises updated (equipment_variant / similar_movement)
Inserted:   Z new exercises
Skipped:    N legacy exercises (catalog_visible = false)
```

---

## 3. API Changes

### `ExerciseResponse` schema — new optional fields

```python
benefits: list[str] = []
step_instructions: list[dict] = []   # [{step: int, text: str}]
common_mistakes: list[str] = []
about: Optional[str] = None
poster_path: Optional[str] = None       # stored path — kept for internal use
animation_path: Optional[str] = None    # stored path — kept for internal use
poster_url: Optional[str] = None        # computed by API: EXERCISE_MEDIA_BASE_URL + poster_path
animation_url: Optional[str] = None     # computed by API: EXERCISE_MEDIA_BASE_URL + animation_path
media_provider: Optional[str] = None
media_match_quality: Optional[str] = None
media_canonical_name: Optional[str] = None
catalog_source: Optional[str] = None
catalog_visible: bool = False
```

The API reads `EXERCISE_MEDIA_BASE_URL` from its own env and assembles full URLs before returning the response. The mobile client uses `poster_url` / `animation_url` directly — no env var or URL assembly needed on the client side.

When `EXERCISE_MEDIA_BASE_URL` is not set or `poster_path` is null, `poster_url` and `animation_url` are returned as `null`.

### `list_exercises` query

Adds `.eq("catalog_visible", True)` filter for the public list endpoint. The detail endpoint (`/exercises/{id}`) does **not** add this filter — legacy exercises remain reachable by id for lift log lookups.

### New endpoint: `GET /exercises/resolve`

```
GET /exercises/resolve?name={exerciseName}
```

Resolves an exercise by display name. Used by the mobile form guide hook when only the exercise name is available (no DB id in workout data).

- Normalises the query name (lowercase, strip punctuation).
- Checks `exercises` table directly by `name` exact match (case-insensitive), then falls back to `exercise_aliases.alias_normalized`.
- Returns a single `ExerciseResponse` (200) or 404 if not found.
- Does **not** filter by `catalog_visible` — legacy exercises must still be resolvable for old workout logs.

### `EXERCISE_MEDIA_BASE_URL` (API env var)

```
EXERCISE_MEDIA_BASE_URL=https://pub-3333b9a8064359b23709fe696a211e.r2.dev
```

Added to the API's environment. R2 → `media.fitfo.app` migration is a single env var change and API redeploy — no DB migration, no mobile release.

---

## 4. Mobile App

### New dependency: `expo-image`

Add `expo-image` to `apps/mobile/package.json`. Used for poster display in lists (better caching, blurhash placeholder support). `expo-video` is already installed.

No new mobile env var needed — full media URLs come from the API response (`poster_url`, `animation_url`).

### New hook: `useExerciseFormGuide`

`apps/mobile/src/hooks/useExerciseFormGuide.ts`

```ts
useExerciseFormGuide(exerciseName: string, exerciseId?: string)
// → { data: ExerciseResponse | null, isLoading: boolean }
```

- If `exerciseId` is provided: fetches `GET /exercises/{exerciseId}`.
- If only `exerciseName` is available: fetches `GET /exercises/resolve?name={exerciseName}`.
- In-memory session cache keyed by name (lowercased) — no spinner on repeated opens mid-workout.
- Returns `poster_url` and `animation_url` ready to use — no URL assembly on the client.

### New component: `ExerciseFormGuide`

`apps/mobile/src/components/workout/ExerciseFormGuide.tsx`

A bottom sheet (matching existing sheet patterns: `CoachSheet`, `ExercisePickerSheet`).

**Props:**
```ts
interface ExerciseFormGuideProps {
  exerciseName: string;   // always available from workout data; shown immediately while loading
  exerciseId?: string;    // used when available to skip the name→id lookup
  visible: boolean;
  onClose: () => void;
  themeMode?: ThemeMode;
  workoutId?: string;     // for analytics: form_guide_opened_during_workout
}
```

> **Note on exercise id availability:** `WorkoutExercise` and `ActiveExercisePreview` carry the exercise name, not a DB id. The hook accepts an optional `exerciseId`; when absent it uses the dedicated `GET /exercises/resolve?name=` endpoint. Results are session-cached so the lookup only fires once per exercise per session.

**Layout (top to bottom, scrollable below the video):**

```
┌──────────────────────────────────────┐
│  [16:9 video box]                    │  expo-video, autoplay+loop, poster as placeholder
│                                      │
│  Exercise Name                       │  large heading
│  ── Match badge (if needed) ─────── │
│     "Demo shown: Barbell Bench Press"│  only when media_match_quality ≠ 'exact'
│     "Closest available demo"         │
├──────────────────────────────────────┤  scrollable below
│  What You'll Gain                    │  section: benefits[]
│  • ...                               │
│                                      │
│  How To Do It                        │  section: step_instructions[]
│  1. ...                              │
│  2. ...                              │
│                                      │
│  What to Avoid                       │  section: common_mistakes[]
│  • ...                               │
│                                      │
│  About                               │  section: about text
│  ...                                 │
└──────────────────────────────────────┘
```

**States:**

| State | UI |
|---|---|
| `isLoading` | Poster-sized skeleton shimmer + name already visible |
| `media_match_quality = 'exact'` | Normal — no badge |
| `media_match_quality = 'equipment_variant' \| 'similar_movement'` | Amber badge: "Demo shown: [media_canonical_name]" + "Closest available demo" |
| `poster_path = null` | "Form guide coming soon" placeholder card (no video, no sections) |

**Video behaviour:**
- Autoplays + loops only inside this component.
- Muted by default (workout context).
- Poster image shown via `expo-image` until video is ready.
- No autoplay in exercise lists — lists show posters only.

### Entry points: form guide trigger icon

A small `information-circle-outline` Ionicon placed next to the exercise name/row in:

1. **`WorkoutPreviewScreen`** — next to each exercise row in the exercise list.
2. **`ActiveWorkoutScreen`** — on the current exercise header (top of the set card).

Tapping opens `ExerciseFormGuide` as a bottom sheet with that exercise's id.

The exercise id must be available on `WorkoutExercise` / `ActiveExercisePreview`. The import script stores exercises with ids derived from the MoveKit slug. The existing exercise lookup by name (already used in the coach / substitution flows) will resolve the id.

### `ExerciseThumb` upgrade (lists only)

When `poster_path` is available, `ExerciseThumb` renders the R2 poster via `expo-image` instead of the current static local image. Falls back to the existing barbell icon placeholder when `poster_path` is null.

---

## 5. Analytics

New functions added to `apps/mobile/src/lib/activationAnalytics.ts`, following the existing `posthog.capture` pattern:

```ts
trackFormGuideOpened(exerciseName: string, source: 'preview' | 'active_workout')
// event: "form_guide_opened"

trackFormVideoPlayed(exerciseName: string)
// event: "form_video_played"

trackFormStepViewed(exerciseName: string, stepNumber: number)
// event: "form_step_viewed"

trackFormGuideOpenedDuringWorkout(exerciseName: string, workoutId: string)
// event: "form_guide_opened_during_workout"
```

---

## 6. Non-Goals / Deferred

- Cloudflare Stream / adaptive bitrate — plain R2 MP4 for now.
- `expo-image` blurhash placeholders — poster as-is is sufficient.
- Filtering legacy exercises from the exercise picker sheet — separate concern, not in this spec.
- Admin UI to manage `catalog_visible` — managed by re-running the import script.
- Offline caching of videos — `expo-video` handles its own buffering.

---

## Implementation Order

1. **Migration** `035_exercise_form_guide.sql` — add columns, update legacy rows.
2. **Import script** `scripts/import_movekit.py` — upload R2 + upsert DB.
3. **API** — update `ExerciseResponse` schema + `list_exercises` filter.
4. **Mobile: `expo-image`** — install, update `ExerciseThumb` to use poster.
5. **Mobile: `useExerciseFormGuide` hook** — fetch + cache.
6. **Mobile: `ExerciseFormGuide` component** — bottom sheet UI.
7. **Mobile: entry points** — icon in `WorkoutPreviewScreen` + `ActiveWorkoutScreen`.
8. **Mobile: analytics** — add track functions, wire up in component.
