# DM Client Context panel — compact summary redesign

**Date:** 2026-07-10
**Status:** Approved (user picked "Minimal" layout)

## Problem

The client-context sidebar in coach direct messages
(`apps/web/src/components/coaching/DirectMessageClientContext.tsx`) is a wall of
text: full quotes of the last six client messages, a plan-status card, a
nutrition note, and eight intake fields. The coach can't see the client's basic
stats (age, height, weight) at a glance, and there's no way to jump to the
client's check-ins to view progress photos.

## Design (approved)

Panel content, top to bottom:

1. **Header** — name, email, Profile button (unchanged).
2. **Stat row** — three tiles: Age, Height (formatted `5'10"`), Weight.
   Sources, in priority order:
   - Age: `intake.extra.body_data.age` → `mobile.onboarding.age`
   - Height: `intake.extra.body_data.height_inches` → `mobile.onboarding.height_inches`
   - Weight: `cohort.weight_today.weight_lbs` → existing `bodyWeightLbs` fallback
     (intake body_data → weight trend → mobile onboarding)
   - A tile with no data shows `—`.
3. **Actions** — "View check-ins" (new) and "Open program editor" (existing).
   "View check-ins" deep-links to the existing client profile deep-dive on the
   Check-ins tab (`openClientProfile(clientId, "checkins")` in
   `CoachDashboard.tsx`), which already lists check-ins and opens
   `WeeklyCheckInDetailModal` with progress photos. No new check-in UI.
4. **Plan status** — existing one-line StatusPill (unchanged logic).
5. **Asked about** — topic chips only (Training plan, Nutrition, …). The full
   message quote cards are removed; the chat thread sits directly beside the
   panel.
6. **Goal line** — one line: `Goal · Experience · N days/wk` from the intake
   summary.

Removed: message highlight cards, nutrition preference field, the eight intake
Field cards, and the activity list (workouts/adherence/last-active). All of
that remains available in the full Profile view.

## Changes

- `apps/web/src/lib/directMessageClientContext.ts` — extend
  `buildDirectMessageProfileSummary` to return formatted `age`, `height`, and
  `weight` strings; add a `formatHeightInches` helper.
- `apps/web/src/components/coaching/DirectMessageClientContext.tsx` — new
  layout per above; new optional `onOpenCheckIns` prop.
- `apps/web/src/components/coaching/CoachMessagesPanel.tsx` — thread a new
  optional `onOpenClientCheckIns` prop through `DirectClientChat` to the
  context panel.
- `apps/web/src/components/coaching/CoachDashboard.tsx` — pass
  `onOpenClientCheckIns={(id) => openClientProfile(id, "checkins")}`.

## Testing

- Unit tests (vitest) in `directMessageClientContext.test.ts` for the new
  summary fields: body_data present, mobile fallback, missing data, height
  formatting (70 → `5'10"`, string passthrough).
- Manual: open coach messages, select a client, confirm stat row renders and
  "View check-ins" lands on the Check-ins tab of the client profile.
