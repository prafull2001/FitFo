# Today: Workouts back chip + coach header

## Goal

Make leaving Today back to Workouts obvious, and surface the coach identity on Today (not just a silent avatar).

## Layout (top → bottom)

1. **← Workouts** — compact orange-bordered chip, left-aligned, only when `onBackToWorkouts` is set. Sits above the greeting.
2. **Greeting** — “Good morning, …” + week subtitle. Remove the right-side avatar cluster (coach identity moves below).
3. **HubCoachHeader** — reuse existing orange “Your coach(es)” banner (avatars + name + message affordance). Tap opens Coach tab; message button opens Coach tab (same destination for v1).
4. Existing hero / rings / week cards unchanged.

## Data

- Pass primary hub entitlement coach (+ community name when available) into `TodayScreen`.
- If no hub coach yet, omit the header (no empty orange bar).

## Out of scope

- Opening direct chat from Today’s message button (can wire later via pending chat).
- Changing bottom nav or other tabs.
