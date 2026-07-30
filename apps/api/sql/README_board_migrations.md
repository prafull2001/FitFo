# Admin data board — migrations 213–223

The board lives at `/admin/board` (default tab: **Daily**). Eleven sections, each
backed by one SQL RPC, one Python service (`app/services/board_<slug>.py`), and
one React section (`apps/web/src/components/admin/board/sections/`). The router
`app/routers/admin_board.py` imports each service lazily, so a section that
fails degrades to a single card instead of taking down the page.

Every migration here was executed against a throwaway Postgres 16 before being
committed: applied to an empty database, then to a seeded one, with `p_days` ∈
{1, 30, 365, 0, -5, 99999, NULL}, and with `RETURNS TABLE` column counts checked
positionally against the final `SELECT`. **They were not applied to Supabase.**

---

## Apply order

**Migrations 210, 211 and 212 must be applied first.** They were pending before
this work started, and four board migrations reference their tables *unguarded* —
meaning `CREATE FUNCTION` fails outright, because a `language sql` body is
validated against the catalog at creation time.

```
1. 210_viral_social_feed.sql        (any order among these three)
2. 211_streak_freeze.sql
3. 212_community_growth_metrics.sql
4. 213 … 223                        (any order among themselves)
5. 226_board_all_time_window.sql    (after 213-223 if already applied; raises window cap 365→9999)

213_board_executive.sql, 214_board_growth.sql, 216_board_churn.sql,
217_board_screens.sql, and 221_board_community.sql each create
`real_completed_workouts` inline at the top (so none require 224 first).
224_board_real_workout.sql is the same view for standalone apply.

### Dependency map (empirically verified by drop-and-reapply)

| Migration | Depends on | Guarded? | Fails to apply if absent? |
|---|---|---|---|
| 213 executive | `user_daily_activity` (212) | no | **yes** |
| 214 growth | — | n/a | no |
| 215 retention | `user_daily_activity` (212), `profile_streak_freezes` (211) | no | **yes** (either) |
| 216 churn | `coaching_subscription_pauses` (036, PARKED) | yes — `to_regclass` + `EXECUTE` | no |
| 217 screens | `dm_messages` (210) | yes — `to_regclass` + `EXECUTE` | no |
| 218 engagement | `profile_streak_freezes` (211) | no | **yes** |
| 219 monetization | — | n/a | no |
| 220 coaching | `coaching_tier_configs`, `coaching_clients.tier_changed_at` (036, PARKED) | yes — see note | no |
| 221 community | 210 tables + `challenges.*` / `profiles.location_*` columns | yes — `to_regclass` + `EXCEPTION WHEN undefined_column` | no |
| 222 reliability | — | n/a | no |
| 223 daily | `user_daily_activity` (212) | no | **yes** |
| 224 real-workout view | — | n/a | no — optional; inlined in 213/214/216/217/221 |

213/215/218/223 are intentionally left unguarded: their dependency is a *pending*
migration that is meant to ship, so requiring the order above is honest and keeps
the SQL readable. 220's dependency is different — it targets the **PARKED**
multi-tier block of `036_coaching_schema.sql`, which is explicitly not meant to
ship yet, so ordering could never satisfy it and it is guarded instead.

---

## Instrumentation gaps

Metrics the board wanted and could not compute, because the signal does not exist
in the schema. Each one is surfaced in the UI as an explicit gap rather than as a
zero or a plausible-looking guess. This is the build list for making the board
better; it is ordered roughly by value per unit of work.

### Blind spots that hide product problems

| # | Gap | Consequence | Fix |
|---|---|---|---|
| 1 | **Screen analytics collapse 49 screens into ~17 buckets.** `App.tsx` has one `posthog.screen()` call site driven by a hand-written ternary; `captureScreens: false` disables autocapture. 15 screens emit nothing and silently inherit the previously-active bucket. | Existing PostHog screen numbers are not merely incomplete — traffic from those 15 screens is **attributed to the wrong screen**. The dark set includes `ViewPlansScreen`, `TrialExplainerScreen`, `UsernameScreen`, `OnboardingReviewScreen`, `WorkoutSummaryScreen`, `WorkoutCelebrationScreen`, `CoachingIntroScreen` — the paywall and the onboarding funnel. | Emit a `screen()` per route with the real screen name, or enable autocapture. |
| 2 | **No workout-start record.** `active_workout_sessions` is a heartbeat keyed by `user_id`, overwritten and deleted as sessions end. | Workout **abandonment rate cannot be computed at all** — there is no denominator for "started a workout". | Append-only `workout_session_events` (started / completed / abandoned). |
| 3 | **No revenue history anywhere.** RevenueCat and Stripe MRR are live point-in-time API reads; `subscription_state` is a current-state mirror. | No MRR/ARR time series, no true prior-period delta, no MRR movement waterfall. Net-new MRR is reconstructed from `granted_at`/`revoked_at` as a stated approximation. | Nightly `daily_metric_snapshots` row (see below) — the single highest-leverage addition here. |
| 4 | **`dm_reports` has no `status` or `resolved_at` column.** `community_chat_reports` has a status but no `resolved_at`. | A DM abuse report is structurally incapable of being marked resolved and reads as permanently open. Time-to-resolution is only computable for program review flags. | Add `status` + `resolved_at` to both report tables. |
| 5 | **No webhook received/failed ledger.** `coaching_stripe_events` only persists *after* successful processing. | A silently failing webhook handler leaves zero trace. You cannot currently tell whether one is broken. | Log every inbound webhook on receipt, then mark processed/failed. |
| 6 | **Push "delivered" is Expo ticket acceptance, not a device receipt.** Expo's receipts API is never called. | Delivery numbers overstate reality by an unknown margin. | Poll Expo receipts and store the real outcome. |
| 7 | **No API latency or per-endpoint data.** `system_health_hourly` stores only request/error/login counts. | p95 latency and "worst endpoints" are unanswerable; uptime is an error-rate proxy. | Record duration + route in the health rollup. |
| 8 | **No invite-sent event.** `referrals` records only *accepted* referred signups. | True K-factor and invite accept rate are not computable; the board reports accepted-referrals-per-referrer instead, labelled as such. | Emit a client-side invite/share event. |

### Joins that don't exist

| # | Gap | Consequence |
|---|---|---|
| 9 | `coaching_clients` links to app users by **email only** — no `profile_id` FK | Coaching activity cannot be joined to app behaviour. Forced several metrics to be dropped rather than guessed (coach-programmed workouts, "coach messages unanswered"). |
| 10 | `app_error_reports` has **no screen column** (`approximate_area` is device locale/timezone) | Crashes cannot be attributed to a screen; only an error-type rollup is possible. |
| 11 | No FK from `completed_workouts`/`saved_workouts` to `library_workouts` | "Was this creator workout actually performed" is not answerable. |
| 12 | Voice- and document-logged workouts persist **no origin marker** | Indistinguishable from any other saved workout once created. |
| 13 | `coaching_promo_redemptions` has no transaction/amount link | Discounted *share of revenue* is not computable; only redemption counts. |
| 14 | `program_agent_v2_generation_runs.coach_id` is `text`, not an FK | That automation's data is company-wide only, never per-coach. |

### Missing flags and columns

| # | Gap | Consequence |
|---|---|---|
| 15 | No `livemode`/test flag on `coaching_transactions` | Test-mode rows cannot be excluded from revenue. |
| 16 | No disputes table | Dispute count and value unavailable. |
| 17 | No payment-failure history (current snapshot only) | Dunning recovery rate not computable. |
| 18 | No expansion-MRR tracking | Net revenue churn is reported equal to gross, stated as such. |
| 19 | `signup_method` is never persisted (only a PostHog tag in `auth.py`) | Signup-method mix is inferred from which identity columns are populated *now*, so it reclassifies retroactively when a user links a second method. |
| 20 | No persisted migration ledger | Drift detection is a heuristic probe, not a join. |
| 21 | No invalid/expired push-token history (deleted on sight) | Token churn is invisible. |

### Recommended: `daily_metric_snapshots`

Gap #3 is the root cause of roughly eight caveats across the board. One narrow
table plus a nightly writer would convert all of them into real trends,
accumulating from the day it ships:

```sql
create table if not exists public.daily_metric_snapshots (
  snapshot_date date primary key,
  total_users bigint, mau bigint, wau bigint, dau bigint,
  paying_app_users bigint, paying_coaching_clients bigint, paying_users_total bigint,
  app_mrr_cents bigint, coaching_mrr_cents bigint,
  coaching_gmv_cents bigint, workouts bigint,
  captured_at timestamptz not null default now()
);
```

Deliberately **not** built here: it requires a scheduled job writing to
production, which is a decision to make explicitly rather than inherit from a
dashboard task.

---

## Known caveats requiring credentials to verify

These could not be checked in the sandbox and should be confirmed before the
board's numbers are trusted in a live setting:

1. **HogQL queries in `board_screens.py`** (`row_number()`, `leadInFrame()`,
   `properties.$screen_name`) were written to documented conventions but never
   executed against a real PostHog project.
2. **RevenueCat Charts API path in `board_daily.py`** was tested only against
   mocks — no RC key was configured. RC per-day *sales count* is unavailable from
   any source and renders `—` by design.
3. **`saved_workouts.badge_label`** workout-sourcing buckets match three string
   literals verified against their call sites, not against production values.
4. **PR detection in `218`** scans `lift_set_logs` with a running-max window
   function. Correct, but a full-table scan — check the row count and add an
   index if it is large.
5. **`coaching_clients.tier_changed_at`** (used as the per-coach churn timestamp
   proxy) comes from the PARKED block; confirm it is actually populated before
   trusting per-coach churn.

---

## Consistency debt

Eleven sections were built in parallel, and a cross-section audit found concepts
computed more than one way. Fixed already: a 100× micros→cents error in 213's
MRR/ARR, a paid-conversion rate that could exceed 100%, a paying-user count that
double-counted, and two inverted `higherIsBetter` flags.

Still outstanding, each needing one shared helper rather than a per-section
reimplementation:

1. ~~**"Real workout" filter."**~~ **Fixed.** Migration 224 adds the
   `real_completed_workouts` view and 213/214/216/217/221 now select from it.
   Verified behaviourally: a user whose only rows are `rest_day`/`streak_freeze`
   no longer counts as activated (activation 100% → 50%) and now correctly
   appears as silently churned and at-risk. 215/218/223 keep their equivalent
   inline predicates (identical, verbatim) rather than churning verified code.
   **Still outstanding:** `admin_churn.py`'s `_activity_for_users` does not apply
   the filter, so the older `/admin/churn` page can still disagree with the board.
2. **MRR** is computed 6–7 non-reconciling ways (213, 219, 220,
   `coaching_analytics.py`, `admin_stripe_metrics.py`,
   `admin_revenuecat_metrics.py`, `admin_business.py`). Note that
   `_apply_fitfo_list_price_mrr` overrides RevenueCat's real MRR with
   `active_subscriptions × 999¢` flat and ignores the annual rate, and its
   docstring says "$6/mo" against a $9.99 constant.
3. **`_money_metric_to_cents`** guesses units (whole number = cents, fractional =
   dollars), so a genuine `$50.00` reads as 50¢. Feeds the Daily tab's RC series.
4. **Coaching GMV**: 219 nets refunds and filters status + currency; 220's
   per-coach GMV does none of these, so per-coach GMV will not sum to company GMV.
5. **"Paying user"** has five definitions across two tables with no shared
   identity resolver.
6. **Churn** predicates are copy-pasted between 216 and 223, and `admin_churn.py`
   uses a materially broader third definition (counts trial cancellations and
   pending cancellations).
