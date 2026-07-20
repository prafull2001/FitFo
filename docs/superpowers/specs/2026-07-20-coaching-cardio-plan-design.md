# Coaching Cardio Plan

**Date:** 2026-07-20  
**Status:** Implemented (v1)  
**Surfaces:** Coach web program editor · Mobile Coaching → Training plan (Cardio)

## Problem

Coaches can build lifting (Program) and nutrition, but there is no first-class place to prescribe cardio days. Athletes have no Cardio tab on the training plan to run a scheduled session, adjust duration, or log completion. Manual `coaching_cardio_logs` exists for ad-hoc logs; it is not driven by a coach prescription or a timer UX.

## Goals

- Coach editor stepper: **1 Program → 2 Cardio → 3 Nutrition**.
- Coach schedules **which weekdays** get cardio for the current program week, plus **what** (modality), **how much** (duration minutes), and **notes**.
- Athlete Training plan exposes a **Cardio** view (alongside Program).
- Athlete can **edit the cardio schedule** (move days) when needed.
- Athlete can **start** a cardio session: countdown/up timer based on coach duration, with **±1 min** and **±5 min**, then **log** the completed session.
- Logged sessions appear in existing coach-visible cardio history (`coaching_cardio_logs`).

## Non-goals (v1)

- Distance, HR, calories, or zone targets beyond free-text notes.
- AI auto-generating cardio from intake.
- Cardio embedded inside a strength workout session.
- Multi-week distinct cardio plans (v1: same week template repeats / copies with the program week).
- Bottom-nav fifth tab (Cardio lives inside Plan, not a new CoachingSection).

## Data model

Store cardio on each **program week** alongside `workouts`:

```ts
type CardioWeekday = 0 | 1 | 2 | 3 | 4 | 5 | 6; // Mon=0 … Sun=6

interface ProgramCardioSession {
  /** Stable id within the week for schedule edits + logging. */
  id: string;
  weekday: CardioWeekday;
  modality: string;      // "what" — e.g. "Zone 2 bike", "Treadmill walk"
  duration_min: number;  // coach-prescribed minutes (> 0)
  notes?: string;
}

interface ProgramWeek {
  // existing fields…
  workouts: ProgramWorkout[];
  cardio?: ProgramCardioSession[];  // NEW; omit or [] = no cardio this week
}
```

- Empty / missing `cardio` = skip (valid; coach can leave step 2 empty).
- Same modality/duration/notes may apply to multiple weekdays by creating one session per weekday (v1: each weekday is its own session row sharing coach fields when bulk-filled in the UI).
- Client schedule edits only change `weekday` (and persist via client schedule API); they do not edit modality/duration/notes.

### Logging

Reuse `coaching_cardio_logs`:

| Field | Source |
|-------|--------|
| `client_id` | roster |
| `date` | calendar date of the session (scheduled weekday in current week) |
| `modality` | from prescription |
| `duration_min` | **actual** timer minutes after ± adjustments |
| `notes` | prescription notes (optional append of client note later) |
| intensity / distance / hr / calories | unused in v1 |

Optional metadata in notes or a future column: `program_cardio_id` + `week` for dedupe (“already done this slot”). v1 may encode lightly in `notes` prefix or add nullable `source_cardio_id` / `program_week` columns if easy; prefer a small SQL migration for `source_cardio_id text null` + `program_week int null` so the UI can mark sessions complete.

## Coach UX (web `ProgramsPanel`)

### Stepper

Replace two-step editor tabs with:

1. **Program** (existing workout editor)
2. **Cardio** (new)
3. **Nutrition** (existing)

Caption on Cardio: e.g. “Pick days, then set what / how long / notes.”

Continue from Program → Cardio → Nutrition. Back navigates in reverse. Skip Cardio allowed (Continue with zero days).

### Cardio step layout

- **Weekday chips** Mon–Sun: toggle which days get cardio.
- When ≥1 day selected, show fields (shared prescription applied to each selected day in v1):
  - **What cardio** — text input
  - **How much** — minutes (number), default 20
  - **Notes** — textarea
- Selecting additional days copies the current what/how much/notes onto new session rows.
- Deselecting a day removes that session.
- Persist into draft week `cardio[]` on mutate/save with the rest of the program.

### Validation

- If any day selected: modality non-empty, `duration_min` between 5 and 180.
- Zero days: valid (no cardio).

## Athlete UX (mobile)

### Training plan — Program | Cardio

On `HubPlanScreen` (Training plan), add a segmented control under the week header:

- **Program** — existing lifting week UI
- **Cardio** — this week’s cardio sessions

If `cardio` is empty for the week, Cardio tab shows empty state: “No cardio scheduled this week.”

### Cardio list

Each session card:

- Weekday label (e.g. Tue)
- Modality + duration (e.g. Zone 2 bike · 20 min)
- Notes (if any)
- Status: Up next / Done (from logs matching date + source)
- Primary: **Start** (or **Done** if logged)

Header action (mirror lifting): **Edit schedule ›** when sessions exist.

### Edit schedule

Full-screen modal (reuse patterns from schedule-coaching-week modal):

- One row per cardio session (modality + duration)
- Mon–Sun chips; no two sessions on the same weekday (swap on conflict)
- Save → client API updates weekdays for this week’s cardio assignments

### Timer session

Full-screen (or immersive) timer:

- Title: modality
- Subtitle: coach notes (if any)
- Large remaining / elapsed display; v1 = **count up** toward target, with target line (“Goal 20:00”)
- Controls: **−5 · −1 · +1 · +5** (minutes); clamp target between 5 and 180; adjusting updates the goal the log will use
- **Start / Pause**
- **Finish** → confirm → POST log with `duration_min` = elapsed minutes (rounded) or the adjusted target if they finish early by choice — **v1 rule:** log **elapsed** minutes (min 1), modality, date, notes from prescription; mark slot complete
- Back/cancel without finish does not log

## API

### Program payload

Existing create/update program endpoints accept `weeks[].cardio` array (passthrough JSON on program document). No separate coach cardio endpoint required if weeks are already free-form JSON.

### Client: schedule cardio weekdays

`POST /coaching/client/schedule-cardio` (new) or extend schedule-program with a `cardio_assignments` field:

```json
{
  "week": 1,
  "assignments": [
    { "id": "c1", "weekday": 1 },
    { "id": "c2", "weekday": 3 }
  ]
}
```

- Updates `weekday` on matching `cardio[].id` for that week on the client-visible program (same persistence pattern as workout weekday metadata / calendar sync if applicable).
- If cardio sessions are calendar-synced later, replace Coaching-cardio rows for that week; v1 may only mutate program JSON + show on Plan without Today calendar rows (acceptable if documented). Prefer mutating program week cardio weekdays stored on the assigned program.

### Client: log cardio from timer

`POST /coaching/client/cardio-logs` (or wire existing coaching cardio log path):

```json
{
  "date": "2026-07-22",
  "modality": "Zone 2 bike",
  "duration_min": 22,
  "notes": "Stay conversational",
  "source_cardio_id": "c1",
  "program_week": 1
}
```

Auth: profile JWT; resolve client_id; insert `coaching_cardio_logs`.

### Client: read

Expose `weeks[].cardio` on `/coaching/client/me` program payload (already returns weeks). Expose recent `cardio_logs` if not already on me/hub (cohort already reads them for coach).

## Mobile types / wiring

- Extend `CoachingProgram` week type with `cardio?: …`
- `HubPlanScreen`: segment + Cardio list + schedule modal + start → timer screen
- App navigation: open cardio timer similar to `onStartCoachingWorkout`

## Testing

- Web: stepper shows 3 steps; cardio draft round-trips save/load; empty cardio allowed.
- API: program with cardio sessions validates; schedule assignments remap weekdays; log creates row with duration.
- Mobile unit: duration clamp ±1/±5; schedule conflict swap; empty week empty state.

## Rollout

- Backward compatible: programs without `cardio` behave as today.
- Coach must open Cardio step once to add sessions; existing assigned programs stay empty until edited.

## Open points (resolved for v1)

| Topic | Decision |
|-------|----------|
| Frequency model | Coach picks weekdays |
| Client reschedule | Yes, edit schedule modal |
| Athlete start UX | Timer with ±1 / ±5; log on finish |
| Shared vs per-day prescription fields | Shared what/how much/notes applied to each selected day |
| Calendar Today sync | Optional follow-up; Plan Cardio tab is source of truth in v1 |
