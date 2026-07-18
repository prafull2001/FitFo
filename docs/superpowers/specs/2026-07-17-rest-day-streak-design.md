# Rest-day streak check-in

## Problem

Workout streaks require a completed workout on consecutive local days. On intentional rest days, users often forget (or refuse) to log a fake session, so streaks break even when they are still training consistently.

## Goal

Let users with an active streak log a rest day from the workouts main hub so the streak continues, without counting that day as a real workout in totals or volume.

## Non-goals

- Streak freezes / protect tokens that skip days without a log
- Changing streak math beyond “a completed row on that local day counts”
- Rest-day celebrations, PRs, community wins, or friend streak-pass notifications
- Backfilling past rest days from the mobile UI (admin restore remains separate)

## Product behavior

### Visibility (workouts main hub — `SavedWorkoutsScreen`)

Show a bottom **“Log rest day”** action only when all are true:

1. Viewing today
2. Current streak > 0
3. No completed workout today (any type, including rest day)
4. No active in-progress workout

Otherwise hide the button.

### Interaction

1. User taps **Log rest day**
2. Short confirmation (keeps streak; not a workout)
3. App calls rest-day API
4. On success: refresh completed workouts; button hides; today shows a rest-logged state; streak updates
5. On failure: toast; button remains tappable

### History & stats

- Rest day appears in history as **“Rest day”** (lightweight row, not a sets/volume session card)
- Counts toward streak day sets (local timezone)
- Excluded from workout totals, volume, and FitFo score / adherence “real workout” counts
- Prefer also excluding `admin_streak_restore` from those same real-workout counts for consistency

### Same-day real workout after rest

If the user later completes a real workout the same day:

- Both rows may exist
- Streak still counts as one day
- Totals / volume count only the real workout
- History can show both; rest is secondary

## Approach

Dedicated rest-day check-in via a first-class API (not a client-only fake workout, not a separate check-in table).

Rationale: reuses existing streak bucketing on `completed_workouts`, while a stable `workout_type` / tag lets every consumer filter rest days out of real-workout metrics.

## API & data

### Endpoint

`POST /completed-workouts/rest-day` (authenticated)

Creates one completed workout for **today in the user’s profile timezone**:

| Field | Value |
| --- | --- |
| title | `Rest day` |
| exercises | `[]` |
| workout_plan.workout_type | `rest_day` |
| tags | includes `rest_day` |
| notes / summary | rest-day check-in copy |
| started_at / completed_at | timestamp within today’s local day |

### Rules

- If a **rest day** already exists for today → return that row (idempotent success).
- If a **real workout** already exists for today → reject with 409 (or equivalent clear error).
- Do **not** run friend streak-pass notifications, PR/wins posting, or celebration side effects used by normal workout completion.
- Streak leaderboard SQL can stay unchanged: any completed row on that local day still counts.

### Filtering

Mobile and API paths that compute “total workouts” / volume / score adherence must treat `rest_day` (and ideally `admin_streak_restore`) as non-workouts. Streak helpers continue to include them.

## Mobile integration

- Add API client helper for the rest-day endpoint
- Wire button + confirmation into `SavedWorkoutsScreen` bottom area
- Detect rest days via `workout_type` / tags for hub state and history presentation
- Update `getTotalWorkouts` (and related volume helpers) to exclude rest / admin-restore rows while `getStreakDays` includes them

## Edge cases

| Case | Behavior |
| --- | --- |
| Already logged real workout today | Button hidden; API rejects |
| Already logged rest day today | Button hidden; API idempotent or 409 |
| Streak is 0 | Button hidden |
| Active workout in progress | Button hidden |
| Offline / network error | Toast; retryable |
| Timezone mismatch | Use profile timezone (same as streak leaderboard) |

## Testing

- API: creates rest day; rejects duplicate today; skips wins / streak-pass side effects
- Mobile stats: rest day increments streak, not total workouts / volume
- Hub visibility matrix: streak + empty today → shown; no streak / already logged / active session → hidden

## Success criteria

- Users with an active streak can keep it on a rest day with one tap from the workouts hub
- Rest days are visible as rest, not inflated workout counts
- Leaderboard streak and local streak stay in sync after logging
