# Schedule Coaching Week Modal

**Date:** 2026-07-19  
**Status:** Implemented  
**Surface:** Mobile Coaching → Training plan → Schedule week / Edit schedule

## Problem

Today, **Schedule week ›** on `HubPlanScreen` immediately calls `POST /coaching/client/schedule-program` with no UI. The API places workouts using stored `weekday` metadata or a Mon–Fri fallback. Athletes with 1–6 training days per week cannot choose (or later edit) which calendar days each session lands on.

## Goals

- Let the athlete map **each training workout** for the current program week to a **weekday** (Mon–Sun).
- Support **1–6** workouts per week (plan-dependent; skip rest days with zero exercises).
- Allow **edit**: reopen the same modal and replace that week’s Coaching calendar rows.
- Keep backward compatibility when `assignments` is omitted (auto-placement unchanged).

## Non-goals

- Per-workout time picking (keep default 07:00).
- Changing program content or intake `training_days` from this modal.
- Scheduling non-coaching FitFo workouts.
- Drag-and-drop or multi-week batch scheduling.

## UX

### Entry

- Training plan header action next to `Week {n} of {total}`:
  - **Schedule week ›** when no Coaching-badged scheduled rows exist for that week.
  - **Edit schedule ›** when at least one Coaching session is already on the calendar for that week.
- Tapping opens a **full-screen modal** (not a bottom sheet). Do not POST until Save.

### Modal layout

- Title: **Schedule week** or **Edit schedule**.
- Subtitle: short line, e.g. `Week {n} · assign a day for each workout`.
- Body: one row per training workout (1–6):
  - Workout name (e.g. Full Body A) + light meta (exercise count / ~minutes if already available).
  - Mon–Sun chip row; selected chip highlighted.
- Footer: **Cancel** + primary **Save** (disabled until every workout has a weekday).

### Interaction rules

- Exactly one weekday per workout; all workouts must be assigned before Save enables.
- **No two workouts on the same day.** Tapping a day already used by another workout **reassigns** that day to the current workout and clears the previous workout’s selection (fast swap UX).
- Prefill when editing: from existing Coaching scheduled rows for that week (map calendar date → weekday). If a session has no matching row yet, leave unassigned.
- Rest workouts (`exercises.length === 0`) are not listed.
- On Save success: dismiss modal, refresh scheduled workouts + coaching me.
- On API failure: keep modal open; show inline error.
- If the week has zero training workouts: do not open the modal; leave the CTA disabled or no-op.

## API

### Extend existing endpoint

`POST /coaching/client/schedule-program`

**Request (extended):**

```json
{
  "week": 1,
  "assignments": [
    { "day": 1, "weekday": 0 },
    { "day": 2, "weekday": 3 }
  ]
}
```

| Field | Meaning |
|-------|---------|
| `week` | Program week number (existing; 1–52) |
| `assignments` | Optional. When present, explicit placement. |
| `assignments[].day` | Program session index for that week’s training workout (matches workout `day`, or 1-based order among training workouts). |
| `assignments[].weekday` | `0=Mon` … `6=Sun` |

**Validation when `assignments` is present:**

- Length equals number of training workouts for that week (1–6).
- Each `weekday` in `0..6`.
- All weekdays unique.
- Each `day` maps to exactly one training workout; reject unknown/duplicate `day`.

**Behavior:**

- With valid `assignments`: compute calendar dates for that program week’s anchor week, place each workout on its weekday; cancel existing Coaching rows for that week first (same idempotent replace as today).
- Without `assignments`: keep current auto-placement (`weekday` metadata or Mon–Fri pack).
- Response unchanged in shape: `{ scheduled_count, scheduled? }`.

### Anchor week

Reuse existing anchoring in `coaching_program_schedule.schedule_program_week` (program `start_date` for week 1; otherwise today + 7×(week−1)). Assignments only choose the weekday within that week’s Mon–Sun window.

## Mobile architecture

| Piece | Role |
|-------|------|
| `ScheduleCoachingWeekModal` (new) | Full-screen assign UI |
| `HubPlanScreen` | Open modal; CTA label Schedule vs Edit |
| `App.tsx` / coaching tab wiring | Pass week workouts, existing scheduled rows, save handler |
| `scheduleCoachingProgramWeek` in `api.ts` | Accept optional `assignments` in body |

Detection of “already scheduled” for CTA label: any scheduled workout with `badge_label === "Coaching"` whose `meta_right` / plan notes indicate the current week (or date falls in that week’s date range). Prefer the same week-matching heuristic the cancel path already uses server-side if exposed; otherwise date-range within the computed week.

## Errors

| Case | UX |
|------|-----|
| Incomplete assignments | Save disabled + hint |
| Duplicate weekday (client) | Prevented by reassign rule |
| Invalid assignments (server) | 400; show safe message in modal |
| `not_linked` / `no_program` | 403/404; show existing coaching error copy |
| Network / 5xx | Inline retryable error |

## Testing

**API (required):**

1. 2-workout week with Mon+Thu assignments → correct dates.
2. 1-workout and 6-workout assignment sets succeed.
3. Duplicate weekday → 400.
4. Wrong count / unknown `day` → 400.
5. Omit `assignments` → legacy placement still works.
6. Second call with different assignments replaces prior Coaching rows for that week (no duplicates).

**Mobile:** manual TestFlight path — open Schedule week, assign, save, confirm calendar; Edit schedule, change a day, save again.

## Out of scope follow-ups

- Optional time-of-day per session.
- Persisting preferred weekdays back into intake.
- Push notification when coach regenerates the week and clears athlete picks.

## Spec self-review

- No placeholders left for product decisions (B mapping, full-screen modal, reassign-on-conflict, optional API `assignments`).
- Scoped to coaching week scheduling only; does not touch OTP/Telnyx or unrelated coach hub work.
- Compatible with existing `schedule_program_week` cancel-and-rewrite idempotency.
