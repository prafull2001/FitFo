# Program Agent V2 — Step 1: Golden quality set

**Date:** 2026-07-17  
**Status:** Approved (hard rules + soft coach notes)  
**Scope:** Define fixed synthetic clients and machine-checkable expectations. No live client path changes.

## Problem

Program Agent V2 needs an objective target before planner / assembler / reviewer work begins. Without a fixed test set, “better programs” stays subjective and regressions are invisible.

## Goal

Ship a versioned golden set that:

1. Describes 10–20 representative clients in the Step 2 agent-facing context shape.
2. States **expected characteristics** as hard rules (not exact exercise lists).
3. Can score any Week-1-shaped payload (current `spec_slot_engine_v1` or future V2).
4. Leaves short human `coach_notes` for review that CI does not score.

## Decisions

| Topic | Choice |
|-------|--------|
| Scoring style | **A — Hard rules + soft coach notes** |
| Exact exercise goldens | Out of scope for Step 1 (may add later for hard cases) |
| Client count | **14** personas covering frequency, goal, equipment, injury, preferences |
| Context shape | Agent-facing readable enums (`intermediate`, `session_minutes: 60`) with mapping to `ClientTrainingProfile` |
| Live clients | Untouched — fixtures only |
| House sets/reps | FitFo failure protocol: 2 sets; compounds ~3–6; accessories ~6–8 / small isolations ~6–10; never above 10 |

## Artifact locations

| Artifact | Path |
|----------|------|
| This design | `docs/superpowers/specs/2026-07-17-program-agent-v2-golden-set-design.md` |
| Fixtures | `apps/api/app/data/program_agent_v2/golden_clients.json` |
| Loader + checker | `apps/api/app/services/program_agent_v2/golden.py` |
| Tests | `apps/api/tests/test_program_agent_v2_golden.py` |

## Fixture schema

Each entry:

```json
{
  "id": "string_snake_case",
  "label": "Human label",
  "context": { "...": "Step 2 agent-facing client context" },
  "expect": { "...": "hard rules" },
  "coach_notes": "Human-only review guidance"
}
```

### Context fields (Step 2 preview shape)

| Field | Type | Notes |
|-------|------|-------|
| `goal` | string | Canonical FitFo goal (`build_muscle`, `get_stronger`, …) |
| `goal_detail` | string | Free text emphasis |
| `experience` | string | `beginner` \| `intermediate` \| `advanced` \| `returning` |
| `days_per_week` | int | 2–6 |
| `available_days` | string[] | English day names |
| `session_minutes` | int | Hard session budget |
| `equipment` | string[] | e.g. `full_gym`, `dumbbells`, `home` |
| `weak_points` | string[] | e.g. `shoulders`, `arms`, `glutes`, `hamstrings` |
| `injuries` | string[] | Pain / restriction tokens (`knee`, `shoulder`, …) |
| `avoid_exercises` | string[] | Exercise ids or loose names |
| `preferred_exercises` | string[] | Exercise ids or loose names |
| `keep_current_split` | bool | Optional |
| `current_split` | string | Optional (`ppl`, `upper_lower`, …) |
| `recovery` | object | Optional sleep/stress placeholders |
| `recent_training` | object | Optional history placeholders |

### Mapping to `ClientTrainingProfile` (for Step 2)

| Agent context | Profile field |
|---------------|---------------|
| `experience: beginner` | `three_to_twelve_months` (or `zero_to_three_months` when brand-new) |
| `experience: intermediate` | `one_to_three_years` |
| `experience: advanced` | `three_plus_years` |
| `experience: returning` | `returning_after_layoff` |
| `session_minutes: 45` | `under_45` / `fortyfive_to_60` as appropriate |
| `session_minutes: 60` | `sixty_to_75` (default band; budget still 60 for rules) |
| `session_minutes: 75` | `seventyfive_to_90` |
| `injuries` | `pain_flags` |
| `avoid_exercises` | `exercises_to_avoid` |
| Day names | `available_days` as Mon=0 … Sun=6 |

Step 2 owns the projection function; Step 1 only documents the contract.

## Hard rules (`expect`)

| Rule key | Meaning |
|----------|---------|
| `split_family` | Allowed split codes / aliases (`5_PPLUL`, `ppl_ul`, …) |
| `workout_count` | Exact number of workouts in Week 1 |
| `max_session_minutes` | Each workout `duration` (or estimate) ≤ this |
| `house_failure_protocol` | 2 working sets; rep ceiling ≤ 10; compound/accessory bands respected when role known |
| `forbid_bodyweight_when_full_gym` | Ban strange BW substitutes (e.g. push-up as gym isolation); allow pull-ups/dips/core |
| `require_weak_point_emphasis` | Weak-point tokens that must receive direct work |
| `min_shoulder_direct_slots_per_week` | Min direct shoulder exercises / week |
| `min_arm_direct_slots_per_week` | Min direct arm exercises / week |
| `min_glute_ham_direct_slots_per_week` | Min direct glute/ham exercises / week |
| `require_exercise_order` | `compounds_before_isolation` within each workout (core finishers allowed last) |
| `forbid_exercise_ids` | Explicit bans (injury / avoid) |
| `forbid_exercise_name_substrings` | Case-insensitive name bans |
| `require_role_coverage_hints` | Soft role/id hints — **warnings only** until Step 4 roles exist (do not fail CI) |
| `max_exercises_per_workout` | Optional density cap for short sessions |

Rules omitted on a client are not checked.

## Scoring API

```text
load_golden_clients() -> list[GoldenClient]
score_week(client, week_payload) -> GoldenScore
  # GoldenScore: passed: bool, failures: list[str], warnings: list[str]
```

`week_payload` may be:

- V2 shape: `{ "split": "...", "week": { "week": 1, "workouts": [...] } }`
- Spec engine shape: program dict with `weeks[0]` + `metadata.split` / `split_code`

Checker is **advisory for current engine** (Step 9 compares engines). It must not block live delivery.

## Client matrix (14)

1. `hypertrophy_5d_fullgym_shoulders_arms` — primary happy path (roadmap example)
2. `hypertrophy_4d_fullgym_baseline` — clean UL, no weak points
3. `hypertrophy_3d_fullgym_beginner` — simple structure
4. `strength_4d_fullgym` — strength goal / main-lift priority
5. `fat_loss_4d_45min` — session budget pressure
6. `home_dumbbells_4d` — equipment filter
7. `fullgym_knee_pain_4d` — knee-safe lowers
8. `fullgym_shoulder_pain_4d` — press/raise constraints
9. `machine_prefer_avoid_bb_squat_4d` — prefer/avoid
10. `returning_layoff_3d` — conservative return
11. `advanced_6d_ppl_aesthetic` — high frequency
12. `weak_glutes_hams_4d` — lower emphasis
13. `keep_ppl_5d` — honor kept split
14. `busy_recomp_3x45` — minimal days + short sessions

## Done criteria (Step 1)

- [x] Design written in this doc (commit when you ask)
- [x] `golden_clients.json` with 14 clients
- [x] Loader + `score_week` rule checker
- [x] Unit tests for loader + checker against sample weeks (10 passing)
- [x] No live intake / plan-job / calendar changes

## Out of scope

Steps 2–13: context compiler, output schemas, roles, rankings, planner, assembler, AI reviewer, preview endpoint, weekly adaptation, locked-week wiring, coach memory.

## Next

After this spec is reviewed: Step 2 — one function that builds the agent-facing client context from an intake snapshot (projecting onto the same shape as `context` here).
