# Client Daily Coaching Dashboard (P0)

Date: 2026-07-16  
Status: Approved (Approach A — reshape CoachHub)  
Scope: P0 slices 1–5

## Goal

Reshape the existing mobile **CoachHub** into the client’s daily coaching command center so a member can answer:

1. What do I need to do today?
2. Am I on track?
3. What should I focus on next?

Preserve tabs **Hub · Plan · Nutrition · Discover**. Do **not** add a new top-level Today tab or a second dashboard route. Community, calls, announcements, and chat stay reachable but visually secondary.

## Existing architecture reused

| Layer | Reuse |
|---|---|
| Nav | `CoachingSectionNav` + `CoachingTabScreen` (`hub` / `plan` / `nutrition` / `discover`) |
| Hub shell | `CoachHub.tsx` — keep sub-views (check-in, live, chat, plan, manage) |
| Plan | `HubPlanScreen` / `HubPlanCard` + `coaching_programs` weeks jsonb |
| Nutrition | `HubNutritionScreen` + `GET /coaching/client/nutrition` |
| Check-ins | `WeeklyCheckInScreen` / `CheckInHubScreen` + `coaching_checkins` |
| Messaging | `NativeCoachChatScreen` + `coaching_chat_messages` |
| Client me | `GET /coaching/client/me` (`get_me`) for program, week, sessions, targets |
| Coach profile | Web `ClientProfilePage` + `GET /coaching/me-cohort?client_id=` |
| Workout logging | Existing start/complete + `coaching_workout_sessions` / `coaching_workout_logs` |

## Final P0 information architecture

### Client Hub (Slice 1)

```
Header          coach / program · week · phase · goal · latest coach update
Today card      today’s workout · start/continue · rest · completed
Daily targets   calories · protein · steps · water · optional cardio
Next action     one contextual primary CTA
Weekly progress workouts · nutrition adherence · steps · weight · check-in due
─────────────── visual break ───────────────
Coach & community  check-in · calls · chat links · leaderboard · membership
```

Plan / Nutrition / Discover tabs unchanged in purpose (Plan = full week, Nutrition = full logging).

### Weekly check-in (Slice 2)

Prefill objective week stats from logs; ask only for subjective fields FitFo cannot infer.

### Coach review (Slice 3)

Modern check-in gains review fields; coach reviews objective + subjective, writes feedback, adjusts targets/program, sends review.

### Coach client profile (Slice 4)

Existing route; Overview becomes decision cockpit; finish stubs; Messages keep client context.

### Feedback loop (Slice 5)

Submit → coach queue → review → adjustments → client “review ready” → Hub uses new targets.

## Sources of truth (confirmed)

| Data | Source | Notes |
|---|---|---|
| Weekly check-ins | **`coaching_checkins`** | Modern only |
| Training plan | **`coaching_programs`** + **`coaching_program_versions`** | Active assigned program |
| Nutrition targets | **`coaching_nutrition_targets`** | |
| Workout completion | **`coaching_workout_sessions`** + **`coaching_workout_logs`** | |
| Nutrition / water / steps | **`coaching_nutrition_logs`**, **`coaching_water_logs`**, **`coaching_steps_logs`** | |
| Weight | **`coaching_weight_logs`** + check-in `weight` | Daily vs weekly |
| Messaging | **`coaching_chat_messages`** | Native chat |

### Do not extend (legacy)

- `coaching_daily_checkins`
- `coaching_weekly_check_ins`
- `coaching_messages`
- `coaching_community_posts` (legacy flat feed)

## Database / API changes

### Slice 1

- **No migration.**
- **New read aggregator:** `GET /coaching/client/daily-dashboard?coach_id=`  
  Composes existing tables/services. Does not become a write source of truth.
- Payload sections: `header`, `today_workout`, `daily_targets`, `next_action`, `weekly_progress`, `availability` (loading/empty flags).

### Slice 2

- Prefer compute-on-read prefill in check-in status/detail (no duplicate tables).
- May extend `questionnaire` jsonb keys for subjective-only fields; keep objective summary in API response, not re-stored as authority when logs exist.

### Slice 3

Migration on **`coaching_checkins` only** (additive, nullable):

- `coach_feedback` text
- `coach_adjustments` jsonb
- `reviewed_at` timestamptz
- `reviewed_by` uuid
- `client_viewed_at` timestamptz

Derived client-facing states: Submitted → Awaiting coach review → Reviewed → Updated plan available → Viewed by client.

### Slices 4–5

Reuse cohort deep-dive + Hub aggregator; wire notifications/banners from review fields. No parallel dashboard tables.

## Files (primary)

### Slice 1

- Create: `apps/api/app/services/coaching_daily_dashboard.py`
- Create: `apps/api/tests/test_coaching_daily_dashboard.py`
- Modify: `apps/api/app/routers/coaching_client.py`
- Create: mobile Hub daily section components under `apps/mobile/src/components/coachhub/`
- Modify: `CoachHub.tsx`, `apps/mobile/src/lib/api.ts`, helpers in `coachHub.ts` as needed

### Later slices

- Slice 2: `coaching_checkins.py`, `WeeklyCheckInScreen.tsx`, check-in tests
- Slice 3: new SQL migration `149_*`, coach review API + web `ClientProfilePage` / check-in modal
- Slice 4: web Overview cockpit
- Slice 5: review send + client “review ready” + Hub consumption of new targets

## Slice 1 behavior notes

- **Today’s workout:** current program week; prefer workout whose `day` matches ISO weekday (Mon=1); else next incomplete trainable session; rest when no exercises / none remaining; completed when matching session logged for that week+day.
- **Continue workout:** only when the app can detect an in-progress coaching session; otherwise Start / Completed / Rest.
- **On-track:** simple threshold (≥90% of target = on track for macros/steps/water; workouts = completed vs planned this week).
- **Next action priority:** incomplete workout → finish protein (if materially behind) → log meal (if no food logs) → weekly check-in due → review updated plan → else “You’re on track”.
- **Cardio target:** include only when a real target exists (e.g. client `cardio_minutes_per_week` / supported field); otherwise omit.
- **Latest coach update:** latest announcement snippet or reviewed check-in feedback when present; empty state when none.
- **Real data only** with loading / empty / unavailable / error states.

## Acceptance criteria (P0)

1. Hub answers the three daily questions without a new tab.
2. Community/chat/calls remain functional below the daily block.
3. Plan, Nutrition, Discover, workout logging, and messaging still work.
4. No new duplicate sources of truth; no legacy table extensions.
5. Check-in prefill is objective-from-logs; subjective questions only for client input.
6. Coach can review, respond, adjust targets/plan, and send; client sees review + Hub reflects new targets.
7. Migrations additive and backwards compatible; critical API/state transitions tested.
8. Commits grouped by vertical slice.

## Progress

### Slice 1 — done
- `GET /coaching/client/daily-dashboard`
- Hub daily command center UI above community actions
- Tests: `test_coaching_daily_dashboard.py` (11)

### Slice 2 — done
- `week_prefill` on check-in status
- Server merges objective questionnaire fields on submit
- Mobile check-in: week summary + subjective-only wizard
- Tests: `test_week_prefill_objective_fields` + existing check-in suite

### Slice 3 — done (core)
- Migration `149_coaching_checkin_review.sql`
- Coach `POST /coaching/checkins/{id}/review`
- Client `POST /coaching/client/checkins/{id}/viewed`
- Review states + web check-in modal review form

### Slice 4 — partial / deferred
- Overview cockpit not fully rebuilt this pass; existing Overview + Check-ins review path remain
- Finish stub tabs still recommended as follow-up

### Slice 5 — done (core loop)
- Hub surfaces `latest_review` + “Your weekly review is ready” next action
- Daily dashboard reflects reviewed feedback; targets still come from existing nutrition targets source of truth after coach edits Diet panel

## Out of scope (P0)

- Broad visual redesign outside Hub/check-in/profile coaching flow
- New top-level Today tab
- Recreating spreadsheet PDF check-ins
- Reviving Whop-only or legacy messaging as primary
