# Coach Plan Review Wizard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans task-by-task.

**Goal:** Step wizard (Program → Nutrition → Send) on web + mobile coach, with intake-inferred cut/maintain/bulk macros (moderate TDEE ±500, 1g protein/lb, 0.3g fat/lb) and meal generation before send.

**Architecture:** Update shared `coaching_nutrition` estimator; reuse existing plan-review + meal-plan APIs; replace Workout/Nutrition tabs with a two-step wizard in web `ProgramsPanel`/`BuildStep` and extend mobile `CoachProgramsScreen` with a nutrition step.

**Tech Stack:** Python FastAPI, React web, React Native mobile, existing meal_plan_ai.

## Global Constraints

- Always activity multiplier **1.55** for plan-review / intake estimates.
- Protein **1.0 g/lb**, fat **0.3 g/lb**, carbs fill remainder.
- Goal tiers only: cut (−500), maintain (0), bulk (+500).
- Clients wait until coach approve; do not auto-deliver nutrition early.
- Prefer existing components (`NutritionAgentPanel`, plan-review APIs) over new endpoints where possible.

---

### Task 1: Nutrition estimator + goal inference (API)

**Files:**
- `apps/api/app/services/coaching_nutrition.py`
- `apps/api/tests/test_coaching_nutrition.py` (create/extend)

- [ ] Add `infer_goal_tier_from_intake(goal, goal_detail, notes)` with cut/bulk keyword lists; free-text cut beats recomp label.
- [ ] Change defaults: `PROTEIN_G_PER_LB = 1.0`, `FAT_G_PER_LB = 0.3`, moderate multiplier constant `1.55`.
- [ ] Update `estimate_nutrition_targets` / `macros_for_calorie_target` / `estimate_targets_for_profile` to use tier deltas + moderate activity (ignore days_per_week for multiplier).
- [ ] Wire `_nutrition_fallback` / plan delivery to pass goal_detail/notes and use new macros.
- [ ] Unit tests for Dylan-like profile (~1964 cut, 185g protein, ~55g fat) and keyword inference.
- [ ] Run tests; commit.

### Task 2: Web wizard UI

**Files:**
- `apps/web/src/components/coaching/ProgramsPanel.tsx` (`BuildStep`)
- `apps/web/src/components/coaching/NutritionAgentPanel.tsx` (as needed)

- [ ] Replace workout/nutrition tabs with step state: `program` | `nutrition`.
- [ ] Step indicator + Next / Back / Send footers per design.
- [ ] Disable Send while meal plan generating or dirty; clear friendly error copy for the two known errors.
- [ ] Show inferred tier + why on nutrition step (from review payload if available).
- [ ] Commit.

### Task 3: Mobile coach wizard

**Files:**
- `apps/mobile/src/screens/coach/CoachProgramsScreen.tsx`
- Related nutrition API helpers in mobile lib

- [ ] Add Step 2 nutrition UI (macros + meal status + generate) using existing coach plan-review nutrition endpoints.
- [ ] Approve path must save nutrition + ensure meal plan (match web), not workout-only approve.
- [ ] Commit.

### Task 4: Client wait verification

**Files:**
- `apps/mobile/src/lib/coachingWaitState.ts` / gate components (verify only)

- [ ] Confirm `pending_review` still hides program/nutrition until ready; fix only if broken.
- [ ] Commit if changes needed.
