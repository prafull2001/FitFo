# Spec program day budgets, implement diversity, and week remix

**Date:** 2026-07-14
**Status:** Approved (Approach 1)

## Problem

Coaching programs from the spec slot engine currently land around ~7 exercises on
most day types, regardless of whether the day is a focused push/pull/legs/CB/
SHARMS session or a broader upper/lower/full-body day. Same-day presses and
accessories often share the same implement (e.g. Smith incline + Smith flat).
Week-to-week accessory rotation exists, but programs do not clearly read as
“week 1 with intentional swaps.”

## Goal

For the **coaching spec engine only** (`coaching_spec_program.py`):

1. **Day-type budgets** — shorter days get 5–6 exercises; broader days get 7–8.
2. **Soft implement diversity** — prefer different equipment classes for similar
   movement patterns on the same day when the pool allows.
3. **Medium week remix** — keep the day/slot skeleton; mains hold for 4 weeks;
   most accessories rotate weekly (cable↔DB, machine↔free weight, etc.).

## Decisions (from brainstorming)

- **Scope:** Coaching spec engine only. Not Quick Start, Jacob templates,
  dynamic builder, or LLM coach wizard.
- **Session length:** Day type sets the target band; `under_45` applies **−1**
  across the board.
- **Week remix:** Medium — same structure; accessories rotate weekly; mains
  stable for 4-week blocks.
- **Diversity:** Soft preference — never fail generation if no alternate
  implement exists in the filtered pool.
- **Approach:** Budget + soft diversity in the picker (Approach 1). Do **not**
  rewrite the 271 JSON day-slot rows, and do **not** clone-and-mutate week 1
  into later weeks.

## Day-type exercise budgets

Replace minutes-only `_max_exercises` with a **day-type base band**, then apply
under-45 as −1. Cap is still applied per day via `_budget_day_slots` (Optional →
Recommended trimmed; Required never dropped).

| Day type (spec `day_type`) | Base target | Under-45 |
|---|---|---|
| Push, Pull, Legs, Chest/Back (CB), Shoulders+Arms (SHARMS) | **5–6** (default **6**) | **5** |
| Upper, Lower, Full Body | **7–8** (default **7**) | **6** |

Day-type matching is substring on the spec `day_type` string (case-insensitive),
e.g. `"Push A"` → short, `"Chest/Back B"` → short, `"Shoulders+Arms A"` → short,
`"Upper A"` / `"Lower B"` / `"Full Body A"` → long. Unknown day types default to
the long band (7) so we never under-fill by accident.

Additional rules:

- Beginner ceiling unchanged: never above **6** total (even on long days).
- Only `under_45` reduces the day-type default (−1). Other session lengths
  (`fortyfive_to_60`, `sixty_to_75`) use the day-type default as-is.
- `seventyfive_to_90` may push **long** days to **8**; short days stay at **6** max.
- Anterior / posterior are not in coaching spec splits today — out of scope
  unless those day types are added later.
- `_max_exercises` becomes day-aware (pass `day_type` or resolve from the day’s
  slots) so a 5-day PPLUL week can have push/pull/legs at 6 and upper/lower at 7
  in the same week.

## Within-day implement diversity (soft)

When picking an exercise for a slot, if the day already has a lift in the same
coarse pattern group (e.g. two chest presses, two rows, two curls), **prefer** a
candidate whose equipment class differs from what’s already used for that
pattern on the day.

Equipment classes (reuse existing markers in `coaching_spec_program.py`):

`barbell` | `dumbbell` | `cable` | `machine` | `smith` | `bodyweight` / other

Behavior:

- Walk the pool from the seeded start as today; among valid (unused-name /
  unused movement-core) candidates, prefer ones whose class is not already used
  for that pattern on the day.
- If no alternate class exists in the filtered pool, keep the normal pick —
  generation never fails for this.
- Does not apply across unrelated patterns (e.g. incline press vs lateral raise
  may both be dumbbells).
- Mains are still picked first; accessories react to what’s already on the day.

Example: Smith incline press already on the day → flat press prefers dumbbell /
  barbell / machine / cable over another Smith press when available.

## Week-to-week medium remix

Keep the current rotation model; no clone-and-mutate path.

- **Mains** (`slot_order == 1`): stable for **4-week** blocks
  (`MAIN_ROTATION_BLOCK_WEEKS`), then rotate within the same family.
- **Accessories**: rotate **every week** within allowed families
  (`_rotation_offset`).
- Soft diversity still applies each week, so a cable accessory in week 1 often
  becomes DB/machine in week 2 when the pool allows.
- Rolling unlock after check-in unchanged — same engine, same seed, `week=N`.
- Recovery / simplify weeks still drop Optionals first; remix does not fight
  that.

Week N is still a fresh pick with the same slots + higher rotation offset, so
the skeleton stays and the fills shift.

## Architecture / touchpoints

Primary file: `apps/api/app/services/coaching_spec_program.py`

| Change | Where |
|---|---|
| Day-type base band + under-45 −1 + beginner cap | Replace / extend `_max_exercises`; call site passes `day_type` |
| Soft implement preference | `_pick_exercise` (+ small helpers for pattern group + equipment class) |
| Medium remix | Existing `_rotation_offset` / `MAIN_ROTATION_BLOCK_WEEKS` — keep as-is |

Tests: `apps/api/tests/test_coaching_spec_program.py`

- Update session-budget expectations for short vs long day types.
- Assert under-45 is −1 relative to the day-type band.
- Soft diversity: when pool has multiple equipment classes for a repeated
  pattern, second pick uses a different class.
- Accessory rotation week 1 → 2 with mains holding through week 4.

No changes to `workout_programming_spec.json` slot counts for v1 (budget trim
handles excess Optional/Recommended slots).

## Out of scope

- Mobile Quick Start (`workoutGenerator.ts`)
- Jacob template library / adapter
- Dynamic program builder
- LLM coach wizard (`coaching_program_ai.py`)
- Rewriting day-slot rows in `workout_programming_spec.json`
- Clone-and-mutate week generation
- Anterior / posterior day types in coaching splits

## Success criteria

For a typical intermediate client with `sixty_to_75` and full gym:

- Push / Pull / Legs / CB / SHARMS days land at **5–6** exercises.
- Upper / Lower / Full Body days land at **7–8** exercises.
- `under_45` is one exercise lower than the day-type default.
- Same-pattern same-day often mixes implements when alternatives exist.
- Week 2 accessories shift; mains stay through week 4.
- Existing validation rules (pull:press balance, required slots, dedupe, etc.)
  continue to pass.
