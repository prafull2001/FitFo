# Check-in Hub & 2-stage check-in — design

**Date:** 2026-07-15
**Source design:** Claude Design `Check-in Hub.dc.html` (project `80f70a68-b77a-44da-819f-503faf2e40d1`)
**Surface:** client-facing Coach Hub, mobile app (`apps/mobile`) + coaching API (`apps/api`)

## Goal

Tapping the **Check-in** card in the Coach Hub no longer opens the form directly.
It opens a **Check-in Hub**: a landing screen showing the client's weight trend and
recent progress photos, with a prominent CTA to start a check-in. The check-in
itself is restructured into two stages: **Stage 1** (progress photos, then weight)
and **Stage 2** (the weekly questionnaire — one question per page, tap-to-advance).

We keep all existing questionnaire fields (nothing is dropped from the coach-facing
data); we only restructure how they are collected.

## Flow

```
Coach Hub "Check-in" card
        │  (opens WeeklyCheckInScreen, which now lands on the hub)
        ▼
[ Check-in Hub ]  ── Start check-in ──►  [ Stage 1 ]  photos → weight
        ▲                                     │
        │                                     ▼
   Let's go / back                       [ Stage 2 ]  7 questions, 1/page, tap-advance
        │                                     │
        └──────────── [ Success recap ] ◄── Submit
```

Modes live inside `WeeklyCheckInScreen`: `hub` (new default landing), `form`
(the two-stage wizard), `summary` (success recap / already-submitted state).
`CoachHub` wiring is unchanged — it still opens `WeeklyCheckInScreen`; the screen
decides to land on the hub.

## 1. Check-in Hub screen (`CheckInHubScreen.tsx`, new)

Pure presentational component given `status`, `history`, `themeMode`, `onStart`,
`onBack`, `coachName`. Sections (top→bottom), per the design:

- **Gradient hero CTA.** Kicker ("READY FOR WEEK N?"), title "Weekly check-in",
  meta line ("Due in 2 days · about a minute · photos + weight"), and a
  **Start check-in** button. When already submitted this period, hero flips to a
  submitted state ("Checked in · next opens in N days") and drops the Start CTA.
- **Weight card.** Latest weight + unit, a **sparkline** (react-native-svg) built
  from the weights across history, and a "−X lbs since start" delta (latest −
  earliest recorded weight). Hidden/simplified gracefully when <2 weights exist.
- **Progress photos card.** 2×2 grid of the most recent weeks (front photo as the
  tile image, week label + date + photo count overlay), "See all". Empty state
  when there are no past photos.

Sparkline is a small local helper using `Svg/Path/Defs/LinearGradient/Stop`
(pattern already used in `HubGridCard.tsx`). No new dependency.

## 2. Data — new client history endpoint

The client API currently exposes only `status` (latest record) and `{id}`. The hub
needs history. We add a list endpoint (entitlement-gated, reusing the existing
private `_checkins_for_client`).

**Backend** (`apps/api`):
- `coaching_checkins.list_for_client(profile_id, coach_id, *, limit=12)` →
  `require_entitlement`, then `_checkins_for_client(client_id)`, normalize photos,
  slim each row to `{ id, weight, photo_urls, week_start_date, submitted_at }`,
  newest first, capped at `limit`.
- `GET /coaching/client/checkins?coach_id=…` in `coaching_client.py` → returns the
  list. Placed alongside `/checkins/status` (distinct path from `/checkins/{id}`,
  no routing conflict).

**Mobile** (`apps/mobile/src/lib/api.ts`):
- `WeeklyCheckInHistoryItem` = `{ id; weight: number|null; photo_urls: Array<string|WeeklyCheckInPhoto>; week_start_date: string; submitted_at: string|null }`.
- `listWeeklyCheckIns(accessToken, coachId): Promise<WeeklyCheckInHistoryItem[]>` →
  `GET /coaching/client/checkins?coach_id=…`.

Derived on the client:
- **weights series** = history (oldest→newest) with non-null weight.
- **since-start delta** = latest weight − earliest weight.
- **weeks in** = count of submitted history records.
- **photo grid** = most recent records that have photos.

## 3. Restructured wizard (`WeeklyCheckInScreen.tsx`)

Step model becomes stage-aware. `feel` splits into three single-tap rating pages.

```
Stage 1 (Continue button): photos, weight
Stage 2 (tap-advance):     training, pain, fatigue, soreness, energy,
                           schedule, exercise, focus, notes
```

Per-step footer control:
- `photos`: full-width **Continue** (disabled until front/side/back filled).
- `weight`: full-width **Continue** (disabled until a valid weight is entered).
- single-choice (`training`, `fatigue`, `soreness`, `energy`): **no footer button** —
  tapping an option sets the value and auto-advances.
- text / multi-select (`pain`, `schedule`, `exercise`, `focus`): compact inline
  **Next** pill, disabled until answered. `pain` defaults to "No pain issues";
  `schedule` offers a "No changes" chip so it stays answerable when nothing changed.
- last step (`notes`): full-width **Submit check-in** (disabled until notes are filled).

Every question is required — there is no Skip.

Navigation:
- **Back** = header chevron; goes to previous step, or closes at step 0 (to the hub
  if we came from the hub, else out).
- Continuous progress bar across all 11 pages, caption shows the stage +
  within-stage position (e.g. "Stage 2 · 3 of 9").

Submit payload and API calls are unchanged (`submitWeeklyCheckIn` /
`updateWeeklyCheckIn` with the same `buildQuestionnaire()`).

## 4. Success recap (`SubmittedView`)

Match the design: a "N progress photos added" line, then three stat tiles —
**weight now**, **−X since W1**, **weeks in** — using history-derived values. Keep
the "Next week's goal" card when the client filled `focus`. Existing entrance
animation retained.

## Testing / verification

- Pure helpers (since-start delta, weeks-in, sparkline point mapping) extracted so
  they can be unit-tested without rendering; extend `coachHub.test.ts` or a new
  test module.
- Follow the repo's mobile verification approach: filtered `tsc` on touched files +
  `expo export` (never a bare full-repo `tsc`/`vitest`, which have known
  pre-existing baselines).
- Backend: the new service function is small and reuses tested helpers; sanity-check
  the route returns a list shape.

## Out of scope

- No changes to the coach-facing check-in review.
- No "See all photos" gallery screen yet (button is present; wiring can be a
  follow-up — it can reuse existing progress-photo viewers).
- No weight-entry-only flow outside the check-in.
</content>
</invoke>
