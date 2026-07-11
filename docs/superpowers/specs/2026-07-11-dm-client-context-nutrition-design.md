# DM Client Context panel — highlighted stats + maintenance & macros

**Date:** 2026-07-11
**Status:** Approved

## Problem

The coach direct-message client-context sidebar
(`apps/web/src/components/coaching/DirectMessageClientContext.tsx`) is hard to
scan. The coach wants, at a glance while messaging a client:

1. The client's **age, height, weight** highlighted.
2. Their estimated **maintenance calories**.
3. A simple macro split anchored at maintenance: **1 g protein/lb**,
   **0.3 g fat/lb**, **remaining calories as carbs**.

The current panel also carries clutter (recent-message topic chips, a free-text
goal line, nutrition-preference text) that makes it noisy.

## Design (approved)

Panel content, top to bottom:

1. **Header** — name, email, Profile button (unchanged).
2. **Hero stat row** — three highlighted tiles: Age, Height (`5'10"`), Weight.
   This is the visual anchor. A tile with no data shows `—`.
3. **Nutrition card** — the new centerpiece:
   - Big **Maintenance** number, e.g. `2,450 kcal / day`.
   - Tiny subline showing the basis, e.g. `Mifflin-St Jeor · 4 days/wk`.
   - Three macro rows — Protein, Carbs, Fat — each with grams and a thin
     proportion bar (bar width = that macro's share of total calories).
   - When age **or** height is missing, replace the numbers with a subtle
     placeholder: "Add age & height to calculate targets."
4. **Actions** — "View check-ins" and "Open program editor" (unchanged).
5. **Plan status** — existing one-line StatusPill (unchanged).

**Removed:** the "Asked about" topic chips, the free-text goal line, and the
nutrition-preference text. All remain available in the full Profile view.

## Calculation

Mirrors the existing backend math in
`apps/api/app/services/coaching_nutrition.py` for consistency, then applies the
coach's macro split instead of the backend goal-tier deltas.

```
LB_PER_KG = 2.205 ; INCH_TO_CM = 2.54
BMR (Mifflin-St Jeor):
    10·(lb/2.205) + 6.25·(in·2.54) − 5·age + sexTerm
    sexTerm = { male:+5, female:−161, unknown:−78 }
activityMult(days): 3→1.375, 4→1.45, 5→1.55, ≥6→1.65, else 1.3
maintenance = roundTo25( BMR × activityMult )

protein_g = round(weight_lbs × 1.0)     // ×4 kcal
fat_g     = round(weight_lbs × 0.3)     // ×9 kcal
carbs_g   = round(max(0, (maintenance − protein_g·4 − fat_g·9) / 4))
```

Targets require weight, age, and height. Sex is read from
`mobile.onboarding.sex`; if absent it uses the neutral midpoint term so a
number still renders. Missing weight/age/height → the placeholder state.

### Data sources (all from the existing `fetchClientDeepDive` payload)

- Age: `intake.extra.body_data.age` → `mobile.onboarding.age`
- Height (in): `intake.extra.body_data.height_inches` → `mobile.onboarding.height_inches`
- Weight (lb): `cohort.weight_today.weight_lbs` → `intake.extra.body_data.weight_lbs`
  → latest `deep.weight[]` trend → `mobile.onboarding.weight_lbs`
- Sex: `mobile.onboarding.sex`
- Training days: `mobile.onboarding.days_per_week` → parsed from the intake summary's `daysPerWeek`

No new API call and no persistence — this is a live, at-a-glance estimate for
the coach, distinct from the client's saved nutrition targets.

## Changes

- `apps/web/src/lib/directMessageClientContext.ts` — add numeric getters
  (weight/height/age/sex/days) and a pure `computeNutritionTargets()` returning
  `{ bmr, maintenance, protein, fat, carbs, activityMult, sexKnown }` or `null`
  when required inputs are missing.
- `apps/web/src/components/coaching/DirectMessageClientContext.tsx` — new layout
  and nutrition card; remove topic chips / goal line.
- `apps/web/src/lib/directMessageClientContext.test.ts` — unit tests for the
  calc (male/female/unknown sex, missing data, macro math, rounding).

Scope is the web coach panel. The mobile `CoachClientScreen.tsx` is out of scope.

## Testing

- Unit tests (vitest) for `computeNutritionTargets` covering: full male client,
  female sex term, unknown sex midpoint, missing height/age (returns null),
  activity multiplier by days, and the protein/fat/carbs split + rounding.
- Manual: open coach messages → select a client → confirm the stat row and
  maintenance/macros render, and the placeholder shows when age/height are absent.
