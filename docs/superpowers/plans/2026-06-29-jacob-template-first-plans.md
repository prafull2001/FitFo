# Jacob Template-First Plan Generation — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the generic hardcoded `_TEMPLATES` / freeform path in the automated coaching plan pipeline with a Jacob-template-first pipeline: normalized client profile → deterministic match to a structured Jacob template → deterministic adaptation → catalog-validated program + scheduled workouts, behind a feature flag, with the LLM used only for explanation/nutrition text.

**Architecture:** New read-only, in-code Jacob template library (no DB migration). A `ClientTrainingProfile` parser builds from the existing job `input_snapshot`. A deterministic matcher picks the best Jacob template; a deterministic adapter expands it into the **exact payload shape** `build_ten_week_program` already returns, so `_apply_job` downstream (`create_program`, `create_scheduled_workout`, nutrition, push) is unchanged except for the swap point. Gated by `USE_TEMPLATE_FIRST_PROGRAMS`.

**Tech Stack:** Python 3.12, FastAPI, dataclasses, `unittest` (pytest runner), Supabase. Exercise resolution via the existing static catalog `app.data.exercise_catalog` (`get_by_id`, `match_exercise`).

## Global Constraints

- The LLM MUST NOT invent workout structure (split, weekly layout, exercise order, sets, reps, progression, deload). Those come only from the structured Jacob templates. LLM is allowed only for explanation/nutrition/notes (out of scope this pass except nutrition, which is unchanged).
- Every adapted exercise MUST resolve to a catalog id via `app.data.exercise_catalog`, or be kept with a recorded warning. Never silently drop.
- Preserve existing production behavior: keep `queue_plan()`, `process_due_plan_jobs()`, `coaching_plan_jobs` status flow (`queued/generating/ready/failed`), `coaching_programs.create_program`, `supabase_db.create_scheduled_workout`, nutrition generation + deterministic fallback, and the plan-ready push notification. Do NOT delete `build_ten_week_program` or `_TEMPLATES`; mark them legacy.
- The adapter's returned payload MUST have the same top-level keys as `build_ten_week_program`'s return: `name, description, weeks, scheduled_workouts, sessions_per_week, time_per_session, equipment, metadata`. Each `scheduled_workouts` item MUST expose `week, day, weekday, label, muscles, sets, reps, duration, exercises, note`.
- Backwards compatibility: legacy intakes (missing new questionnaire fields) MUST NOT crash; use safe defaults and derive pain flags from the free-text `injuries` field.
- Creator identity for Jacob templates is the string constant `JACOB_CREATOR_ID = "jacob"` (no `coaching_coaches` row required).
- Feature flag: `USE_TEMPLATE_FIRST_PROGRAMS`, read via `os.environ.get(...)`, **default ON** (`"1"`). Truthy set: `{"1","true","yes","on"}` (case-insensitive). When off, the legacy `build_ten_week_program` path runs unchanged.
- Run tests from `apps/api/`: `cd apps/api && .venv/bin/python -m pytest tests/<file> -v`.
- Follow existing module conventions: `from __future__ import annotations`, `@dataclass`, snake_case, `Dict[str, Any]` for DB rows.

---

### Task 1: Jacob template library (types + seed + catalog validation)

**Files:**
- Create: `apps/api/app/services/coaching_template_library.py`
- Test: `apps/api/tests/test_coaching_template_library.py`

**Interfaces:**
- Consumes: `app.data.exercise_catalog` (`get_by_id`, `match_exercise`).
- Produces:
  - `JACOB_CREATOR_ID: str = "jacob"`
  - `@dataclass(frozen=True) TemplateExercise(slot_index:int, exercise_name:str, exercise_id:Optional[str], movement_pattern:str, muscle_groups:tuple[str,...], sets:int, rep_range:str, intensity_target:str, rest_seconds_min:int, rest_seconds_max:int, cue:str, substitution_group:str, is_required:bool, priority_slot:bool)`
  - `@dataclass(frozen=True) TemplateDay(day_index:int, day_name:str, focus:str, warmup:str, exercises:tuple[TemplateExercise,...])`
  - `@dataclass(frozen=True) Template(template_id:str, creator_id:str, name:str, goal_tags:tuple[str,...], experience_levels:tuple[str,...], days_per_week:int, length_weeks:int, session_length_minutes:int, equipment_required:tuple[str,...], equipment_fallbacks:tuple[str,...], split_type:str, target_client_description:str, program_summary:str, weekly_layout:tuple[str,...], progression_rules:dict, cardio_rules:dict, nutrition_pairing:dict, deload_rules:dict, coach_notes:tuple[str,...], days:tuple[TemplateDay,...])`
  - `get_templates() -> tuple[Template, ...]`
  - `get_template(template_id: str) -> Optional[Template]`
  - `list_templates_for_creator(creator_id: str) -> tuple[Template, ...]`
  - `seed_jacob_templates() -> tuple[Template, ...]` (returns the in-code seed; idempotent, pure)
  - `normalize_template(raw: Mapping[str, Any]) -> Template` (build a `Template` from a dict, filling defaults)
  - `validate_template_against_exercise_catalog(template: Template) -> list[str]` (returns warnings; resolves each exercise via id then name; warning text `"{template_id}/{day_name}: '{exercise_name}' did not resolve to a catalog exercise"`)

- [ ] **Step 1: Write the failing test**

```python
# apps/api/tests/test_coaching_template_library.py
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
        self.assertTrue(len(lib.list_templates_for_creator("jacob")) >= 9)

    def test_core_exercises_resolve_to_catalog(self):
        # Each template's core compounds must resolve; only a small known set may warn.
        total_warnings: list[str] = []
        for t in lib.get_templates():
            total_warnings.extend(lib.validate_template_against_exercise_catalog(t))
        # Squat/hinge/press/pull/adductor staples must resolve everywhere.
        joined = "\n".join(total_warnings).lower()
        for must_resolve in ("barbell back squat", "romanian deadlift", "lat pulldown"):
            self.assertNotIn(must_resolve, joined)

    def test_every_exercise_has_explicit_id_or_warns(self):
        # An exercise with a non-null exercise_id must exist in the catalog.
        from app.data import exercise_catalog as cat
        for t in lib.get_templates():
            for d in t.days:
                for ex in d.exercises:
                    if ex.exercise_id:
                        self.assertIsNotNone(
                            cat.get_by_id(ex.exercise_id),
                            f"{t.template_id}/{ex.exercise_name}: bad id {ex.exercise_id}",
                        )


if __name__ == "__main__":
    unittest.main()
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/api && .venv/bin/python -m pytest tests/test_coaching_template_library.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'app.services.coaching_template_library'`

- [ ] **Step 3: Write the library module**

Create `apps/api/app/services/coaching_template_library.py`. Encode the dataclasses, the API functions, and the seed. The seed must include the 9 templates. Below is the full module skeleton + the first template fully encoded; encode the remaining 8 the same way using the catalog ids listed in the **Exercise id map** at the end of this task.

```python
# apps/api/app/services/coaching_template_library.py
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Mapping, Optional

from app.data import exercise_catalog as cat

JACOB_CREATOR_ID = "jacob"


@dataclass(frozen=True)
class TemplateExercise:
    slot_index: int
    exercise_name: str
    exercise_id: Optional[str]
    movement_pattern: str
    muscle_groups: tuple[str, ...]
    sets: int
    rep_range: str
    intensity_target: str
    rest_seconds_min: int
    rest_seconds_max: int
    cue: str
    substitution_group: str
    is_required: bool = True
    priority_slot: bool = False


@dataclass(frozen=True)
class TemplateDay:
    day_index: int
    day_name: str
    focus: str
    warmup: str
    exercises: tuple[TemplateExercise, ...]


@dataclass(frozen=True)
class Template:
    template_id: str
    creator_id: str
    name: str
    goal_tags: tuple[str, ...]
    experience_levels: tuple[str, ...]
    days_per_week: int
    length_weeks: int
    session_length_minutes: int
    equipment_required: tuple[str, ...]
    equipment_fallbacks: tuple[str, ...]
    split_type: str
    target_client_description: str
    program_summary: str
    weekly_layout: tuple[str, ...]
    progression_rules: dict
    cardio_rules: dict
    nutrition_pairing: dict
    deload_rules: dict
    coach_notes: tuple[str, ...]
    days: tuple[TemplateDay, ...]


# Shared rule blocks (Jacob's system) -----------------------------------------
_DOUBLE_PROGRESSION = {
    "method": "double_progression",
    "compound_rep_range": "5-9",
    "isolation_rep_range": "8-12",
    "rule": "Add reps each session; when all working sets hit the top of the range "
    "with clean form, add the smallest load and reset to the bottom. Last set to failure.",
    "fixed_order": True,
    "log_every_set": True,
}
_CARDIO_DEFAULT = {
    "steps_per_day": 10000,
    "incline_walk": "30 min, 12.0-12.5 incline, 2.5-3.5 mph, zone 2, AFTER lifting only",
    "never_before_lifting": True,
}
_NUTRITION_BUILD = {"phase": "lean_surplus", "surplus_cal": "100-200", "protein_g_per_lb": "0.8-1.0", "fat_g_per_lb": "0.3-0.5"}
_NUTRITION_RECOMP = {"phase": "maintenance_to_small_deficit", "deficit_cal": "0-300", "protein_g_per_lb": "0.8-1.0", "fat_g_per_lb": "0.3-0.5"}


def _ex(slot, name, eid, pattern, muscles, sets, reps, intensity, rmin, rmax, cue, subgroup, required=True, priority=False) -> TemplateExercise:
    return TemplateExercise(slot, name, eid, pattern, tuple(muscles), sets, reps, intensity, rmin, rmax, cue, subgroup, required, priority)


# --- Template 1: Foundation Hypertrophy (full encode shown) ------------------
_FOUNDATION = Template(
    template_id="foundation_hypertrophy",
    creator_id=JACOB_CREATOR_ID,
    name="Foundation Hypertrophy",
    goal_tags=("build_muscle", "recomp", "restart"),
    experience_levels=("zero_to_three_months", "three_to_twelve_months", "returning_after_layoff"),
    days_per_week=3,
    length_weeks=8,
    session_length_minutes=60,
    equipment_required=("barbell", "dumbbell", "machine", "cable"),
    equipment_fallbacks=("dumbbell", "bodyweight"),
    split_type="full_body",
    target_client_description="Beginners with 0-12 months of consistent lifting.",
    program_summary="Three full-body days, a handful of big movements taken close to failure, progressed weekly.",
    weekly_layout=("Day A: Full body (squat focus)", "Day B: Full body (hinge/press focus)", "Day C: Full body (upper focus)"),
    progression_rules=_DOUBLE_PROGRESSION,
    cardio_rules=_CARDIO_DEFAULT,
    nutrition_pairing=_NUTRITION_BUILD,
    deload_rules={"week": None, "note": "Short 8-week block; deload only if beaten up by week 6, else after week 8."},
    coach_notes=(
        "Intensity is the whole game; the last set to failure is what tells your body to grow.",
        "Recovery builds muscle. Sleep 8 hours. Soreness is not a scoreboard.",
        "Show up three times a week, every week.",
    ),
    days=(
        TemplateDay(0, "Full Body A (Squat Focus)", "squat", "5 min incline walk, 2-3 ramp-up sets on the squat.", (
            _ex(0, "Barbell Back Squat", "back_squat", "squat", ("legs",), 3, "5-9", "last set to failure", 180, 300, "Sit between the hips, drive the whole foot through the floor.", "squat"),
            _ex(1, "Flat Dumbbell Bench Press", "db_bench_press", "horizontal_push", ("chest",), 3, "5-9", "last set to failure", 180, 240, "Lower to mid-chest, press up and slightly together.", "horizontal_push"),
            _ex(2, "Lat Pulldown", "lat_pulldown", "vertical_pull", ("back",), 3, "6-9", "last set 1 RIR", 120, 180, "Straps on, drive elbows down to the upper chest.", "vertical_pull"),
            _ex(3, "Seated Leg Curl", "leg_curl", "knee_flexion", ("legs",), 2, "8-12", "last set to failure", 60, 120, "Control the stretch, squeeze at the bottom.", "hamstring"),
            _ex(4, "Dumbbell Lateral Raise", "lateral_raise", "lateral_raise", ("shoulders",), 2, "10-12", "last set to failure", 60, 90, "Lead with the elbows, no momentum.", "lateral_raise"),
            _ex(5, "Cable Rope Triceps Pushdown", "tricep_pushdown", "elbow_extension", ("arms",), 2, "8-12", "last set to failure", 60, 90, "Full lockout at the bottom.", "triceps"),
        )),
        TemplateDay(1, "Full Body B (Hinge & Press Focus)", "hinge", "5 min incline walk, 2-3 ramp-up sets on the RDL.", (
            _ex(0, "Romanian Deadlift", "romanian_deadlift", "hinge", ("legs", "back"), 3, "6-9", "last set 1 RIR", 180, 300, "Straps on, push hips back, feel the hamstrings.", "hinge"),
            _ex(1, "Incline Dumbbell Press", "incline_db_press", "horizontal_push", ("chest",), 3, "5-9", "last set to failure", 180, 240, "Elbows tucked to bias the upper chest.", "incline_push"),
            _ex(2, "Seated Cable Row", "seated_cable_row", "horizontal_pull", ("back",), 3, "6-9", "last set 1 RIR", 120, 180, "Straps on, pull to the lower ribs, squeeze the mid-back.", "horizontal_pull"),
            _ex(3, "Leg Press", "leg_press", "squat", ("legs",), 2, "8-12", "last set to failure", 120, 180, "Knees track over toes, deep but controlled.", "squat"),
            _ex(4, "Adductor Machine", "hip_adduction", "adduction", ("legs",), 2, "10-12", "last set to failure", 60, 90, "Control the stretch, squeeze the inner thigh closed.", "adductor"),
            _ex(5, "Dumbbell Biceps Curl", "db_curl", "elbow_flexion", ("arms",), 2, "8-12", "last set to failure", 60, 90, "No swinging, full stretch at the bottom.", "biceps"),
        )),
        TemplateDay(2, "Full Body C (Upper Focus)", "upper", "5 min incline walk, 2-3 ramp-up sets on the press.", (
            _ex(0, "Seated Dumbbell Shoulder Press", "db_shoulder_press", "vertical_push", ("shoulders",), 3, "5-9", "last set to failure", 180, 240, "Press straight up and down, full lockout.", "vertical_push"),
            _ex(1, "Hack Squat", "hack_squat", "squat", ("legs",), 3, "6-9", "last set 1 RIR", 180, 240, "Control the descent, drive through mid-foot.", "squat"),
            _ex(2, "Seated Cable Row", "seated_cable_row", "horizontal_pull", ("back",), 3, "6-9", "last set 1 RIR", 120, 180, "Chest tall, pull to the belly, elbows tight.", "horizontal_pull"),
            _ex(3, "Pec Deck", "pec_deck", "fly", ("chest",), 2, "8-12", "last set to failure", 90, 90, "Squeeze the chest hard, control the open.", "fly"),
            _ex(4, "Face Pull", "face_pull", "rear_delt", ("shoulders", "back"), 2, "12-15", "last set to failure", 60, 90, "Pull to the forehead, externally rotate.", "rear_delt"),
            _ex(5, "Cable Rope Triceps Pushdown", "tricep_pushdown", "elbow_extension", ("arms",), 2, "8-12", "last set to failure", 60, 90, "Full elbow lockout every rep.", "triceps"),
        )),
    ),
)

# --- Templates 2-9: encode the same way using the Exercise id map below. -----
# upper_lower_hypertrophy (intermediate, 4 days, full_body=upper/lower, 10 wks, deload wk6)
# push_pull_legs_hypertrophy (intermediate/advanced, 6 days, 10 wks, deload wk6)
# advanced_hypertrophy_specialization (advanced, 5 days, weak_point priority slots, 8 wks, deload wk5)
# home_dumbbell_hypertrophy (intermediate, 4 days, equipment=adjustable_dumbbell+bench, 8 wks)
# minimalist_hypertrophy (intermediate, 3 days, session<=45, 2 sets/exercise, 8 wks)
# body_recomposition (intermediate, 4 days upper/lower, 10 wks, deload wk6, nutrition=recomp)
# powerbuilding (advanced, 5 days, strength_and_size, 75-90 min, 10 wks, deload wk10)
# bodyweight_anywhere (all levels, 4 days upper/lower, bands+bodyweight, 6 wks, deload wk6)

_SEED: tuple[Template, ...] = (
    _FOUNDATION,
    _UPPER_LOWER,
    _PPL,
    _ADV_SPEC,
    _HOME_DB,
    _MINIMALIST,
    _RECOMP,
    _POWERBUILDING,
    _BODYWEIGHT,
)


def seed_jacob_templates() -> tuple[Template, ...]:
    return _SEED


def get_templates() -> tuple[Template, ...]:
    return _SEED


def get_template(template_id: str) -> Optional[Template]:
    for t in _SEED:
        if t.template_id == template_id:
            return t
    return None


def list_templates_for_creator(creator_id: str) -> tuple[Template, ...]:
    return tuple(t for t in _SEED if t.creator_id == creator_id)


def normalize_template(raw: Mapping[str, Any]) -> Template:
    def _days(rows):
        out = []
        for d in rows or []:
            exs = tuple(
                _ex(
                    e.get("slot_index", i), e["exercise_name"], e.get("exercise_id"),
                    e.get("movement_pattern", ""), tuple(e.get("muscle_groups", ())),
                    int(e.get("sets", 3)), str(e.get("rep_range", "8-12")),
                    e.get("intensity_target", "last set to failure"),
                    int(e.get("rest_seconds_min", 60)), int(e.get("rest_seconds_max", 120)),
                    e.get("cue", ""), e.get("substitution_group", ""),
                    bool(e.get("is_required", True)), bool(e.get("priority_slot", False)),
                )
                for i, e in enumerate(d.get("exercises", []))
            )
            out.append(TemplateDay(int(d.get("day_index", 0)), d.get("day_name", ""), d.get("focus", ""), d.get("warmup", ""), exs))
        return tuple(out)

    return Template(
        template_id=raw["template_id"], creator_id=raw.get("creator_id", JACOB_CREATOR_ID),
        name=raw.get("name", raw["template_id"]), goal_tags=tuple(raw.get("goal_tags", ())),
        experience_levels=tuple(raw.get("experience_levels", ())), days_per_week=int(raw.get("days_per_week", 3)),
        length_weeks=int(raw.get("length_weeks", 8)), session_length_minutes=int(raw.get("session_length_minutes", 60)),
        equipment_required=tuple(raw.get("equipment_required", ())), equipment_fallbacks=tuple(raw.get("equipment_fallbacks", ())),
        split_type=raw.get("split_type", "full_body"), target_client_description=raw.get("target_client_description", ""),
        program_summary=raw.get("program_summary", ""), weekly_layout=tuple(raw.get("weekly_layout", ())),
        progression_rules=dict(raw.get("progression_rules", {})), cardio_rules=dict(raw.get("cardio_rules", {})),
        nutrition_pairing=dict(raw.get("nutrition_pairing", {})), deload_rules=dict(raw.get("deload_rules", {})),
        coach_notes=tuple(raw.get("coach_notes", ())), days=_days(raw.get("days")),
    )


def validate_template_against_exercise_catalog(template: Template) -> list[str]:
    warnings: list[str] = []
    for day in template.days:
        for ex in day.exercises:
            entry = None
            if ex.exercise_id:
                entry = cat.get_by_id(ex.exercise_id)
            if entry is None:
                match = cat.match_exercise(ex.exercise_name)
                entry = match.entry if match is not None else None
            if entry is None:
                warnings.append(
                    f"{template.template_id}/{day.day_name}: '{ex.exercise_name}' "
                    f"did not resolve to a catalog exercise"
                )
    return warnings
```

**Exercise id map** (Jacob name → catalog id; use `exercise_id=None` for the few with no catalog match so they surface as warnings, which is acceptable per the spec):

| Jacob movement | catalog id |
|---|---|
| Barbell Back Squat | `back_squat` |
| Front Squat | `front_squat` |
| Hack Squat | `hack_squat` |
| Leg Press | `leg_press` |
| Goblet / Heel-Elevated DB Squat | `goblet_squat` |
| Bulgarian Split Squat | `bulgarian_split_squat` |
| Walking/Reverse Lunge | `walking_lunge` |
| Step-Up | `step_up` |
| Romanian Deadlift / Stiff-Leg Deadlift / Single-Leg RDL | `romanian_deadlift` |
| Conventional Deadlift | `deadlift` |
| Hip Thrust | `hip_thrust` |
| Back Extension / Good Morning | `back_extension` |
| Nordic Curl | `nordic_curl` |
| Seated/Lying Leg Curl | `leg_curl` |
| Leg Extension | `leg_extension` |
| Adductor Machine | `hip_adduction` |
| Hip Abduction Machine | `hip_abduction` |
| Standing/Seated Calf Raise | `calf_raise` |
| Barbell Bench Press / Flat Barbell Press | `bb_bench_press` |
| Flat Dumbbell Bench Press | `db_bench_press` |
| Incline Barbell Press | `incline_bb_press` |
| Incline Dumbbell Press | `incline_db_press` |
| Machine Chest Press | `machine_chest_press` |
| Pec Deck / Seated Machine Flye | `pec_deck` |
| Cable Fly | `cable_fly` |
| Dumbbell Fly | `db_fly` |
| Push-Up | `push_up` |
| Chest Dip | `chest_dip` |
| Overhead Press (barbell) | `overhead_press` |
| Seated/Standing Dumbbell Shoulder Press | `db_shoulder_press` |
| Machine Shoulder Press | `machine_shoulder_press` |
| Dumbbell/Seated Lateral Raise | `lateral_raise` |
| Cable Lateral Raise | `cable_lateral_raise` |
| Reverse Pec Deck / Rear Delt Fly | `rear_delt_fly` |
| Lat Pulldown | `lat_pulldown` |
| Weighted Pull-Up / Pull-Up | `pull_up` |
| Chin-Up | `chin_up` |
| Seated Cable Row / Chest-Supported Row | `seated_cable_row` |
| Bent-Over / Barbell Row | `bent_over_row` |
| T-Bar Row | `t_bar_row` |
| Single-Arm Dumbbell Row | `db_row` |
| Face Pull | `face_pull` |
| Barbell Shrug | `barbell_shrug` |
| Dumbbell/Incline Dumbbell Curl | `db_curl` |
| Barbell / EZ-Bar Curl | `barbell_curl` |
| Hammer Curl | `hammer_curl` |
| Cable Curl | `cable_curl` |
| Preacher Curl | `preacher_curl` |
| Cable Rope Triceps Pushdown | `tricep_pushdown` |
| Overhead Cable/DB Triceps Extension | `overhead_tricep_extension` |
| Skull Crusher | `skull_crusher` |
| Close-Grip Bench | `close_grip_bench` |
| Triceps/Bench Dip | `tricep_dip` |
| Hanging Leg Raise | `hanging_leg_raise` |
| Plank / Dead Bug (core) | `plank` |
| Cable Glute Kickback | `None` (warns — acceptable) |

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/api && .venv/bin/python -m pytest tests/test_coaching_template_library.py -v`
Expected: PASS (6 tests). If `test_core_exercises_resolve_to_catalog` fails, the named staple has the wrong id — fix the seed id from the map.

- [ ] **Step 5: Commit**

```bash
git add apps/api/app/services/coaching_template_library.py apps/api/tests/test_coaching_template_library.py
git commit -m "feat(coaching): add structured Jacob template library + catalog validation"
```

---

### Task 2: ClientTrainingProfile parser

**Files:**
- Create: `apps/api/app/services/client_training_profile.py`
- Test: `apps/api/tests/test_client_training_profile.py`

**Interfaces:**
- Consumes: the job `input_snapshot` dict (`intake`, `profile`, `activity`, `lifts`) as built by `coaching_plan_delivery.build_context_snapshot`.
- Produces:
  - `@dataclass ClientTrainingProfile` with fields: `goal:str, experience_level:str, days_per_week:int, available_days:tuple[int,...], session_length:str, equipment:tuple[str,...], recent_consistency:str, weak_points:tuple[str,...], pain_flags:tuple[str,...], pain_notes:str, exercises_to_avoid:tuple[str,...], intensity_comfort:str, recovery:dict, cardio_preference:str, current_steps:str, nutrition_phase:str, tracking_willingness:tuple[str,...], body_data:dict, current_lifts:dict, program_commitment:str, sport_context:Optional[str], needs_human_review:bool`
  - `build_client_training_profile(snapshot: Mapping[str, Any]) -> ClientTrainingProfile`
  - `normalize_legacy_intake_to_training_profile(intake: Mapping[str, Any], profile: Mapping[str, Any]) -> ClientTrainingProfile`
  - `validate_client_training_profile(p: ClientTrainingProfile) -> list[str]`
  - `PAIN_KEYWORDS: dict[str, tuple[str, ...]]` mapping flag → keywords (`shoulder, elbow, wrist, lower_back, hip, knee, ankle, neck`)

- [ ] **Step 1: Write the failing test**

```python
# apps/api/tests/test_client_training_profile.py
from __future__ import annotations

import unittest

from app.services import client_training_profile as ctp


def _legacy_snapshot(**overrides):
    snap = {
        "intake": {
            "primary_goal": "build_muscle",
            "experience_level": "beginner",
            "training_days": [0, 2, 4],
            "time_per_session": 60,
            "equipment": ["barbell", "dumbbells", "machines", "cables"],
            "injuries": "overhead pressing bothers my left shoulder",
            "extra": {},
        },
        "profile": {"age": 30, "height_inches": 70, "current_weight_lbs": 180,
                     "days_per_week": 3, "experience_level": "beginner"},
        "activity": {"completed_workouts_last_28_days": 8},
        "lifts": [{"exercise_name": "Barbell Bench Press", "weight_lbs": 135, "reps": 8}],
    }
    snap["intake"].update(overrides.get("intake", {}))
    return snap


class ClientTrainingProfileTests(unittest.TestCase):
    def test_builds_from_legacy_snapshot(self):
        p = ctp.build_client_training_profile(_legacy_snapshot())
        self.assertEqual(p.goal, "build_muscle")
        self.assertEqual(p.days_per_week, 3)
        self.assertEqual(p.available_days, (0, 2, 4))
        self.assertEqual(p.session_length, "sixty_to_75")
        self.assertIn("barbell", p.equipment)

    def test_pain_flags_derived_from_injuries_text(self):
        p = ctp.build_client_training_profile(_legacy_snapshot())
        self.assertIn("shoulder", p.pain_flags)
        self.assertNotIn("knee", p.pain_flags)
        self.assertTrue(p.pain_notes)

    def test_empty_intake_does_not_crash(self):
        p = ctp.build_client_training_profile({})
        self.assertTrue(p.goal)            # safe default
        self.assertGreaterEqual(p.days_per_week, 1)
        self.assertEqual(p.pain_flags, tuple())

    def test_consistency_buckets(self):
        p = ctp.build_client_training_profile(_legacy_snapshot(intake={}))
        self.assertEqual(p.recent_consistency, "five_plus_per_week")
        low = _legacy_snapshot()
        low["activity"]["completed_workouts_last_28_days"] = 2
        self.assertEqual(
            ctp.build_client_training_profile(low).recent_consistency,
            "inconsistent_restart",
        )

    def test_new_fields_from_extra(self):
        snap = _legacy_snapshot()
        snap["intake"]["extra"] = {
            "weak_points": ["glutes", "arms"],
            "avoid_exercises": ["overhead_press"],
            "intensity_comfort": "trains_one_to_two_rir",
            "nutrition_phase": "fat_loss_deficit",
        }
        p = ctp.build_client_training_profile(snap)
        self.assertEqual(p.weak_points, ("glutes", "arms"))
        self.assertIn("overhead_press", p.exercises_to_avoid)
        self.assertEqual(p.intensity_comfort, "trains_one_to_two_rir")
        self.assertEqual(p.nutrition_phase, "fat_loss_deficit")

    def test_validate_returns_list(self):
        p = ctp.build_client_training_profile(_legacy_snapshot())
        self.assertIsInstance(ctp.validate_client_training_profile(p), list)


if __name__ == "__main__":
    unittest.main()
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/api && .venv/bin/python -m pytest tests/test_client_training_profile.py -v`
Expected: FAIL with `ModuleNotFoundError`.

- [ ] **Step 3: Write the parser**

Create `apps/api/app/services/client_training_profile.py`:

```python
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Mapping, Optional

# Canonical enum values (see spec). Inputs are normalized to these.
_GOALS = {
    "build_muscle", "lose_fat_keep_muscle", "recomp", "get_stronger",
    "strength_and_size", "athletic_performance", "weak_point",
    "limited_time", "home_training",
}
_GOAL_ALIASES = {
    "muscle": "build_muscle", "build": "build_muscle", "hypertrophy": "build_muscle",
    "fat_loss": "lose_fat_keep_muscle", "lose_fat": "lose_fat_keep_muscle", "cut": "lose_fat_keep_muscle",
    "strength": "get_stronger", "recomposition": "recomp",
}
_EXPERIENCE_ALIASES = {
    "beginner": "three_to_twelve_months", "new": "zero_to_three_months",
    "intermediate": "one_to_three_years", "advanced": "three_plus_years",
    "some experience": "one_to_three_years", "very experienced": "three_plus_years",
    "new to training": "zero_to_three_months",
}
_EXPERIENCE_VALUES = {
    "zero_to_three_months", "three_to_twelve_months", "one_to_three_years",
    "three_plus_years", "returning_after_layoff",
}
PAIN_KEYWORDS: dict[str, tuple[str, ...]] = {
    "shoulder": ("shoulder", "rotator", "delt"),
    "elbow": ("elbow", "tricep tendon"),
    "wrist": ("wrist",),
    "lower_back": ("lower back", "low back", "lumbar", "back pain", "herniat", "sciatic"),
    "hip": ("hip",),
    "knee": ("knee", "patella", "acl", "meniscus"),
    "ankle": ("ankle", "achilles"),
    "neck": ("neck", "cervical"),
}


@dataclass
class ClientTrainingProfile:
    goal: str = "build_muscle"
    experience_level: str = "three_to_twelve_months"
    days_per_week: int = 3
    available_days: tuple[int, ...] = ()
    session_length: str = "sixty_to_75"
    equipment: tuple[str, ...] = ()
    recent_consistency: str = "three_to_four_per_week"
    weak_points: tuple[str, ...] = ()
    pain_flags: tuple[str, ...] = ()
    pain_notes: str = ""
    exercises_to_avoid: tuple[str, ...] = ()
    intensity_comfort: str = "can_push_with_guidance"
    recovery: dict = field(default_factory=dict)
    cardio_preference: str = "ten_k_steps_only"
    current_steps: str = "unknown"
    nutrition_phase: str = "not_sure"
    tracking_willingness: tuple[str, ...] = ()
    body_data: dict = field(default_factory=dict)
    current_lifts: dict = field(default_factory=dict)
    program_commitment: str = "ongoing_coaching"
    sport_context: Optional[str] = None
    needs_human_review: bool = False


def _norm(v: object) -> str:
    return str(v or "").strip().lower()


def _normalize_goal(raw: object) -> str:
    s = _norm(raw)
    if s in _GOALS:
        return s
    return _GOAL_ALIASES.get(s, "build_muscle")


def _normalize_experience(raw: object) -> str:
    s = _norm(raw)
    if s in _EXPERIENCE_VALUES:
        return s
    return _EXPERIENCE_ALIASES.get(s, "three_to_twelve_months")


def _clean_day_indices(value: object) -> tuple[int, ...]:
    slugs = {"mon": 0, "tue": 1, "wed": 2, "thu": 3, "fri": 4, "sat": 5, "sun": 6}
    out: list[int] = []
    if isinstance(value, (list, tuple)):
        for item in value:
            if isinstance(item, bool):
                continue
            if isinstance(item, int) and 0 <= item <= 6:
                out.append(item)
            else:
                key = _norm(item)[:3]
                if key in slugs:
                    out.append(slugs[key])
    # dedupe preserving order
    seen: set[int] = set()
    return tuple(d for d in out if not (d in seen or seen.add(d)))


def _session_bucket(minutes: object) -> str:
    try:
        m = int(minutes)
    except (TypeError, ValueError):
        return "no_preference"
    if m < 45:
        return "under_45"
    if m <= 60:
        return "fortyfive_to_60"
    if m <= 75:
        return "sixty_to_75"
    return "seventyfive_to_90"


def _consistency_bucket(completed_28d: object) -> str:
    try:
        n = int(completed_28d)
    except (TypeError, ValueError):
        n = 0
    if n <= 3:
        return "inconsistent_restart"
    if n <= 8:
        return "one_to_two_per_week"
    if n <= 16:
        return "three_to_four_per_week"
    return "five_plus_per_week"


def _pain_from_text(text: str) -> tuple[tuple[str, ...], str]:
    low = _norm(text)
    if not low:
        return tuple(), ""
    flags = [flag for flag, kws in PAIN_KEYWORDS.items() if any(k in low for k in kws)]
    return tuple(flags), str(text).strip()


def normalize_legacy_intake_to_training_profile(
    intake: Mapping[str, Any], profile: Mapping[str, Any]
) -> ClientTrainingProfile:
    extra = intake.get("extra") if isinstance(intake.get("extra"), dict) else {}
    days = _clean_day_indices(intake.get("training_days")) or _clean_day_indices(profile.get("training_days"))
    try:
        dpw = int(profile.get("days_per_week") or 0)
    except (TypeError, ValueError):
        dpw = 0
    days_per_week = len(days) or (dpw if dpw else 3)
    pain_flags, pain_notes = _pain_from_text(str(intake.get("injuries") or ""))

    return ClientTrainingProfile(
        goal=_normalize_goal(intake.get("primary_goal")),
        experience_level=_normalize_experience(intake.get("experience_level") or profile.get("experience_level")),
        days_per_week=max(1, min(6, days_per_week)),
        available_days=days,
        session_length=_session_bucket(intake.get("time_per_session")),
        equipment=tuple(_norm(e) for e in (intake.get("equipment") or profile.get("available_equipment") or []) if _norm(e)),
        recent_consistency="three_to_four_per_week",
        weak_points=tuple(_norm(w) for w in extra.get("weak_points", []) if _norm(w)),
        pain_flags=pain_flags,
        pain_notes=pain_notes,
        exercises_to_avoid=tuple(_norm(a) for a in extra.get("avoid_exercises", []) if _norm(a)),
        intensity_comfort=_norm(extra.get("intensity_comfort")) or "can_push_with_guidance",
        recovery=dict(extra.get("recovery") or {}),
        cardio_preference=_norm(extra.get("cardio_preference")) or "ten_k_steps_only",
        current_steps=_norm(extra.get("current_steps")) or "unknown",
        nutrition_phase=_norm(extra.get("nutrition_phase")) or _norm(intake.get("nutrition_support")) or "not_sure",
        tracking_willingness=tuple(_norm(t) for t in extra.get("tracking_willingness", []) if _norm(t)),
        body_data={
            "height_inches": profile.get("height_inches"),
            "weight_lbs": profile.get("current_weight_lbs") or profile.get("onboarding_weight_lbs"),
            "age": profile.get("age"),
            "sex": profile.get("sex"),
        },
        current_lifts={},
        program_commitment=_norm(extra.get("program_commitment")) or "ongoing_coaching",
        sport_context=_norm(extra.get("sport_context")) or None,
    )


def build_client_training_profile(snapshot: Mapping[str, Any]) -> ClientTrainingProfile:
    intake = snapshot.get("intake") if isinstance(snapshot.get("intake"), dict) else {}
    profile = snapshot.get("profile") if isinstance(snapshot.get("profile"), dict) else {}
    activity = snapshot.get("activity") if isinstance(snapshot.get("activity"), dict) else {}
    lifts = snapshot.get("lifts") if isinstance(snapshot.get("lifts"), list) else []

    p = normalize_legacy_intake_to_training_profile(intake, profile)
    p.recent_consistency = _consistency_bucket(activity.get("completed_workouts_last_28_days"))

    lift_map: dict[str, Any] = {}
    for row in lifts:
        if isinstance(row, Mapping) and row.get("exercise_name"):
            lift_map.setdefault(_norm(row["exercise_name"]), row.get("weight_lbs"))
    p.current_lifts = lift_map

    # Severe combination → human review (spec §6).
    if p.pain_flags and len(p.exercises_to_avoid) >= 2 and p.intensity_comfort in {"does_not_know_failure", ""}:
        p.needs_human_review = True
    return p


def validate_client_training_profile(p: ClientTrainingProfile) -> list[str]:
    issues: list[str] = []
    if p.goal not in _GOALS:
        issues.append(f"unknown goal: {p.goal}")
    if not 1 <= p.days_per_week <= 6:
        issues.append(f"days_per_week out of range: {p.days_per_week}")
    return issues
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/api && .venv/bin/python -m pytest tests/test_client_training_profile.py -v`
Expected: PASS (6 tests).

- [ ] **Step 5: Commit**

```bash
git add apps/api/app/services/client_training_profile.py apps/api/tests/test_client_training_profile.py
git commit -m "feat(coaching): add ClientTrainingProfile parser from intake snapshot"
```

---

### Task 3: Deterministic template matcher

**Files:**
- Create: `apps/api/app/services/coaching_template_matcher.py`
- Test: `apps/api/tests/test_coaching_template_matcher.py`

**Interfaces:**
- Consumes: `client_training_profile.ClientTrainingProfile`, `coaching_template_library` (`get_templates`, `Template`, `JACOB_CREATOR_ID`).
- Produces:
  - `@dataclass TemplateMatch(template_id:str, template_name:str, score:int, reasons:list[str], warnings:list[str], required_adaptations:list[str])`
  - `match_template(client_profile, templates=None, creator_id="jacob") -> TemplateMatch` (templates defaults to `list_templates_for_creator(creator_id)`)

- [ ] **Step 1: Write the failing test**

```python
# apps/api/tests/test_coaching_template_matcher.py
from __future__ import annotations

import unittest

from app.services import coaching_template_matcher as matcher
from app.services.client_training_profile import ClientTrainingProfile as P


def _p(**kw):
    base = dict(goal="build_muscle", experience_level="three_to_twelve_months",
                days_per_week=3, equipment=("barbell", "dumbbell", "machine", "cable"),
                session_length="sixty_to_75", recent_consistency="three_to_four_per_week",
                recovery={"sleep": "seven_to_8", "stress": "low"})
    base.update(kw)
    return P(**base)


class MatcherTests(unittest.TestCase):
    def test_beginner_3day_fullgym_build(self):
        m = matcher.match_template(_p())
        self.assertEqual(m.template_id, "foundation_hypertrophy")

    def test_intermediate_4day_fullgym(self):
        m = matcher.match_template(_p(experience_level="one_to_three_years", days_per_week=4))
        self.assertEqual(m.template_id, "upper_lower_hypertrophy")

    def test_advanced_6day_good_recovery_ppl(self):
        m = matcher.match_template(_p(experience_level="three_plus_years", days_per_week=6,
                                      recent_consistency="five_plus_per_week"))
        self.assertEqual(m.template_id, "push_pull_legs_hypertrophy")

    def test_home_dumbbells(self):
        m = matcher.match_template(_p(equipment=("adjustable_dumbbells", "bench"), days_per_week=4))
        self.assertEqual(m.template_id, "home_dumbbell_hypertrophy")

    def test_under_45_minimalist(self):
        m = matcher.match_template(_p(session_length="under_45"))
        self.assertEqual(m.template_id, "minimalist_hypertrophy")

    def test_weak_point_advanced_specialization(self):
        m = matcher.match_template(_p(goal="weak_point", experience_level="three_plus_years",
                                      days_per_week=5, weak_points=("back",)))
        self.assertEqual(m.template_id, "advanced_hypertrophy_specialization")

    def test_low_consistency_penalizes_6day(self):
        m = matcher.match_template(_p(experience_level="three_plus_years", days_per_week=6,
                                      recent_consistency="inconsistent_restart"))
        self.assertNotEqual(m.template_id, "push_pull_legs_hypertrophy")
        self.assertTrue(any("consistency" in w.lower() or "frequency" in w.lower()
                            for w in m.warnings + m.required_adaptations))

    def test_bodyweight_only(self):
        m = matcher.match_template(_p(equipment=("bodyweight_only", "bands"), days_per_week=4))
        self.assertEqual(m.template_id, "bodyweight_anywhere")

    def test_poor_recovery_adds_adaptation(self):
        m = matcher.match_template(_p(experience_level="three_plus_years", days_per_week=6,
                                      recent_consistency="five_plus_per_week",
                                      recovery={"sleep": "under_5", "stress": "high"}))
        self.assertTrue(m.required_adaptations)

    def test_match_has_reasons(self):
        m = matcher.match_template(_p())
        self.assertTrue(m.reasons)


if __name__ == "__main__":
    unittest.main()
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/api && .venv/bin/python -m pytest tests/test_coaching_template_matcher.py -v`
Expected: FAIL with `ModuleNotFoundError`.

- [ ] **Step 3: Write the matcher**

Create `apps/api/app/services/coaching_template_matcher.py`. Implement transparent additive scoring + the hard rules from the spec (§5, §10). Equipment buckets: `full_gym` ≡ has barbell/machine/cable; `home` ≡ adjustable_dumbbells/home_gym and not full; `bodyweight` ≡ bodyweight_only/bands and no dumbbell/bench/full.

```python
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Optional, Sequence

from app.services import coaching_template_library as lib
from app.services.client_training_profile import ClientTrainingProfile


@dataclass
class TemplateMatch:
    template_id: str
    template_name: str
    score: int
    reasons: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    required_adaptations: list[str] = field(default_factory=list)


_FULL_GYM_TOKENS = {"full_commercial_gym", "full_gym", "barbell", "machine", "machines", "cable", "cables", "squat_rack"}
_HOME_TOKENS = {"adjustable_dumbbells", "home_gym"}
_BODYWEIGHT_TOKENS = {"bodyweight_only", "bands"}
_ADVANCED = {"one_to_three_years", "three_plus_years"}
_BEGINNER = {"zero_to_three_months", "three_to_twelve_months", "returning_after_layoff"}
_POOR_CONSISTENCY = {"zero_per_week", "one_to_two_per_week", "inconsistent_restart"}


def _equipment_class(equipment: Sequence[str]) -> str:
    e = set(equipment)
    has_full = bool(e & _FULL_GYM_TOKENS) or "dumbbells" in e and {"machine", "machines", "barbell"} & e
    if e & _FULL_GYM_TOKENS:
        return "full_gym"
    if e & _HOME_TOKENS or ("dumbbells" in e and "bench" in e and not (e & _FULL_GYM_TOKENS)):
        return "home"
    if e & _BODYWEIGHT_TOKENS and not (e & {"dumbbells", "adjustable_dumbbells", "bench"} | _FULL_GYM_TOKENS):
        return "bodyweight"
    return "full_gym"  # safe default


def _poor_recovery(recovery: dict) -> bool:
    sleep = str(recovery.get("sleep") or "")
    stress = str(recovery.get("stress") or "")
    soreness = str(recovery.get("soreness") or "")
    return sleep == "under_5" or stress == "high" or soreness == "soreness_affects_workouts"


def match_template(
    client_profile: ClientTrainingProfile,
    templates: Optional[Sequence[lib.Template]] = None,
    creator_id: str = lib.JACOB_CREATOR_ID,
) -> TemplateMatch:
    pool = list(templates if templates is not None else lib.list_templates_for_creator(creator_id))
    eq_class = _equipment_class(client_profile.equipment)
    poor_recovery = _poor_recovery(client_profile.recovery)
    poor_consistency = client_profile.recent_consistency in _POOR_CONSISTENCY

    scored: list[TemplateMatch] = []
    for t in pool:
        score = 0
        reasons: list[str] = []
        warnings: list[str] = []
        adaptations: list[str] = []

        # Goal (+40)
        if client_profile.goal in t.goal_tags:
            score += 40
            reasons.append(f"Goal '{client_profile.goal}' matches this program.")

        # Days/week (+30 exact, +12 within 1)
        if t.days_per_week == client_profile.days_per_week:
            score += 30
            reasons.append(f"{t.days_per_week} days/week matches your schedule.")
        elif abs(t.days_per_week - client_profile.days_per_week) == 1:
            score += 12

        # Equipment (+25)
        t_class = _template_equipment_class(t)
        if t_class == eq_class:
            score += 25
            reasons.append("Equipment matches your setup.")
        elif eq_class == "full_gym":
            score += 10  # full gym can run anything

        # Experience (+20)
        if client_profile.experience_level in t.experience_levels:
            score += 20
            reasons.append("Built for your experience level.")

        # Session length (+10) / under_45 strong route to minimalist
        if client_profile.session_length == "under_45" and t.template_id == "minimalist_hypertrophy":
            score += 30
            reasons.append("Under-45-minute sessions route to the minimalist plan.")
        elif client_profile.session_length == "under_45" and t.session_length_minutes >= 70:
            score -= 20
            warnings.append("This template's sessions are longer than your time budget.")
        elif t.session_length_minutes <= 60 and client_profile.session_length in {"under_45", "fortyfive_to_60"}:
            score += 10

        # Weak point (+10)
        if client_profile.goal == "weak_point" and "weak_point" in t.goal_tags:
            score += 15
            reasons.append("Specialization program fills your weak-point priority slots.")

        # Beginner guardrails
        if client_profile.experience_level in _BEGINNER and t.template_id in {
            "advanced_hypertrophy_specialization", "push_pull_legs_hypertrophy", "powerbuilding"
        }:
            score -= 35
            warnings.append("This advanced/high-frequency program is not recommended for your experience level.")

        # 6-day vs poor consistency/recovery (-30)
        if t.days_per_week >= 6 and (poor_consistency or poor_recovery):
            score -= 30
            if poor_consistency:
                warnings.append("Penalized 6-day plan: recent consistency is low; prefer 3-4 days.")
            if poor_recovery:
                adaptations.append("Poor recovery: reduce accessory volume/intensity or coach review.")

        # Poor recovery on any high-frequency (5+) template
        if poor_recovery and t.days_per_week >= 5:
            adaptations.append("Poor recovery: drop one accessory set and avoid the highest frequency.")

        scored.append(TemplateMatch(t.template_id, t.name, score, reasons, warnings, adaptations))

    scored.sort(key=lambda m: m.score, reverse=True)
    best = scored[0] if scored else TemplateMatch("", "", -999, [], ["no templates available"], [])
    if best.score < 20:
        best.warnings.append("No strong template match; using safest conservative option, flag for coach review.")
    return best


def _template_equipment_class(t: lib.Template) -> str:
    req = set(t.equipment_required)
    if {"barbell", "machine", "cable"} & req:
        return "full_gym"
    if "adjustable_dumbbell" in req or "adjustable_dumbbells" in req or t.template_id == "home_dumbbell_hypertrophy":
        return "home"
    if t.split_type == "bodyweight" or t.template_id == "bodyweight_anywhere":
        return "bodyweight"
    return "full_gym"
```

> **Tuning note:** the scoring weights above are calibrated so the Task-3 tests pass given the Task-1 seed metadata (`goal_tags`, `experience_levels`, `days_per_week`, `equipment_required`). If a test routes to the wrong template, adjust the seed's tags first (preferred), then the weights — do not special-case template ids in the matcher beyond the explicit guardrails the spec lists.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/api && .venv/bin/python -m pytest tests/test_coaching_template_matcher.py -v`
Expected: PASS (10 tests). If `test_under_45_minimalist` or `test_home_dumbbells` fail, confirm the seed's `experience_levels`/`goal_tags`/`equipment_required` for those templates match the test profiles.

- [ ] **Step 5: Commit**

```bash
git add apps/api/app/services/coaching_template_matcher.py apps/api/tests/test_coaching_template_matcher.py
git commit -m "feat(coaching): add deterministic Jacob template matcher"
```

---

### Task 4: Deterministic template adapter

**Files:**
- Create: `apps/api/app/services/coaching_template_adapter.py`
- Test: `apps/api/tests/test_coaching_template_adapter.py`

**Interfaces:**
- Consumes: `coaching_template_library.Template`, `client_training_profile.ClientTrainingProfile`, `app.data.exercise_catalog`.
- Produces:
  - `@dataclass AdaptedProgramDraft(name:str, description:str, weeks:list[dict], scheduled_workouts:list[dict], sessions_per_week:int, time_per_session:int, equipment:Optional[str], metadata:dict, warnings:list[str], adaptation_summary:list[str])`
  - `adapt_template_to_client(template, client_profile, recent_logs=None, checkins=None) -> AdaptedProgramDraft`
  - `to_program_payload(draft) -> dict` (returns exactly the keys `build_ten_week_program` returns: `name, description, weeks, scheduled_workouts, sessions_per_week, time_per_session, equipment, metadata`)
  - `SUBSTITUTIONS: dict[str, dict[str, list[str]]]` (pain_flag → substitution_group → ordered candidate catalog ids)
- The adapter MUST resolve every exercise via `cat.get_by_id` (then `cat.match_exercise`); unresolved → keep the name, add a warning, set `exercise_id=None`.
- `scheduled_workouts[i].exercises` is a list of dicts `{name, exercise_id, sets, reps, rest_sec, notes}` (structured — `_scheduled_workout_plan` is upgraded in Task 5 to consume this). Item-level `sets`/`reps` = the day's first (primary) exercise prescription for legacy meta display.

- [ ] **Step 1: Write the failing test**

```python
# apps/api/tests/test_coaching_template_adapter.py
from __future__ import annotations

import unittest

from app.services import coaching_template_adapter as adapter
from app.services import coaching_template_library as lib
from app.services.client_training_profile import ClientTrainingProfile as P
from app.data import exercise_catalog as cat


def _p(**kw):
    base = dict(goal="build_muscle", experience_level="three_to_twelve_months",
                days_per_week=3, available_days=(0, 2, 4),
                equipment=("barbell", "dumbbell", "machine", "cable"),
                session_length="sixty_to_75")
    base.update(kw)
    return P(**base)


class AdapterTests(unittest.TestCase):
    def setUp(self):
        self.template = lib.get_template("foundation_hypertrophy")

    def test_output_shape_matches_legacy_contract(self):
        draft = adapter.adapt_template_to_client(self.template, _p())
        payload = adapter.to_program_payload(draft)
        for key in ("name", "description", "weeks", "scheduled_workouts",
                    "sessions_per_week", "time_per_session", "equipment", "metadata"):
            self.assertIn(key, payload)
        item = payload["scheduled_workouts"][0]
        for key in ("week", "day", "weekday", "label", "muscles", "sets", "reps", "duration", "exercises", "note"):
            self.assertIn(key, item)

    def test_weeks_count_matches_template_length(self):
        draft = adapter.adapt_template_to_client(self.template, _p())
        self.assertEqual(len(draft.weeks), self.template.length_weeks)

    def test_all_exercises_resolve_or_warn(self):
        draft = adapter.adapt_template_to_client(self.template, _p())
        for w in draft.weeks:
            for wo in w["workouts"]:
                for ex in wo["exercises"]:
                    if ex.get("exercise_id"):
                        self.assertIsNotNone(cat.get_by_id(ex["exercise_id"]))

    def test_shoulder_pain_swaps_overhead_press(self):
        draft = adapter.adapt_template_to_client(self.template, _p(pain_flags=("shoulder",)))
        names = [ex["name"].lower() for w in draft.weeks for wo in w["workouts"] for ex in wo["exercises"]]
        # Overhead/barbell pressing should be swapped to a shoulder-friendly variant.
        self.assertFalse(any("overhead press" == n for n in names))
        self.assertTrue(any("substituted" in s.lower() and "shoulder" in s.lower()
                            for s in draft.adaptation_summary))

    def test_lower_back_pain_swaps_hinge_and_squat(self):
        draft = adapter.adapt_template_to_client(self.template, _p(pain_flags=("lower_back",)))
        names = [ex["name"].lower() for w in draft.weeks for wo in w["workouts"] for ex in wo["exercises"]]
        self.assertFalse(any("romanian deadlift" in n for n in names))
        self.assertFalse(any("barbell back squat" in n for n in names))

    def test_avoid_exercise_substituted(self):
        draft = adapter.adapt_template_to_client(self.template, _p(exercises_to_avoid=("barbell_squat",)))
        names = [ex["name"].lower() for w in draft.weeks for wo in w["workouts"] for ex in wo["exercises"]]
        self.assertFalse(any("barbell back squat" in n for n in names))

    def test_no_machines_substitutes_machine_movements(self):
        draft = adapter.adapt_template_to_client(
            self.template, _p(equipment=("barbell", "dumbbell")))
        # Adductor machine / leg press should be swapped or warned, never left as machine-only.
        self.assertTrue(draft.warnings or draft.adaptation_summary)

    def test_deload_week_present_when_template_has_one(self):
        ul = lib.get_template("upper_lower_hypertrophy")
        draft = adapter.adapt_template_to_client(ul, _p(experience_level="one_to_three_years", days_per_week=4))
        labels = [w["label"].lower() for w in draft.weeks]
        self.assertTrue(any("deload" in l for l in labels))

    def test_under_45_caps_exercises(self):
        draft = adapter.adapt_template_to_client(self.template, _p(session_length="under_45"))
        for w in draft.weeks:
            for wo in w["workouts"]:
                self.assertLessEqual(len(wo["exercises"]), 5)


if __name__ == "__main__":
    unittest.main()
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/api && .venv/bin/python -m pytest tests/test_coaching_template_adapter.py -v`
Expected: FAIL with `ModuleNotFoundError`.

- [ ] **Step 3: Write the adapter**

Create `apps/api/app/services/coaching_template_adapter.py`. Use the existing per-week progression cadence (mirror `_week_style`: weeks build, deload on `template.deload_rules["week"]`). Resolve substitutions against the catalog. Expand `template.days` across `template.length_weeks` and place across `client_profile.available_days`.

```python
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Mapping, Optional, Sequence

from app.data import exercise_catalog as cat
from app.services import coaching_template_library as lib
from app.services.client_training_profile import ClientTrainingProfile

# pain_flag -> substitution_group -> ordered candidate catalog ids (first resolvable wins)
SUBSTITUTIONS: dict[str, dict[str, list[str]]] = {
    "shoulder": {
        "vertical_push": ["machine_shoulder_press", "lateral_raise"],
        "horizontal_push": ["machine_chest_press", "db_bench_press"],
        "incline_push": ["machine_chest_press", "incline_db_press"],
        "triceps": ["tricep_pushdown"],
    },
    "lower_back": {
        "hinge": ["leg_curl", "back_extension", "hip_thrust"],
        "squat": ["leg_press", "hack_squat", "goblet_squat"],
        "horizontal_pull": ["seated_cable_row", "db_row"],
    },
    "knee": {
        "squat": ["leg_press", "goblet_squat"],
        "lunge": ["leg_press", "step_up"],
    },
    "hip": {
        "squat": ["leg_press", "hack_squat"],
        "lunge": ["leg_press", "step_up"],
    },
    "elbow": {
        "triceps": ["tricep_pushdown"],
        "biceps": ["cable_curl"],
    },
}

# Exercises a client explicitly avoids -> substitution group fallback by catalog id.
_AVOID_TO_GROUP = {
    "barbell_squat": "squat",
    "deadlift_rdl": "hinge",
    "bench_press": "horizontal_push",
    "overhead_press": "vertical_push",
    "pullups": "vertical_pull",
    "lunges_bulgarian_split_squats": "lunge",
    "leg_press": "squat",
    "hack_squat": "squat",
    "dips": "triceps",
}

# Equipment-class fallbacks when a machine/cable exercise can't run.
_NO_MACHINE_SUBS = {
    "leg_press": ["goblet_squat", "bulgarian_split_squat"],
    "hack_squat": ["goblet_squat", "bulgarian_split_squat"],
    "hip_adduction": ["bulgarian_split_squat"],
    "hip_abduction": ["bulgarian_split_squat"],
    "pec_deck": ["db_fly", "push_up"],
    "leg_curl": ["nordic_curl", "romanian_deadlift"],
    "machine_chest_press": ["db_bench_press"],
    "machine_shoulder_press": ["db_shoulder_press"],
    "lat_pulldown": ["pull_up", "db_row"],
    "seated_cable_row": ["db_row"],
    "cable_lateral_raise": ["lateral_raise"],
    "tricep_pushdown": ["overhead_tricep_extension", "skull_crusher"],
}

_VERTICAL_SUB = {"vertical_pull": ["lat_pulldown", "db_row"]}


@dataclass
class AdaptedProgramDraft:
    name: str
    description: str
    weeks: list[dict]
    scheduled_workouts: list[dict]
    sessions_per_week: int
    time_per_session: int
    equipment: Optional[str]
    metadata: dict
    warnings: list[str] = field(default_factory=list)
    adaptation_summary: list[str] = field(default_factory=list)


def _resolve(eid: Optional[str], name: str) -> Optional[cat.ExerciseEntry]:
    if eid:
        entry = cat.get_by_id(eid)
        if entry is not None:
            return entry
    match = cat.match_exercise(name)
    return match.entry if match is not None else None


def _equipment_tokens(profile: ClientTrainingProfile) -> set[str]:
    return {str(e).lower() for e in profile.equipment}


def _has_machines(profile: ClientTrainingProfile) -> bool:
    toks = _equipment_tokens(profile)
    return bool(toks & {"machine", "machines", "full_commercial_gym", "full_gym"})


def _has_cables(profile: ClientTrainingProfile) -> bool:
    toks = _equipment_tokens(profile)
    return bool(toks & {"cable", "cables", "full_commercial_gym", "full_gym"})


def _first_resolvable(ids: Sequence[str]) -> Optional[cat.ExerciseEntry]:
    for cid in ids:
        e = cat.get_by_id(cid)
        if e is not None:
            return e
    return None


def _week_label_and_intensity(week: int, length: int, deload_week: Optional[int]) -> tuple[str, str]:
    if deload_week and week == deload_week:
        return "Deload", "2 sets, stop 2-3 reps shy of failure, hold the weights."
    if week <= 2:
        return "Foundation", "Last set to 1 rep shy; dial in form and loads."
    if length and week >= length - 1:
        return "Performance", "Last set to true failure; push for rep PRs."
    return "Build", "Last set to failure; add reps each session."


def _adapt_exercise(ex: lib.TemplateExercise, profile: ClientTrainingProfile,
                    summary: list[str], warnings: list[str]) -> dict:
    chosen_id = ex.exercise_id
    chosen_name = ex.exercise_name
    swapped = False

    # 1) explicit avoids
    for avoid in profile.exercises_to_avoid:
        group = _AVOID_TO_GROUP.get(avoid)
        if group and group == ex.substitution_group:
            sub = _first_resolvable(SUBSTITUTIONS.get("lower_back", {}).get(group, [])
                                    or _NO_MACHINE_SUBS.get(chosen_id or "", [])
                                    or [])
            sub = sub or _generic_group_sub(group)
            if sub is not None:
                summary.append(f"Substituted '{chosen_name}' for '{sub.name}' (you asked to avoid {avoid}).")
                chosen_id, chosen_name, swapped = sub.id, sub.name, True

    # 2) pain flags
    if not swapped:
        for flag in profile.pain_flags:
            group_map = SUBSTITUTIONS.get(flag, {})
            if ex.substitution_group in group_map:
                sub = _first_resolvable(group_map[ex.substitution_group])
                if sub is not None:
                    summary.append(
                        f"Substituted '{chosen_name}' for '{sub.name}' to protect your {flag}."
                    )
                    chosen_id, chosen_name, swapped = sub.id, sub.name, True

    # 3) equipment availability
    entry = _resolve(chosen_id, chosen_name)
    needs_machine = entry is not None and entry.equipment and all(
        eq in {"machine"} for eq in entry.equipment
    )
    needs_cable = entry is not None and entry.equipment and all(
        eq in {"cable"} for eq in entry.equipment
    )
    if (needs_machine and not _has_machines(profile)) or (needs_cable and not _has_cables(profile)):
        sub = _first_resolvable(_NO_MACHINE_SUBS.get(chosen_id or "", []))
        if sub is not None:
            summary.append(f"Substituted '{chosen_name}' for '{sub.name}' (no machine/cable available).")
            chosen_id, chosen_name = sub.id, sub.name
            entry = sub
        else:
            warnings.append(f"'{chosen_name}' needs equipment you may not have; left in place for coach review.")

    if entry is None:
        warnings.append(f"'{chosen_name}' did not resolve to a catalog exercise.")
        chosen_id = None

    return {
        "name": chosen_name,
        "exercise_id": chosen_id,
        "sets": ex.sets,
        "reps": ex.rep_range,
        "rest_sec": ex.rest_seconds_max,
        "notes": ex.cue,
        "priority_slot": ex.priority_slot,
        "substitution_group": ex.substitution_group,
    }


def _generic_group_sub(group: str) -> Optional[cat.ExerciseEntry]:
    fallback = {
        "squat": ["leg_press", "goblet_squat"],
        "hinge": ["romanian_deadlift", "back_extension"],
        "horizontal_push": ["db_bench_press", "push_up"],
        "vertical_push": ["db_shoulder_press", "machine_shoulder_press"],
        "vertical_pull": ["lat_pulldown", "pull_up", "db_row"],
        "lunge": ["bulgarian_split_squat", "step_up"],
        "triceps": ["tricep_pushdown", "overhead_tricep_extension"],
    }.get(group, [])
    return _first_resolvable(fallback)


def adapt_template_to_client(
    template: lib.Template,
    client_profile: ClientTrainingProfile,
    recent_logs: Optional[Sequence[Mapping[str, Any]]] = None,
    checkins: Optional[Sequence[Mapping[str, Any]]] = None,
) -> AdaptedProgramDraft:
    summary: list[str] = []
    warnings: list[str] = []

    # Session-length cap: minimalist already short; for others cap accessories at 5.
    cap = 5 if client_profile.session_length == "under_45" else None
    drop_one_accessory = _poor_recovery(client_profile.recovery)
    if drop_one_accessory:
        summary.append("Reduced accessory volume by one set due to limited recovery.")

    # Build the adapted day blueprints once (weekly structure is fixed).
    blueprint_days: list[dict] = []
    for day in template.days:
        adapted = [
            _adapt_exercise(ex, client_profile, summary, warnings)
            for ex in day.exercises
        ]
        # Weak-point priority: move a matching accessory earlier (after main lift).
        if client_profile.weak_points:
            adapted = _bias_weak_points(adapted, client_profile.weak_points)
        if cap and len(adapted) > cap:
            # keep required/compound first, drop lowest-priority accessories
            adapted = adapted[:cap]
            summary.append(f"Capped {day.day_name} to {cap} exercises for your time budget.")
        muscles = sorted({m for ex in day.exercises for m in ex.muscle_groups})
        blueprint_days.append({"day_name": day.day_name, "muscles": muscles, "exercises": adapted})

    days_idx = list(client_profile.available_days) or _default_days(template.days_per_week)
    deload_week = template.deload_rules.get("week") if isinstance(template.deload_rules, dict) else None

    weeks: list[dict] = []
    scheduled: list[dict] = []
    for week in range(1, template.length_weeks + 1):
        label, intensity_note = _week_label_and_intensity(week, template.length_weeks, deload_week)
        workouts: list[dict] = []
        for di, bp in enumerate(blueprint_days):
            weekday = days_idx[di % len(days_idx)]
            ex_rows = []
            for j, ex in enumerate(bp["exercises"]):
                sets = ex["sets"]
                if label == "Deload":
                    sets = max(2, sets - 1)
                elif drop_one_accessory and j > 0 and sets > 1:
                    sets = sets - 1
                ex_rows.append({
                    "name": ex["name"],
                    "exercise_id": ex["exercise_id"],
                    "sets": str(sets),
                    "reps": ex["reps"],
                    "rest_sec": ex["rest_sec"],
                    "notes": (intensity_note if j == 0 else ex["notes"]),
                })
            workouts.append({
                "day": di + 1,
                "name": bp["day_name"],
                "duration": template.session_length_minutes,
                "weekday": weekday,
                "exercises": ex_rows,
            })
            primary = ex_rows[0] if ex_rows else {"sets": "3", "reps": "8-12"}
            scheduled.append({
                "week": week,
                "day": di + 1,
                "weekday": weekday,
                "label": bp["day_name"],
                "muscles": bp["muscles"],
                "sets": int(str(primary["sets"]).split("-")[0] or 3),
                "reps": primary["reps"],
                "duration": template.session_length_minutes,
                "exercises": ex_rows,   # structured dicts (Task 5 plan-builder handles these)
                "note": intensity_note,
            })
        weeks.append({"week": week, "label": f"Week {week} · {label}", "workouts": workouts})

    if client_profile.needs_human_review:
        warnings.append("Profile flagged for human review (pain + multiple restrictions + low intensity comfort).")

    equip_str = ", ".join(client_profile.equipment) if client_profile.equipment else None
    name = f"{template.name}"
    return AdaptedProgramDraft(
        name=name,
        description=template.program_summary,
        weeks=weeks,
        scheduled_workouts=scheduled,
        sessions_per_week=template.days_per_week,
        time_per_session=template.session_length_minutes,
        equipment=equip_str,
        metadata={
            "source": "jacob_template_first",
            "template_id": template.template_id,
            "template_name": template.name,
            "split_type": template.split_type,
            "progression_rules": template.progression_rules,
            "cardio_rules": _cardio_for(client_profile, template),
            "nutrition_pairing": template.nutrition_pairing,
            "deload_rules": template.deload_rules,
            "coach_notes": list(template.coach_notes),
            "training_days": days_idx,
        },
        warnings=warnings,
        adaptation_summary=summary,
    )


def to_program_payload(draft: AdaptedProgramDraft) -> dict:
    return {
        "name": draft.name,
        "description": draft.description,
        "weeks": draft.weeks,
        "scheduled_workouts": draft.scheduled_workouts,
        "sessions_per_week": draft.sessions_per_week,
        "time_per_session": draft.time_per_session,
        "equipment": draft.equipment,
        "metadata": draft.metadata,
    }


def _bias_weak_points(adapted: list[dict], weak_points: Sequence[str]) -> list[dict]:
    if not adapted:
        return adapted
    head, tail = adapted[:1], adapted[1:]  # keep main compound first
    wp = set(weak_points)
    prioritized = [e for e in tail if _matches_weak_point(e, wp)]
    rest = [e for e in tail if not _matches_weak_point(e, wp)]
    return head + prioritized + rest


def _matches_weak_point(ex: dict, wp: set[str]) -> bool:
    group = ex.get("substitution_group", "")
    mapping = {
        "glutes": {"hinge", "squat"}, "back": {"vertical_pull", "horizontal_pull", "rear_delt"},
        "chest": {"horizontal_push", "incline_push", "fly"}, "arms": {"biceps", "triceps"},
        "shoulders": {"vertical_push", "lateral_raise", "rear_delt"},
        "hamstrings": {"hinge", "hamstring"}, "quads": {"squat"},
        "calves": {"calf"}, "core": {"core"},
    }
    return any(group in mapping.get(w, set()) for w in wp)


def _cardio_for(profile: ClientTrainingProfile, template: lib.Template) -> dict:
    rules = dict(template.cardio_rules)
    if profile.current_steps == "under_3k":
        rules["steps_per_day"] = "start 6000-8000, ramp up"
    if profile.cardio_preference == "no_cardio":
        rules["note"] = "Client declined cardio; still recommend daily steps."
    return rules


def _default_days(n: int) -> list[int]:
    return {1: [0], 2: [0, 3], 3: [0, 2, 4], 4: [0, 1, 3, 5],
            5: [0, 1, 2, 4, 5], 6: [0, 1, 2, 4, 5, 6]}.get(max(1, min(6, n)), [0, 2, 4])


def _poor_recovery(recovery: dict) -> bool:
    return (str(recovery.get("sleep") or "") == "under_5"
            or str(recovery.get("stress") or "") == "high"
            or str(recovery.get("soreness") or "") == "soreness_affects_workouts")
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/api && .venv/bin/python -m pytest tests/test_coaching_template_adapter.py -v`
Expected: PASS (9 tests).

- [ ] **Step 5: Commit**

```bash
git add apps/api/app/services/coaching_template_adapter.py apps/api/tests/test_coaching_template_adapter.py
git commit -m "feat(coaching): add deterministic Jacob template adapter (pain/equipment/recovery/weak-point)"
```

---

### Task 5: Wire template-first into `_apply_job` behind flag

**Files:**
- Modify: `apps/api/app/services/coaching_plan_delivery.py`
- Test: `apps/api/tests/test_coaching_plan_delivery_template_first.py`

**Interfaces:**
- Consumes: `client_training_profile.build_client_training_profile`, `coaching_template_matcher.match_template`, `coaching_template_library.get_templates`, `coaching_template_adapter.adapt_template_to_client`/`to_program_payload`.
- Produces (module-level additions to `coaching_plan_delivery`):
  - `def _use_template_first() -> bool`
  - `def build_template_first_program(snapshot: Mapping[str, Any]) -> tuple[dict, dict]` → `(program_payload, match_info)` where `match_info = {"selected_template_id","selected_template_name","match_score","match_reasons","adaptation_summary","warnings","needs_human_review"}`. `program_payload` has the identical keys as `build_ten_week_program`.
  - Upgrades `_scheduled_workout_plan` to accept structured exercise dicts.

- [ ] **Step 1: Write the failing test**

```python
# apps/api/tests/test_coaching_plan_delivery_template_first.py
from __future__ import annotations

import unittest

from app.services import coaching_plan_delivery as cpd


def _snapshot(**intake):
    base = {
        "intake": {
            "primary_goal": "build_muscle", "experience_level": "beginner",
            "training_days": [0, 2, 4], "time_per_session": 60,
            "equipment": ["barbell", "dumbbells", "machines", "cables"],
            "injuries": "", "extra": {},
        },
        "profile": {"age": 30, "height_inches": 70, "current_weight_lbs": 180, "days_per_week": 3},
        "activity": {"completed_workouts_last_28_days": 8},
        "lifts": [],
    }
    base["intake"].update(intake)
    return base


class TemplateFirstWiringTests(unittest.TestCase):
    def test_build_template_first_program_payload_shape(self):
        payload, info = cpd.build_template_first_program(_snapshot())
        for key in ("name", "weeks", "scheduled_workouts", "sessions_per_week",
                    "time_per_session", "metadata", "description", "equipment"):
            self.assertIn(key, payload)
        self.assertEqual(info["selected_template_id"], "foundation_hypertrophy")
        self.assertTrue(info["match_reasons"])

    def test_scheduled_plan_handles_structured_exercises(self):
        item = {
            "week": 1, "day": 1, "weekday": 0, "label": "Full Body A",
            "muscles": ["legs"], "sets": 3, "reps": "5-9", "duration": 60, "note": "go",
            "exercises": [
                {"name": "Barbell Back Squat", "exercise_id": "back_squat",
                 "sets": "3", "reps": "5-9", "rest_sec": 180, "notes": "drive up"},
            ],
        }
        plan = cpd._scheduled_workout_plan(item, "build_muscle")
        ex = plan["blocks"][0]["exercises"][0]
        self.assertEqual(ex["name"], "Barbell Back Squat")
        self.assertEqual(str(ex["sets"]), "3")

    def test_scheduled_plan_still_handles_legacy_string_exercises(self):
        item = {"label": "Full Body", "sets": 3, "reps": 10, "duration": 45,
                "muscles": ["legs"], "exercises": ["Leg Press", "Lat Pulldown"], "note": "x"}
        plan = cpd._scheduled_workout_plan(item, "build_muscle")
        self.assertEqual(len(plan["blocks"][0]["exercises"]), 2)
        self.assertEqual(plan["blocks"][0]["exercises"][0]["name"], "Leg Press")

    def test_flag_default_on(self):
        # default env unset -> template-first enabled
        import os
        os.environ.pop("USE_TEMPLATE_FIRST_PROGRAMS", None)
        self.assertTrue(cpd._use_template_first())
        os.environ["USE_TEMPLATE_FIRST_PROGRAMS"] = "0"
        self.assertFalse(cpd._use_template_first())
        os.environ.pop("USE_TEMPLATE_FIRST_PROGRAMS", None)


if __name__ == "__main__":
    unittest.main()
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/api && .venv/bin/python -m pytest tests/test_coaching_plan_delivery_template_first.py -v`
Expected: FAIL with `AttributeError: module ... has no attribute 'build_template_first_program'`.

- [ ] **Step 3: Implement the wiring**

In `apps/api/app/services/coaching_plan_delivery.py`:

(a) Add imports near the top import block:

```python
from app.services import (
    client_training_profile as ctp,
    coaching_template_adapter as tpl_adapter,
    coaching_template_library as tpl_lib,
    coaching_template_matcher as tpl_matcher,
)
```

(b) Add the flag helper and builder (place above `_apply_job`):

```python
_TEMPLATE_FIRST_DEFAULT = "1"
_TRUTHY = {"1", "true", "yes", "on"}


def _use_template_first() -> bool:
    return os.environ.get("USE_TEMPLATE_FIRST_PROGRAMS", _TEMPLATE_FIRST_DEFAULT).strip().lower() in _TRUTHY


def build_template_first_program(snapshot: Mapping[str, Any]) -> tuple[Dict[str, Any], Dict[str, Any]]:
    """Match a Jacob template, adapt it, and return (program_payload, match_info).

    program_payload mirrors build_ten_week_program's keys so _apply_job is unchanged.
    """
    profile = ctp.build_client_training_profile(snapshot)
    templates = tpl_lib.get_templates()
    match = tpl_matcher.match_template(profile, templates)
    template = tpl_lib.get_template(match.template_id) or templates[0]
    draft = tpl_adapter.adapt_template_to_client(template, profile)
    payload = tpl_adapter.to_program_payload(draft)
    info = {
        "selected_template_id": match.template_id,
        "selected_template_name": match.template_name,
        "match_score": match.score,
        "match_reasons": match.reasons,
        "adaptation_summary": draft.adaptation_summary,
        "warnings": list(match.warnings) + list(draft.warnings),
        "needs_human_review": profile.needs_human_review,
    }
    # Surface match metadata inside the program metadata for debugging/UX.
    payload.setdefault("metadata", {})
    payload["metadata"]["match_info"] = info
    return payload, info
```

(c) Upgrade `_scheduled_workout_plan` (replace the body) to handle both structured dicts and legacy strings:

```python
def _scheduled_workout_plan(item: Mapping[str, Any], goal: str) -> Dict[str, Any]:
    exercises = []
    for ex in item["exercises"]:
        if isinstance(ex, Mapping):
            exercises.append({
                "name": ex.get("name"),
                "exercise_id": ex.get("exercise_id"),
                "sets": ex.get("sets", item.get("sets")),
                "reps": ex.get("reps", item.get("reps")),
                "duration_sec": None,
                "rest_sec": ex.get("rest_sec", 90),
                "notes": ex.get("notes") or item.get("note")
                or "Use controlled reps and progress only when form stays solid.",
            })
        else:
            exercises.append({
                "name": ex,
                "sets": item["sets"],
                "reps": item["reps"],
                "duration_sec": None,
                "rest_sec": 90,
                "notes": item.get("note") or "Use controlled reps and progress only when form stays solid.",
            })
    return {
        "title": f"Fitfo {item['label']}",
        "workout_type": "hypertrophy",
        "estimated_minutes": item["duration"],
        "muscle_groups": item["muscles"],
        "equipment": [],
        "blocks": [{"name": item["label"], "exercises": exercises}],
        "notes": f"Coaching plan · {goal.replace('_', ' ').title()}",
    }
```

(d) In `_apply_job`, replace line 643 (`program_payload = build_ten_week_program(snapshot)`) with the flagged branch, and persist `match_info` into the job's `input_snapshot` for debugging:

```python
    snapshot = job.get("input_snapshot") if isinstance(job.get("input_snapshot"), dict) else {}
    match_info: Dict[str, Any] = {}
    if _use_template_first():
        try:
            program_payload, match_info = build_template_first_program(snapshot)
        except Exception as exc:  # noqa: BLE001 - never block delivery; fall back to legacy
            logging.exception("template-first program build failed; using legacy template")
            program_payload = build_ten_week_program(snapshot)
            match_info = {"warnings": [f"template-first failed: {exc}"], "fallback": "legacy_template"}
    else:
        program_payload = build_ten_week_program(snapshot)
```

Then, after `program` is created (after line 654) and before the nutrition block, persist the match info back to the job snapshot (best-effort):

```python
    if match_info:
        try:
            new_snapshot = {**snapshot, "template_match": match_info}
            get_coaching_supabase().table("coaching_plan_jobs").update(
                {"input_snapshot": new_snapshot}
            ).eq("id", job["id"]).execute()
        except Exception:  # noqa: BLE001
            pass
```

(e) Mark legacy: add a one-line docstring note to `build_ten_week_program` and `_TEMPLATES`:

```python
# LEGACY: generic frequency-based templates. Retained as the fallback when
# USE_TEMPLATE_FIRST_PROGRAMS is disabled or template-first build fails.
_TEMPLATES: Dict[int, List[Dict[str, Any]]] = {
```

and in `build_ten_week_program`'s docstring: `"""LEGACY fallback. Prefer build_template_first_program(). ..."""`

- [ ] **Step 4: Run the new test + the full coaching suite to verify no regressions**

Run: `cd apps/api && .venv/bin/python -m pytest tests/test_coaching_plan_delivery_template_first.py tests/test_coaching_programs.py -v`
Expected: new file PASS (4 tests); existing coaching tests still PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/app/services/coaching_plan_delivery.py apps/api/tests/test_coaching_plan_delivery_template_first.py
git commit -m "feat(coaching): route automated plans through Jacob template-first behind USE_TEMPLATE_FIRST_PROGRAMS"
```

---

### Task 6: Weekly adjustment scaffolding

**Files:**
- Create: `apps/api/app/services/coaching_weekly_adjustments.py`
- Test: `apps/api/tests/test_coaching_weekly_adjustments.py`

**Interfaces:**
- Consumes: `client_training_profile.ClientTrainingProfile`, program payload dict, workout logs (list of dicts), checkin (dict).
- Produces:
  - `@dataclass WeeklyAdjustment(progressions:list[dict], flags:list[str], simplify:bool, notes:list[str])`
  - `build_weekly_adjustment(client_profile, program, workout_logs, checkin) -> WeeklyAdjustment`
  - `recommend_next_week_progressions(workout_logs) -> list[dict]` (each `{exercise_id, action: "increase_load"|"hold"|"reduce_load", reason}`)
  - `detect_flags(checkin) -> list[str]`

- [ ] **Step 1: Write the failing test**

```python
# apps/api/tests/test_coaching_weekly_adjustments.py
from __future__ import annotations

import unittest

from app.services import coaching_weekly_adjustments as wa


class WeeklyAdjustmentTests(unittest.TestCase):
    def test_increase_when_top_of_range_hit(self):
        logs = [{"exercise_id": "back_squat", "rep_range_top_hit": True, "all_sets_clean": True}]
        recs = wa.recommend_next_week_progressions(logs)
        self.assertEqual(recs[0]["action"], "increase_load")

    def test_hold_when_missed_two_sessions(self):
        logs = [{"exercise_id": "bb_bench_press", "missed_target_sessions": 2}]
        recs = wa.recommend_next_week_progressions(logs)
        self.assertIn(recs[0]["action"], {"hold", "reduce_load"})

    def test_pain_flag_detected(self):
        flags = wa.detect_flags({"pain_this_week": ["shoulder"]})
        self.assertTrue(any("shoulder" in f for f in flags))

    def test_low_adherence_simplifies(self):
        adj = wa.build_weekly_adjustment(None, {}, [], {"workout_completion": "missed_2_plus"})
        self.assertTrue(adj.simplify)


if __name__ == "__main__":
    unittest.main()
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/api && .venv/bin/python -m pytest tests/test_coaching_weekly_adjustments.py -v`
Expected: FAIL with `ModuleNotFoundError`.

- [ ] **Step 3: Write the scaffolding**

```python
# apps/api/app/services/coaching_weekly_adjustments.py
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Mapping, Optional, Sequence


@dataclass
class WeeklyAdjustment:
    progressions: list[dict] = field(default_factory=list)
    flags: list[str] = field(default_factory=list)
    simplify: bool = False
    notes: list[str] = field(default_factory=list)


def recommend_next_week_progressions(workout_logs: Sequence[Mapping[str, Any]]) -> list[dict]:
    recs: list[dict] = []
    for log in workout_logs or []:
        eid = log.get("exercise_id")
        if not eid:
            continue
        if int(log.get("missed_target_sessions") or 0) >= 2:
            recs.append({"exercise_id": eid, "action": "hold",
                         "reason": "Missed the target two sessions in a row; repeat the weight."})
        elif log.get("rep_range_top_hit") and log.get("all_sets_clean"):
            recs.append({"exercise_id": eid, "action": "increase_load",
                         "reason": "Hit the top of the range on all clean sets; add the smallest jump."})
        else:
            recs.append({"exercise_id": eid, "action": "hold",
                         "reason": "Keep building reps before adding load."})
    return recs


def detect_flags(checkin: Optional[Mapping[str, Any]]) -> list[str]:
    flags: list[str] = []
    if not checkin:
        return flags
    for part in checkin.get("pain_this_week") or []:
        if part and part != "none":
            flags.append(f"pain:{part} — pause aggravating movement, substitute, review if sharp/worsening.")
    if str(checkin.get("workout_completion")) == "missed_2_plus":
        flags.append("adherence:low — simplify next week before adding volume.")
    return flags


def build_weekly_adjustment(
    client_profile: Optional[Any],
    program: Mapping[str, Any],
    workout_logs: Sequence[Mapping[str, Any]],
    checkin: Optional[Mapping[str, Any]],
) -> WeeklyAdjustment:
    flags = detect_flags(checkin)
    simplify = str((checkin or {}).get("workout_completion")) in {"missed_2_plus", "skipped_most"}
    notes: list[str] = []
    if simplify:
        notes.append("Low adherence: hold or simplify the plan before progressing volume.")
    return WeeklyAdjustment(
        progressions=recommend_next_week_progressions(workout_logs),
        flags=flags,
        simplify=simplify,
        notes=notes,
    )
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/api && .venv/bin/python -m pytest tests/test_coaching_weekly_adjustments.py -v`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add apps/api/app/services/coaching_weekly_adjustments.py apps/api/tests/test_coaching_weekly_adjustments.py
git commit -m "feat(coaching): scaffold weekly adjustment engine (progression/flags/simplify)"
```

---

### Task 7: Full-suite verification + plan-first acceptance test

**Files:**
- Test: `apps/api/tests/test_jacob_template_first_acceptance.py`

**Interfaces:**
- Consumes: all modules above.

- [ ] **Step 1: Write the acceptance test (cross-module)**

```python
# apps/api/tests/test_jacob_template_first_acceptance.py
from __future__ import annotations

import unittest

from app.services import coaching_template_library as lib
from app.services import coaching_plan_delivery as cpd
from app.data import exercise_catalog as cat


class AcceptanceTests(unittest.TestCase):
    def test_every_resolvable_exercise_id_is_valid_across_templates(self):
        bad = []
        for t in lib.get_templates():
            for d in t.days:
                for ex in d.exercises:
                    if ex.exercise_id and cat.get_by_id(ex.exercise_id) is None:
                        bad.append(f"{t.template_id}/{ex.exercise_name}:{ex.exercise_id}")
        self.assertEqual(bad, [], f"invalid ids: {bad}")

    def test_full_pipeline_produces_program_and_schedule(self):
        snap = {
            "intake": {"primary_goal": "build_muscle", "experience_level": "beginner",
                       "training_days": [0, 2, 4], "time_per_session": 60,
                       "equipment": ["barbell", "dumbbells", "machines", "cables"],
                       "injuries": "tweak left knee, avoid deep lunges", "extra": {}},
            "profile": {"age": 35, "height_inches": 69, "current_weight_lbs": 175, "days_per_week": 3},
            "activity": {"completed_workouts_last_28_days": 6},
            "lifts": [],
        }
        payload, info = cpd.build_template_first_program(snap)
        self.assertEqual(info["selected_template_id"], "foundation_hypertrophy")
        self.assertTrue(payload["weeks"])
        self.assertTrue(payload["scheduled_workouts"])
        # Knee pain should have triggered a squat substitution note.
        self.assertTrue(info["adaptation_summary"] or info["warnings"])

    def test_legacy_path_still_builds_when_flag_off(self):
        import os
        os.environ["USE_TEMPLATE_FIRST_PROGRAMS"] = "0"
        try:
            snap = {"intake": {"primary_goal": "build_muscle", "training_days": [0, 2, 4],
                               "time_per_session": 45, "equipment": ["dumbbells"]},
                    "profile": {"days_per_week": 3}, "activity": {}, "lifts": []}
            legacy = cpd.build_ten_week_program(snap)
            self.assertIn("scheduled_workouts", legacy)
        finally:
            os.environ.pop("USE_TEMPLATE_FIRST_PROGRAMS", None)


if __name__ == "__main__":
    unittest.main()
```

- [ ] **Step 2: Run the full new-and-touched suite**

Run:
```bash
cd apps/api && .venv/bin/python -m pytest \
  tests/test_coaching_template_library.py \
  tests/test_client_training_profile.py \
  tests/test_coaching_template_matcher.py \
  tests/test_coaching_template_adapter.py \
  tests/test_coaching_plan_delivery_template_first.py \
  tests/test_coaching_weekly_adjustments.py \
  tests/test_jacob_template_first_acceptance.py \
  tests/test_coaching_programs.py tests/test_exercise_resolver.py -v
```
Expected: ALL PASS.

- [ ] **Step 3: Commit**

```bash
git add apps/api/tests/test_jacob_template_first_acceptance.py
git commit -m "test(coaching): add Jacob template-first acceptance tests"
```

---

## Self-Review

**Spec coverage:**
- Stage 1 (template library) → Task 1. Stage 2 (ClientTrainingProfile) → Task 2. Stage 3 (matcher) → Task 3. Stage 4 (adapter) → Task 4. Stage 5 (`_apply_job` wiring) → Task 5. Stage 8 (weekly adaptation interface) → Task 6. Stage 9 (tests) → woven through every task + Task 7. Stage 10 (feature flag + legacy marking + conservative fallback) → Task 5 (flag, legacy comments, fallback on exception). Stages 6 (coach builder) and 7 (mobile questionnaire) are **explicitly deferred** per the agreed scope.
- Preserved-systems list (queue_plan, process_due_plan_jobs, create_program, scheduled workouts, nutrition + fallback, push) — untouched; only the `_apply_job` builder swap point and `_scheduled_workout_plan` (backward-compatible upgrade) change.
- "LLM must not invent structure" — no LLM call added to the training path; nutrition LLM+fallback unchanged.

**Type consistency:** `ClientTrainingProfile` field names are identical in Tasks 2/3/4. `TemplateMatch` fields used in Task 5 match Task 3. `to_program_payload` keys match `build_ten_week_program` (verified against source lines 478–496). Scheduled-item keys (`week, day, weekday, label, muscles, sets, reps, duration, exercises, note`) match `_apply_job` reads (lines 665–682) and the upgraded `_scheduled_workout_plan`.

**Open risk to watch during execution:** the Task-3 matcher weights and the Task-1 seed `goal_tags`/`experience_levels`/`equipment_required` are coupled — if a routing test fails, fix the seed metadata first. Encode all 9 templates in Task 1 before running Task 3 (the matcher tests need `upper_lower_hypertrophy`, `home_dumbbell_hypertrophy`, etc. present with correct tags).
