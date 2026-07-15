# Coach Plan Review Wizard + Intake Nutrition Design

**Date:** 2026-07-14  
**Status:** Approved for implementation

## Problem

Coach plan review uses side-by-side Workout / Nutrition tabs. Send fails with `meal_plan_required_before_send` when recipes are not ready, and `Plan is not pending review` when the job has already left review. Nutrition targets use training-frequency activity multipliers and fine-grained goal deltas, which overshoot coach guidance (e.g. Dylan ~2800 kcal vs ~1964 cut).

## Goals

1. Replace tabs with a **Program → Nutrition → Send** step wizard on **web and mobile coach**.
2. Infer **cut / maintain / bulk** from intake (goal field + free text).
3. Calculate macros with Jacob’s rules: moderate TDEE, ±500, 1g protein/lb, 0.3g fat/lb, rest carbs.
4. Auto-generate suggested meals on the nutrition step; block Send until ready.
5. Deliver program + nutrition together on approve; clients keep waiting until then.

## Coach flow

1. Open pending review → **Step 1: Program** (workout editor + intake). No nutrition tab.
2. **Next: Nutrition** saves the program draft and advances.
3. **Step 2: Nutrition** shows inferred tier + why, maintenance, target, editable macros, meal plan (auto-generate on enter), existing AI edit box.
4. Changing tier/macros marks meals dirty and regenerates; Send disabled while generating/dirty.
5. **Send Week 1 + Nutrition** saves + approves once. Footer: Back to Program | Send.
6. Client remains on `pending_review` wait UI until approve.

## Nutrition math

### Goal inference

Scan intake `goal` + `goal_detail` / notes (case-insensitive). Fat-loss keywords → **cut**; bulk/mass keywords → **bulk**; else **maintain**. Free-text fat-loss language overrides a coarse “Recomp” goal label.

### Calories

1. Mifflin–St Jeor BMR from sex, age, height, weight.
2. Always × **1.55** (moderate / ~10k steps) → maintenance.
3. Tier delta: cut **−500**, maintain **0**, bulk **+500**.
4. Round target (and displayed maintenance) to nearest 25.

### Macros

- Protein: **1.0 g × bodyweight lb**
- Fat: **0.3 g × bodyweight lb**
- Carbs: `(calories − 4×protein − 9×fat) / 4` (floor at a sensible minimum)

Coach may override tier and macros before send; overrides regenerate meals.

## Backend

- Update `coaching_nutrition.py` (and call sites / fallbacks) to use moderate multiplier, tier deltas, new macro split, and intake-text tier inference.
- Plan-review draft generation uses the new estimator.
- Keep `ensure_job_meal_plan_for_approve`; UI must not enable Send until meal plan is complete and not dirty.
- Approve still persists nutrition targets + meal plan and notifies the client.

## Client app

No change to wait gate beyond ensuring program and nutrition stay hidden until `ready` (existing `pending_review` behavior).

## Out of scope

- Changing catalog Workouts/Nutrition library tabs.
- Client self-serve meal generation during wait.
- Redesigning post-delivery Client Diet editing.
