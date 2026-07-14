# Spec Program Day Budgets & Diversity Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Coaching spec engine uses day-type exercise budgets (short 5–6, long 7–8), soft same-day implement diversity, and keeps medium week remix (mains 4 weeks, accessories weekly).

**Architecture:** Extend `_max_exercises` to be day-type-aware; prefer alternate equipment classes in `_pick_exercise` when the same pattern already appears that day. No JSON slot rewrite; no clone-and-mutate weeks.

**Tech Stack:** Python, `coaching_spec_program.py`, unittest

**Spec:** `docs/superpowers/specs/2026-07-14-spec-program-day-budgets-diversity-design.md`

## Global Constraints

- Coaching spec engine only (`coaching_spec_program.py` + its tests)
- Soft diversity never fails generation
- `under_45` → −1; beginners still capped at 6
- Unknown day types default to long band (7)
- Medium remix: keep existing `_rotation_offset` / `MAIN_ROTATION_BLOCK_WEEKS`

---

### Task 1: Day-type exercise budgets

**Files:**
- Modify: `apps/api/app/services/coaching_spec_program.py` (`_max_exercises`, `_build_week`, `validate_week`)
- Test: `apps/api/tests/test_coaching_spec_program.py`

**Interfaces:**
- Produces: `_day_budget_base(day_type: str) -> int`, `_max_exercises(profile, day_type: str | None = None) -> int`
- Short day substrings: `push`, `pull`, `legs`, `chest/back`, `shoulders+arms` → base 6
- Long: `upper`, `lower`, `full body` (default) → base 7
- under_45: base − 1; seventyfive_to_90 + long: 8; beginner: min(cap, 6)

- [ ] **Step 1: Write failing tests** for short vs long day counts and under_45 −1

```python
class DayBudgetTests(unittest.TestCase):
    def test_short_days_cap_at_six(self):
        payload, info = eng.build_spec_program(_snapshot(days=6))
        self.assertEqual(info["selected_split"], "6_PPLPPL")
        for wo in _week1_workouts(payload):
            has_abs = any(str(ex.get("slot_id") or "").startswith("ABS_FINISHER") for ex in wo["exercises"])
            self.assertLessEqual(len(wo["exercises"]), 7 if has_abs else 6, wo["name"])
            self.assertGreaterEqual(len(wo["exercises"]), 5, wo["name"])

    def test_long_days_land_at_seven_or_eight(self):
        payload, _ = eng.build_spec_program(_snapshot(days=4))
        for wo in _week1_workouts(payload):
            has_abs = any(str(ex.get("slot_id") or "").startswith("ABS_FINISHER") for ex in wo["exercises"])
            self.assertLessEqual(len(wo["exercises"]), 8 if has_abs else 7, wo["name"])
            self.assertGreaterEqual(len(wo["exercises"]), 6, wo["name"])

    def test_under_45_subtracts_one(self):
        payload, _ = eng.build_spec_program(
            _snapshot(days=6, extra={"session_length": "under_45"})
        )
        for wo in _week1_workouts(payload):
            has_abs = any(str(ex.get("slot_id") or "").startswith("ABS_FINISHER") for ex in wo["exercises"])
            self.assertLessEqual(len(wo["exercises"]), 6 if has_abs else 5, wo["name"])
```

- [ ] **Step 2: Run tests — expect FAIL** (current engine ~7 on PPL)

Run: `cd apps/api && python -m pytest tests/test_coaching_spec_program.py::DayBudgetTests -v`

- [ ] **Step 3: Implement day-aware budget**

```python
_SHORT_DAY_MARKERS = ("push", "pull", "legs", "chest/back", "shoulders+arms")

def _day_budget_base(day_type: str) -> int:
    text = str(day_type or "").strip().lower()
    if any(m in text for m in _SHORT_DAY_MARKERS):
        return 6
    return 7  # upper / lower / full body / unknown

def _max_exercises(profile: ctp.ClientTrainingProfile, day_type: str | None = None) -> int:
    base = _day_budget_base(day_type or "")
    if profile.session_length == "under_45":
        cap = base - 1
    elif profile.session_length == "seventyfive_to_90" and base >= 7:
        cap = 8
    else:
        cap = base
    if profile.experience_level in _BEGINNER_LEVELS:
        cap = min(cap, 6)
    return max(4, cap)
```

In `_build_week`, per day:

```python
day_type = days[day_number][0]["day_type"]
cap = _max_exercises(profile, day_type)
day_slots = _budget_day_slots(days[day_number], cap)
```

In `validate_week`, per workout use `_max_exercises(profile, wo["name"])`.

- [ ] **Step 4: Run DayBudgetTests + full test file — PASS**

- [ ] **Step 5: Commit**

```bash
git add apps/api/app/services/coaching_spec_program.py apps/api/tests/test_coaching_spec_program.py
git commit -m "feat(coaching): day-type exercise budgets in spec program engine"
```

---

### Task 2: Soft same-day implement diversity

**Files:**
- Modify: `apps/api/app/services/coaching_spec_program.py` (`_pick_exercise` + helpers)
- Test: `apps/api/tests/test_coaching_spec_program.py`

**Interfaces:**
- Produces: `_equipment_class(exercise) -> str`, `_pattern_group(exercise) -> str | None`, `_pick_exercise(..., day_exercises=())`
- Pattern groups map chest press families together, row families, curl families, tricep families, shoulder press, squat/hinge as needed
- Prefer candidate whose class ∉ used classes for that pattern on the day; else first valid

- [ ] **Step 1: Write failing unit test** that constructs a pool + day_exercises and asserts soft prefer

```python
class ImplementDiversityTests(unittest.TestCase):
    def test_prefers_different_equipment_class_for_same_pattern(self):
        smith = {
            "exercise_id": "a", "exercise_name": "Smith Machine Incline Press",
            "exercise_family": "CHEST_PRESS_INCLINE", "equipment": "Smith machine",
        }
        db = {
            "exercise_id": "b", "exercise_name": "Dumbbell Flat Bench Press",
            "exercise_family": "CHEST_PRESS_FLAT", "equipment": "Dumbbells",
        }
        smith_flat = {
            "exercise_id": "c", "exercise_name": "Smith Machine Flat Press",
            "exercise_family": "CHEST_PRESS_FLAT", "equipment": "Smith machine",
        }
        slot = {"slot_id": "TEST_S2", "slot_order": 2}
        # Seeded walk hits smith_flat first; soft prefer should skip to db.
        picked = eng._pick_exercise(
            slot, [smith_flat, db], seed="seed", week=1, used_names=set(),
            day_exercises=[smith],
        )
        self.assertEqual(picked["exercise_id"], "b")
```

- [ ] **Step 2: Run — expect FAIL** (no day_exercises arg / no prefer)

- [ ] **Step 3: Implement helpers + update `_pick_exercise` and call sites in `_build_week` / `_assign_abs` / incline swap**

```python
_PATTERN_GROUPS = {
    "CHEST_PRESS_INCLINE": "chest_press", "CHEST_PRESS_FLAT": "chest_press",
    "CHEST_PRESS_DECLINE_DIP": "chest_press", "CHEST_FLY": "chest_fly",
    "HORIZONTAL_ROW": "row", "ROW_LAT_BIAS": "row",
    "VERTICAL_PULL": "vertical_pull",
    "BICEP_CURL": "curl", "PREACHER_CURL": "curl", "HAMMER_REVERSE_CURL": "curl",
    "TRICEP_PRESSDOWN": "tricep", "TRICEP_OVERHEAD": "tricep", "TRICEP_COMPOUND": "tricep",
    "SHOULDER_PRESS": "shoulder_press", "LATERAL_RAISE": "lateral_raise",
    "SQUAT": "squat", "LEG_PRESS": "squat", "HINGE": "hinge", "RDL": "hinge",
}

def _equipment_class(exercise: Mapping[str, Any]) -> str:
    equipment = str(exercise.get("equipment") or "").lower()
    name = str(exercise.get("exercise_name") or "").lower()
    text = f"{equipment} {name}"
    for label, markers in (
        ("smith", ("smith",)),
        ("cable", ("cable",)),
        ("machine", ("machine", "leg press", "hack", "pec deck")),
        ("dumbbell", ("dumbbell", "db ")),
        ("barbell", ("barbell", "ez", "trap bar", "ssb")),
        ("bodyweight", ("bodyweight", "band")),
    ):
        if any(m in text for m in markers):
            return label
    return "other"

def _pattern_group(exercise: Mapping[str, Any]) -> str | None:
    return _PATTERN_GROUPS.get(str(exercise.get("exercise_family") or ""))

def _is_diverse_vs_day(candidate, day_exercises) -> bool:
    group = _pattern_group(candidate)
    if not group:
        return True
    used = {
        _equipment_class(ex)
        for ex in day_exercises
        if _pattern_group(ex) == group
    }
    if not used:
        return True
    return _equipment_class(candidate) not in used
```

Update `_pick_exercise` to accept `day_exercises` and prefer diverse. Pass accumulated picks' exercise dicts from `_build_week`.

- [ ] **Step 4: Run diversity + full suite — PASS**

- [ ] **Step 5: Commit**

```bash
git commit -m "feat(coaching): soft same-day implement diversity in exercise picks"
```

---

### Task 3: Confirm medium remix still holds

**Files:**
- Test only (existing `test_rotation_accessories_change_mains_hold` should still pass)

- [ ] **Step 1: Run rotation test + full `test_coaching_spec_program.py`**

- [ ] **Step 2: If any regression from diversity/budget, fix minimally**

- [ ] **Step 3: Commit only if fixes needed; otherwise done**

---

## Spec coverage

| Spec requirement | Task |
|---|---|
| Short days 5–6 / long 7–8 | 1 |
| under_45 −1 | 1 |
| Beginner ≤6 | 1 (existing + cap) |
| Soft implement diversity | 2 |
| Medium remix (mains 4w, accessories weekly) | 3 (keep existing) |
| Out of scope paths untouched | all |
