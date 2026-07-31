# FitFo Admin Data Board — Engineering Handoff

> **If you are an AI assistant (Claude or otherwise): read this file top to bottom before touching
> anything under `apps/api/sql/2*_board*.sql`, `apps/api/app/services/board_*.py`,
> `apps/api/app/routers/admin_board.py`, or `apps/web/src/components/admin/board/`.**
> It contains the full context of how this subsystem was built, every architectural decision and
> the reason behind it, every bug found and how it was proven, and — critically — a list of things
> that *look* wrong but are deliberate. Changing them without reading the rationale will
> reintroduce bugs that took real effort to find.

**Session date:** 2026-07-29 → 2026-07-30
**Ticket:** FITFO-644 "make the clearest data board of all time" (Urgent, assigned Vivaan Shahani)
**Repo:** `/Users/vivaanshahani/Downloads/Code/FitFo` — branch `main`
**Status at handoff:** Built, typechecked, production-build-clean, SQL executed and benchmarked
against a real Postgres 16. **Nothing committed. One migration still needs applying** (see
[§12 Deployment](#12-deployment-runbook)).

---

## Table of contents

1. [The original request](#1-the-original-request)
2. [What exists now](#2-what-exists-now)
3. [Architecture and why it is shaped this way](#3-architecture-and-why-it-is-shaped-this-way)
4. [How it was built (11 parallel agents)](#4-how-it-was-built-11-parallel-agents)
5. [Every section, and what it actually measures](#5-every-section-and-what-it-actually-measures)
6. [The CEO's six-item checklist → the Daily tab](#6-the-ceos-six-item-checklist--the-daily-tab)
7. [Bugs found and fixed — with proof](#7-bugs-found-and-fixed--with-proof)
8. [The production timeout (the big one)](#8-the-production-timeout-the-big-one)
9. [The Daily-page redesign](#9-the-daily-page-redesign)
10. [Instrumentation gaps — the real product findings](#10-instrumentation-gaps--the-real-product-findings)
11. [Known-outstanding / consistency debt](#11-known-outstanding--consistency-debt)
12. [Deployment runbook](#12-deployment-runbook)
13. [Things that look wrong but are deliberate](#13-things-that-look-wrong-but-are-deliberate)
14. [Verification commands](#14-verification-commands)
15. [Complete file inventory](#15-complete-file-inventory)

---

## 1. The original request

Verbatim, from the CEO:

> "I need the best data dashboard that can ever be seen, it should be something that developers use
> to figure out exactly what needs to get done, but also is something that could be sent to a
> potential investor. It should cover anything and everything. This all goes in the admin dashboard,
> from page to page of the app, to retention loss to coaching etc... everything needs to be fixed.
> Use up to 10 sonnet 5 agents for this"

The Linear ticket (FITFO-644) body read: *"overall company, per coach (admin)"*.

**Two follow-up messages during the session shaped the final result:**

**(a) A screenshot of a Discord message** listing required content:

```
things that need to be here:
daily Rev Cat sales
daily Stripe Sales
daily community specific sales
daily user metrics
daily churn metrics
how many people joined per creator community
```

The operative word was **daily** — the sections built so far aggregated over a *window*, not
day-by-day. Two items (community-specific sales, joins per creator community) had no owner at all.
This produced the **Daily** tab (§6).

**(b) A screenshot of the live page failing**, plus: *"I ran the migration, please fix"*.
The error was `57014 canceling statement due to statement timeout` — not a missing migration.
This produced the performance fix (§8).

**(c) Final feedback:** *"the data dashboard for daily is way too cluttered and full... I don't
think I could present that to a CEO and tell him this is exactly what's going on. Make the daily
board one page and really condense it, and only include important stuff."* → §9.

---

## 2. What exists now

A new admin page at **`/admin/board`** with 11 tabs. URL-synced state (`?s=<slug>&d=<days>&all=1`),
so any view is a shareable link. Window selector 7d / 30d / 90d / 6mo / 1y / All.

| Tab | Slug | Answers |
|---|---|---|
| **Daily** (default) | `daily` | What happened yesterday — the CEO's six-item checklist |
| Executive | `executive` | The dozen numbers that describe the company |
| Growth | `growth` | Signups, 7-step activation funnel, acquisition mix, referral loop |
| Retention | `retention` | Weekly + monthly cohort heatmaps, D1–D90, retention by first-week behaviour |
| Churn | `churn` | Stated reasons + verbatim comments, voluntary vs involuntary, ranked at-risk list |
| Screens | `screens` | All 49 mobile screens, flow funnels, instrumentation coverage |
| Engagement | `engagement` | Volume, session quality, streaks, cardio, PRs, catalogue gaps |
| Money | `monetization` | MRR/ARR, trial funnel, per-plan performance, refunds, escrow |
| Coaching | `coaching` | Per-coach table, 18 sortable columns |
| Community | `community` | Feed velocity, friend graph, challenges, DMs, moderation queue |
| Reliability | `reliability` | Crashes by users-affected, push funnel, job health, migration drift, dev punchlist |

Roughly **8,000 lines of SQL**, **4,900 lines of Python**, **8,500 lines of TypeScript/React**.

> ⚠️ A **parallel workstream** (another session) also touched this subsystem and added files this
> handoff did not create: `board_cache.py`, `board_coach_drilldown.py`, `board_window.py`,
> `boardWindow.ts`, `DataHubSection.tsx`, `lib/parseFastApiDetail.ts`, migration
> `226_board_all_time_window.sql`, and the "All time" window support in the proxy route. Migration
> 226 is directly responsible for the production timeout in §8 — read that section before assuming
> it is benign.

---

## 3. Architecture and why it is shaped this way

Four layers. Every section follows the identical contract, which is what allowed 11 agents to build
in parallel without collisions.

```
SQL RPC                     apps/api/sql/2NN_board_<domain>.sql
  ↓                         one function: board_<domain>_metrics(p_days int default 30)
Python service              apps/api/app/services/board_<domain>.py
  ↓                         one entry point: get_<domain>_board(*, days: int = 30) -> dict
FastAPI router              apps/api/app/routers/admin_board.py   (ONE file, all 12 endpoints)
  ↓                         GET /admin/board/<slug>?days=N
Next.js proxy               apps/web/src/app/api/admin/board/[...path]/route.ts   (ONE catch-all)
  ↓                         GET /api/admin/board/<slug>?days=N
React section               apps/web/src/components/admin/board/sections/<Domain>Section.tsx
                            export function <Domain>Section({ days }: { days: number })
```

### Decisions that matter

**One router, lazy imports.** `admin_board.py` imports each service *inside* the request handler via
`importlib.import_module`. A service that fails to import (bad deploy, half-landed branch) degrades
that one card instead of taking down the API at startup. The `_render()` wrapper guarantees an
always-200, always-JSON-serialisable envelope and injects `section`, `days`, `generated_at`.

**One catch-all proxy, not 11 route files.** Path segments are whitelisted to
`/^[a-z0-9][a-z0-9_-]{0,63}$/i` and capped at 3 segments so it cannot be used to reach arbitrary
upstream admin endpoints.

**All aggregation lives in SQL.** The Python layer never aggregates; it calls one RPC and reshapes.
This keeps every number reproducible from a single function body you can run by hand in the Supabase
SQL editor.

**Services must never raise.** Contractually. They return `{"available": False, "unavailable_reason":
...}` when their RPC is missing. `_render()` is a belt-and-braces backstop, not the primary path.

**Three distinct states, never conflated:** *loading* / *error* / *no data*. `SectionBody` in
`primitives.tsx` renders the ladder. A cohort week that has not elapsed renders as an **empty cell**,
never `0%` — showing 0% for a week that has not happened yet is the classic cohort-chart lie.

**No naked numbers.** Every `Kpi` carries: a value, a delta vs the immediately preceding equal-length
window, a written `definition` of exactly what is counted, and `higherIsBetter` so churn rising
renders red rather than green. This is the single most important quality bar in the codebase — an
unlabelled number is how dashboards become lies.

**No chart library.** Everything in `primitives.tsx` is hand-rolled inline SVG (`Sparkline`,
`BarSeries`, `RankedBars`, `Funnel`, `CohortHeatmap`). Zero new npm deps; visuals inherit theme
tokens directly. Tailwind v4, dark theme, CSS custom properties (`--primary: #ff5a14`).

---

## 4. How it was built (11 parallel agents)

The CEO authorised up to 10 Sonnet 5 agents. Sequence actually used:

1. **Orchestrator (me) built the foundation first** — `primitives.tsx`, `useBoardSection.ts`,
   `BoardChrome.tsx`, `page.tsx`, the catch-all proxy, `admin_board.py` with all endpoints
   pre-declared, `main.py` registration, nav entry, and **placeholder stub section files** so the
   build never broke while agents worked.
2. **10 agents dispatched in parallel**, one per domain. Each owned exactly 3 files (one SQL, one
   service, one section component) and was explicitly forbidden from touching shared files.
   Migration numbers pre-assigned (213–222) to prevent collisions.
3. **An 11th agent** added later for the Daily tab (migration 223) after the CEO's checklist arrived.
4. **Two audit agents**: SQL execution validation, and cross-section consistency.
5. **Three fix agents**: the 220 parked-dependency blocker, the real-workout predicate unification
   (migration 224), and the Daily performance rewrite (migration 230).
6. **One redesign agent**: the Daily condense.

**Why this worked:** the shared contract was defined *before* any agent started, and every agent was
given the same non-negotiable rules — verify every column name against the migrations rather than
guessing, put all aggregation in one RPC, degrade gracefully, never raise, cast Decimals to float,
and *omit a metric rather than fake it* when the schema cannot support it. That last rule produced
most of §10, which is arguably more valuable than the dashboard itself.

**Agents were told NOT to run `npx tsc` or `next build`** — 11 concurrent typechecks on one project
thrash. The orchestrator ran the full typecheck centrally at the end.

---

## 5. Every section, and what it actually measures

Read the header comment of each SQL file for full detail — they are extensively documented. Summary
of the non-obvious decisions:

### Executive (`213`, `board_executive_metrics`)
Total/new users, MAU/WAU/DAU + stickiness, activation, paying users + conversion, MRR/ARR + net-new,
coaching GMV, workouts + per-active-user pace, retained-week rate, QTD strip, and a generated
`headlines` array.
- App MRR normalises each subscriber's **actual** `next_charge_amount_micros` (annual detected via
  `product_id ilike '%annual%'`) rather than a hardcoded list price. Rows missing that field are
  **excluded** — undercounts rather than guesses.
- Net-new MRR is an **approximation, not a ledger** — no historical MRR series exists (§10 #3).
- QTD "revenue" is coaching GMV only; there is no historical ledger of realised app-subscription
  revenue. Stated in the KPI definition.

### Growth (`214`, `board_growth_metrics`)
Signup series, 7-step activation funnel, time-to-first-workout (median/p90), signup-method mix,
acquisition-surface mix, referral loop, platform mix, WoW growth, `bottlenecks` array.
- **K-factor cannot be measured properly.** `referrals` records only *accepted* referred signups —
  no invite-sent event exists anywhere. Computed as accepted-referrals-per-referrer, with acceptance
  baked in, and labelled as such.
- Signup-method attribution **drifts**: no `signup_method` column is persisted (the `auth_method` tag
  exists only in a PostHog capture). Classified by which identity columns are populated *now*, so a
  user who later links Google reclassifies retroactively.
- Anything unattributable goes in an explicit **"Unattributed"** bucket, never folded into organic.

### Retention (`215`, `board_retention_metrics`)
Weekly (W0–W11) and monthly (M0–M5) cohort heatmaps, D1/D7/D14/D30/D60/D90, retention by first-week
behaviour (the "aha moment" analysis), decay curve, resurrection, streak survival, power-user bands.
- **Primary signal is `completed_workouts`**, not app-opens, because it is available retroactively
  since launch. App-open retention from `user_daily_activity` is returned *separately*, labelled with
  the date its history begins. **The two are never blended into one number.**
- Deliberately does **not** use `coaching_streaks` — it is keyed by `coaching_clients.id` (paid
  clients only), which would silently shrink the denominator.

### Churn (`216`, `board_churn_metrics`)
Reason breakdown + verbatim comments, voluntary vs involuntary, logo + revenue churn, tenure-at-churn
distribution, silent/usage churn at 14/28/60d, ranked at-risk table, win-back pool, pauses.
- Written in **`plpgsql`** (not `language sql`) specifically so `coaching_subscription_pauses` — from
  a **PARKED** migration — can be guarded behind `to_regclass(...) is not null` + dynamic `EXECUTE`.
  This is the pattern that later fixed migration 220. **Do not "simplify" this to `language sql`.**
- Net revenue churn is documented as **equal to gross** — nothing tracks expansion MRR.
- "Coach messages unanswered" was **dropped**, not faked: `coaching_chat_messages` has no
  read/reply tracking and `coaching_clients` has no `profile_id` FK.

### Screens (`217`, `board_screen_proxy_metrics`)
Screen inventory table, instrumented-vs-dark coverage split, 4 flow funnels, dead ends, error
surfaces, tab usage, platform split.
- **See §10 #1 — this section's most valuable output is the finding that the app's screen
  analytics are actively mislabeled.**
- Time-on-screen **dropped** — `posthog.screen()` carries no duration property.
- Crash-to-screen join **dropped** — `app_error_reports` has no screen column
  (`approximate_area` is device locale/timezone, confirmed in `appErrorReport.ts`).
- DB-derived proxy counts are returned **clearly labelled as proxies**, never merged into the same
  number as a real screen view.

### Engagement (`218`, `board_engagement_metrics`)
Workout volume + distribution, session quality (duration/sets/exercises/rest percentiles), sourcing
mix, streaks + freezes, cardio, progress-tracking adoption, exercise catalogue reality, PRs.
- Returns a single `jsonb` payload rather than `RETURNS TABLE` — deliberate, given the metric count.
- **True abandonment rate is not computable** (§10 #2). Ships a live in-progress gauge instead, with
  a callout explaining why.
- PR detection uses a running-max window function over `lift_set_logs` — **a full-table scan**.
  Fine at admin cadence; check row count and add an index if it grows.

### Monetization (`219`, `board_monetization_metrics`)
MRR/ARR by line of business, revenue series, GMV vs net vs platform take, trial→paid funnel, per-plan
table, ARPU/ARPPU/LTV, refunds, payment failures, promo load, escrow.
- **Every amount column was traced to its creating migration and its writer.** All
  `coaching_transactions.*_cents` confirmed integer cents via `048`'s comment *and* the webhook's
  `gross_cents <= 0` early-return. The RPC filters every cents sum to `lower(currency)='usd'`.
- LTV's formula (ARPU ÷ monthly churn) is written into its `definition` — never show an LTV whose
  derivation is invisible.
- Dropped rather than faked: disputes (no table), dunning recovery rate (no failure history),
  discounted-dollar share (promo redemptions carry no transaction link), test-mode exclusion
  (no livemode flag).

### Coaching (`220`, `board_coaching_metrics`)
Per-coach table (18 sortable columns), roster funnel, company KPIs, client health, AI-assist load,
coach tool usage, two leaderboards (revenue and quality — deliberately different rankings).
- Table choices were made **with evidence**: `coaching_checkins` (live) over
  `coaching_weekly_check_ins` (legacy-read-only); `coaching_chat_messages` over `coaching_messages`
  (explicitly "legacy" in code — **note `coaching_analytics.py` still reads the legacy table**);
  `coaching_client_testimonials` over `coaching_reviews`/`coaching_testimonials` (zero write paths).
- `coaching_weekly_plans` and `coaching_program_generations` **dropped** — zero references anywhere
  in `app/services` or `app/routers` (edge-function-only or dead).
- Converted to **`plpgsql` with guards** — see §7 for why this was a hard deployment blocker.

### Community (`221`, `board_community_metrics`)
Feed velocity, feed health (incl. zero-engagement share), creator concentration, friend graph +
retention lift, DMs, challenges + freemium ceiling, streak overtakes, groups, community programming,
moderation queue, location opt-in (aggregate only).
- Reuses `community_growth_metrics.py` via a direct Python call rather than duplicating it.
- **Degrades per-block** on migrations 210/211/212 — `to_regclass` for new tables,
  `BEGIN/EXCEPTION WHEN undefined_column` for new columns on old tables.

### Reliability (`222`, `board_reliability_metrics`)
Client errors ranked **by users-affected** (the correct prioritisation), API health, version adoption
joined against error counts, push funnel, 6-queue job health, webhook health, **migration drift**, a
9-row data-quality-gaps table, and a ranked punchlist.
- **Migration-drift detection is deliberately NOT in the SQL RPC** — a check that depended on 222's
  own function could never report 222 itself as unapplied. Instead `board_reliability.py` scans
  `apps/api/sql/*.sql` on disk for files ≥210, regex-extracts each file's first table/function as a
  marker, and probes the live DB for it. Fully dynamic.
- Deliberately avoids referencing `user_daily_activity` anywhere, to keep migration 222 installable
  independent of 212.

### Daily (`223` + `230`, `board_daily_metrics`) — see §6 and §8.

---

## 6. The CEO's six-item checklist → the Daily tab

| # | Checklist item | Where it lives |
|---|---|---|
| 1 | daily Rev Cat sales | Ledger column + RevenueCat block |
| 2 | daily Stripe Sales | Ledger column + Stripe block |
| 3 | daily community specific sales | Ledger column + community revenue table (**no other section covers this**) |
| 4 | daily user metrics | Ledger columns + daily user block |
| 5 | daily churn metrics | Ledger columns + daily churn block |
| 6 | how many people joined per creator community | Ledger column + joins-per-community table (**no other section covers this**) |

**Community-revenue attribution path:** `coaching_transactions.offer_id` → `coaching_communities.offer_id`
match first, else the coach's `is_default = true` community. Anything unmatched lands in an explicit
**"Unattributed"** row — never dropped, never spread proportionally across coaches.

**Day-bucketing rule:** a "day" is the **UTC calendar day**. The window always ends on TODAY, included
as a partial, still-accumulating day (that is what "today so far" means).

**RevenueCat limitation (important):** there is **no RevenueCat purchase ledger in Postgres**. Daily
RC dollars are fetched live from the RC Charts API, concurrently, capped at the 35 most recent days
(`_RC_DAILY_FETCH_CAP_DAYS`) to bound latency. Older days in a 90d/1y view render `—`, **never `$0`**.
RC per-day *sales count* is unavailable from either source and is always `—` with an explanatory
definition. **This network path has only been tested against mocks — no RC key was configured in the
sandbox. Smoke-test it with a real key.**

---

## 7. Bugs found and fixed — with proof

Ordered by severity. Every one of these was found by an audit, not by luck.

### 7.1 — Executive MRR/ARR was **100× too small** 🔴
`213_board_executive.sql` computed `next_charge_amount_micros / 1000000.0` — that is micros→**dollars**
— but named the column `*_cents`, and `ExecutiveSection.tsx` rendered it with
`fmtMoney(..., { cents: true })`, which divides by 100 **again**.

A real $9.99/mo subscription rendered as **$0.0999**. On the first tab an investor sees.
Migration `216_board_churn.sql` had it right at `/10000.0`.

**Fix:** all 6 occurrences changed to `/10000.0`. Corrupted `app_mrr_cents`, `mrr_cents`,
`arr_cents_implied`, `net_new_mrr_cents_window`.

### 7.2 — Paid conversion rate could exceed 100% (observed **200%**) 🔴
The numerator counted coaching buyers via `coaching_entitlements.granted_at` regardless of whether
they had an app profile; the denominator counted only `profiles`. A coaching client who bought
*before* creating an app account inflated the ratio past 100%. Reproduced on seeded data.

**Fix:** introduced `paying_identities_registered` / `paying_identities_registered_prior` — joined to
`profiles` so numerator and denominator describe the same population. The *headcount* KPI
(`paying_users_total`) deliberately stays inclusive of unlinked buyers, because they are real paying
customers. **Two different questions, two different numerators — both documented in the SQL.**

Verified after fix: `paid_conversion_rate = 40.00`, `prior_paid_conversion_rate = 100.00` on the
exact scenario that previously produced 200%.

### 7.3 — Paying users double-counted, twice over 🔴
(a) A user paying for both app and coaching appeared in both counts. (b) `count(*)` on
`coaching_entitlements` counted **entitlement rows, not people** — a client of two coaches counted twice.

**Fix:** one identity key — `'p:<profile uuid>'` where known, else `'e:<lower(email)>'` for an
unlinked coaching buyer — with `UNION` (not `UNION ALL`) doing the dedupe. The degraded (RPC-missing)
path cannot do a set union with count-only REST queries, so it now sets
`paying_users_total_upper_bound: true` and the UI says **UPPER BOUND** explicitly rather than passing
a sum off as a headcount.

### 7.4 — `/admin/board/daily` had no route handler 🔴
`daily` was added to the `_SECTIONS` registry but no `@router.get("/daily")` decorator was written.
The new default tab would have 404'd. Caught by enumerating the live OpenAPI schema.

### 7.5 — Migration 220 could not be applied **at all** 🔴
`board_coaching_metrics` was `language sql`, whose body is validated against the catalog at
`CREATE FUNCTION` time. It referenced `coaching_tier_configs` and `coaching_clients.tier_changed_at`,
both from the **PARKED** multi-tier block of `036_coaching_schema.sql` (header: *"Apply only when the
multi-tier launch ships"*). Unlike 213/215/218/223 — whose dependencies are *pending* migrations
meant to ship — ordering could **never** satisfy this.

**Fix:** converted to `plpgsql`; table guarded with `to_regclass`, column guarded with
`BEGIN/EXCEPTION WHEN undefined_column`, both read through dynamic `EXECUTE` into `jsonb` variables so
the CTE chain never names the parked objects. Availability flags embedded in `coach_table_json` rows,
hoisted to the payload root by `board_coaching.py`, surfaced in the UI.

Verified across **48 combinations** (4 presence scenarios × empty/seeded × 6 `p_days` values).
Two consequential side-fixes surfaced only by the language change: 8 `sum(...)` aggregates needed
`::bigint` and 4 `percentile_cont(...)` needed `::numeric`, because `plpgsql`'s `RETURN QUERY`
requires an exact tuple-descriptor match where `language sql` silently assignment-cast.

### 7.6 — Coaching churn showed `0` when it was **unmeasurable** 🔴
When `coaching_clients.tier_changed_at` does not exist, every churn filter matches nothing → reported
`0`, which reads as *no coaches are losing clients*. **The most dangerous kind of wrong number,
because it looks like good news.**

**Fix:** renders `—` with "Not measurable on this deploy" plus a callout naming the missing objects.

### 7.7 — Synthetic workout rows counted as real training in 5 of 8 places 🟠
`completed_workouts` contains synthetic rows (`rest_day`, `admin_streak_restore`, `streak_freeze`).
215/218/223 excluded them; **213/214/216/217/221 did not**. Consequence: a user coasting on streak
freezes read *"still training, not at risk"* on Churn and *"zero real activity"* on Retention. Same
user, same table, two contradictory answers on one dashboard.

**Fix:** migration `224_board_real_workout.sql` adds the view `public.real_completed_workouts`; the
five files select from it. Behavioural proof on matched before/after databases:

| Metric | Before | After |
|---|---|---|
| 213 `activated_users_window` / rate | 2 / 100.0% | 1 / 50.0% |
| 214 funnel "First workout" / never-worked-out | 2 / 0.0% | 1 / 50.0% |
| 216 `silent_churn_14/28/60d` | 0/0/0 | 1/1/1 |
| 216 at-risk list | `[]` | user flagged |
| 217 `workout_proxy_rows`/`users` | 5 / 4 | 2 / 2 |
| 221 `retention_rate_friends_0` | 100.0% | 50.0% |

Orchestrator additionally routed 213's `workouts_window`/QTD/series and 214's
`workout_counts`/`week2_workout` through the view — otherwise Executive "Workouts logged" would have
exceeded the sum of the Daily ledger's own workout column. Verified: 4 raw rows → 1 real row,
`workouts_window = 1`, activation 50%.

### 7.8 — `unattributed_users` returned `NULL` instead of `0` 🟡
`acquisition_mix` is `GROUP BY`-produced, so it has no "Unattributed" row when every signup was
attributed. The scalar subquery returned `NULL` → rendered `—`, which reads as *we don't know* rather
than *cleanly zero*. Wrapped in `coalesce(..., 0)`. Verified: `0` when all attributed, `1` when one is not.

### 7.9 — Two inverted `higherIsBetter` flags 🟡
`CoachingSection.tsx` "Legacy program generations" and `CommunitySection.tsx` "Median reply latency"
both defaulted to `true`, so an increase rendered **green** on metrics where rising is bad.

### 7.10 — Misdiagnosing error message 🟡
The Daily service reported *"SQL function is not deployed yet"* for what was actually a timeout,
sending the reader off to re-run a migration they had already applied. Now distinguishes
`57014`/"statement timeout" from `PGRST202`/"could not find the function" from everything else.

### False positives — do NOT "fix" these
- **`unavailable_reason` "never set by any service"** — an audit claimed this. It is wrong: the
  **router's `_render()`** sets it in all three failure paths. Services correctly do not.
- **Reliability's "mislabeled Active users"** — the misleading field is only ever the crash-free
  denominator, and its KPI definition already says "registered users, not daily actives".

---

## 8. The production timeout (the big one)

**Symptom:** the Daily tab — the default tab — showed only degraded snapshot tiles, with
`{'message': 'canceling statement due to statement timeout', 'code': '57014'}`. The user had already
applied the migrations.

### Root cause (two compounding problems)

1. **`226_board_all_time_window.sql`** (parallel workstream) re-applied every board RPC with the
   `p_days` clamp raised **365 → 9999** so the UI could offer "All time". For every other board RPC
   that is harmless — they run fixed-range aggregates. `board_daily_metrics` is different: it builds
   a **day-by-day spine** via `generate_series`, so "All" meant a **9999-row spine** (27 years)
   regardless of how little data exists.

2. **Every per-day CTE used a RANGE join, not an equality join:**
   ```sql
   left join public.profiles p on p.created_at >= s.day and p.created_at < s.day + 1
   ```
   A range predicate cannot use a hash/merge join, so Postgres nested-loops the spine against the
   source — **O(spine_days × table_rows)** — and several of those sources were *completely
   unbounded* (`profiles`, all of `completed_workouts`, `cancellation_feedback`,
   `coaching_community_members`). Two CTEs (`new_subs_daily`, `failed_payments_daily`) additionally
   ran **correlated `count(*)` subqueries per spine row** over an 80k-row Stripe webhook log.

### The fix — `230_board_daily_performance.sql`

A **new** migration (not an edit to 223 or 226) because 226 is the latest definition in the live DB,
so the user must be able to apply exactly one file. Changes:
- Every range join → pre-aggregate by day, then equality-join to the spine.
- Both correlated-subquery CTEs → `union all` of per-day aggregates, summed and joined once.
- Spine bounded to real data: `greatest(today - (days-1), min(profiles.created_at)::date)`.
- `RETURNS TABLE` contract byte-identical.

### Measured result

Dataset: 4,000 profiles / 60,000 workouts / 80,000 Stripe events / 25,000 transactions / 8,000
community members / 3,000 subscription rows.

| p_days | Before | After |
|---|---|---|
| 30 | **5,930 ms** | **91 ms** |
| 365 | **never finished (>10 min)** | **109 ms** |
| 9999 ("All") | **never finished** | **136 ms** |

### Two methodology notes worth remembering

**`select count(*) from board_daily_metrics(9999)` returns in 3 ms and proves nothing.** Postgres
inlines a `language sql` function and prunes output columns you never read, so most of the CTE chain
never executes. Benchmark with `select length(t::text) from board_daily_metrics(N) t;` to force full
row materialisation. The first benchmark run reported 45 ms and was completely misleading.

**The old code bucketed days by *session* timezone, not UTC**, despite the file documenting UTC —
`ts >= s.day` casts `date`→`timestamptz` using `TimeZone`. It only looks correct because Supabase
defaults to UTC. A local cluster running `America/New_York` diverged immediately. The rewrite makes
`timezone('utc', ts)::date` explicit. **Verified byte-identical to the old function across all 24
fields at 7d and 30d under a UTC session** — so production numbers are unchanged, and the latent bug
is gone.

---

## 9. The Daily-page redesign

**Feedback:** *"way too cluttered and full... I don't think I could present that to a CEO."*

The page had **11 stacked blocks, 9 KPI grids, 12 charts**. Restructured into two tiers —
**nothing deleted, only prioritised**:

**Above the fold (always visible):**
1. Alerts — capped at the 3 most severe, `bad` first, rendered only when non-empty
2. **Yesterday** — one 6-tile grid, each with a delta vs the trailing 7-day average:
   Revenue (RC + Stripe; falls back to Stripe-only with a `sub` flag when RC is null for that day,
   never silently understating) · New users · DAU · Workouts · Cancellations (`higherIsBetter={false}`)
   · Community joins
3. One **combined** revenue chart (replacing two per-provider chart blocks), with a caption stating
   the RC/Stripe split
4. The ledger, **condensed to 8 columns × 14 rows**, all still sortable

**Behind one collapsed `Show full detail` toggle:** the full all-column ledger, window totals,
RevenueCat + Stripe per-provider blocks, community sales, community joins, daily user metrics, daily
churn metrics, cancellation reasons — all moved **verbatim**, same components, same derivations, same
`definition` text.

File grew 940 → **1,109 lines** precisely *because* nothing was removed. The line count is not the
metric; what renders by default is.

> ⚠️ The agent performing this redesign ran a stray `git checkout -- DailySection.tsx` mid-task,
> discarding its own first pass. It redid the work. Blast radius was verified as that one file only.

---

## 10. Instrumentation gaps — the real product findings

These are things the board *wanted* to measure and **could not**, because the signal does not exist.
Each is surfaced in the UI as an explicit gap rather than a zero or a plausible guess. Arguably more
valuable than the dashboard itself. Full 21-item list in
[`apps/api/sql/README_board_migrations.md`](apps/api/sql/README_board_migrations.md).

**The top five:**

1. **Screen analytics are actively mislabeled, not merely incomplete.** 🔴
   `apps/mobile/App.tsx` has exactly **one** `posthog.screen()` call site, firing a hand-written
   ternary that collapses 49 screens into ~17 buckets. `PostHogProvider` has `captureScreens: false`,
   so there is no autocapture fallback. Of 49 screens: **11** have unambiguous signal, **23** share a
   bucket, **15 emit nothing at all** — and because the provider holds the last bucket, those 15
   **attribute their traffic to the wrong screen**. The dark set includes `ViewPlansScreen`,
   `TrialExplainerScreen`, `UsernameScreen`, `OnboardingReviewScreen`, `WorkoutSummaryScreen`,
   `WorkoutCelebrationScreen`, `CoachingIntroScreen` — **the paywall and the onboarding funnel.**
   *Fix: emit `screen()` per route with the real name, or enable autocapture.*

2. **Workout abandonment rate cannot be computed.** `active_workout_sessions` is a heartbeat row
   keyed by `user_id`, overwritten and deleted as sessions end — there is no record a workout was
   ever *started*, so there is no denominator.
   *Fix: append-only `workout_session_events` (started / completed / abandoned).*

3. **No revenue history exists anywhere.** RevenueCat and Stripe MRR are live point-in-time API
   reads; `subscription_state` is a current-state mirror. This is the root cause of ~8 caveats across
   the board (no MRR time series, no true prior-period delta, no movement waterfall).
   *Fix: nightly `daily_metric_snapshots` — schema drafted in the README. **Deliberately not built**
   — it needs a scheduled job writing to production, which is a decision to make explicitly.*

4. **`dm_reports` has no `status` or `resolved_at` column.** A DM abuse report is structurally
   incapable of being marked resolved and reads as permanently open. `community_chat_reports` has a
   status but no `resolved_at`. For a social app shipping DMs this is a compliance risk, not a
   dashboard cosmetic.

5. **No webhook received/failed ledger.** `coaching_stripe_events` only persists *after* successful
   processing — a failed handler leaves **zero trace**. You currently cannot tell if a webhook is
   silently failing.

**Also:** no API latency or per-endpoint data (`system_health_hourly` stores only counts); push
"delivered" is Expo *ticket acceptance*, not a device receipt (the receipts API is never called);
no invite-sent event (kills K-factor); `coaching_clients` links by **email only** with no
`profile_id` FK; `app_error_reports` has no screen column; no `livemode` flag on
`coaching_transactions`; no disputes table; no expansion-MRR tracking; `signup_method` never
persisted; no migration ledger.

---

## 11. Known-outstanding / consistency debt

Eleven agents built independently, so the same concept is sometimes computed more than once.
**Fixed already:** the 100× MRR error, the >100% conversion rate, the double-counted paying users,
the two inverted `higherIsBetter` flags, and the real-workout filter (§7.7).

**Still outstanding — each needs one shared helper rather than a per-section reimplementation:**

1. **MRR is computed 6–7 non-reconciling ways** — `213`, `219`, `220`, `coaching_analytics.py`,
   `admin_stripe_metrics.py`, `admin_revenuecat_metrics.py`, `admin_business.py`.
   🔴 **`_apply_fitfo_list_price_mrr` fabricates app MRR**: it overrides RevenueCat's real Charts-API
   MRR with `active_subscriptions × 999¢` flat whenever there is ≥1 subscriber (i.e. always),
   ignoring the annual rate entirely even though `_PRODUCT_MRR_CENTS["fitfo_premium_annual"] = 417`
   sits two lines away unused. Its docstring says *"$6/mo"* against a $9.99 constant.
   **Confirmed against the live page**: the RevenueCat MRR tile read **$5,874** against 588 active
   subs — exactly `588 × $9.99`. That tile is a headcount multiplied by a constant, not your MRR.
   *This is a business decision, not a bug fix — changing MRR methodology is the CEO's call.*

2. **`_money_metric_to_cents` guesses units** — whole-number float = cents, fractional = dollars — so
   a genuine `$50.00` reads as **50¢**. Feeds the Daily tab's RC series. Needs one look at a real API
   response to fix correctly (requires a live key).

3. **Coaching GMV will not reconcile.** `219` nets refunds and filters status + currency; `220`'s
   per-coach GMV does none of these. Summing all coaches ≠ company GMV, structurally.

4. **"Paying user" has five definitions** across two tables with no shared identity resolver.

5. **Churn predicates copy-pasted** between `216` and `223`; `admin_churn.py` uses a materially
   **broader** third definition (counts trial cancellations and pending cancellations, which
   216/223 do not).

6. **`admin_churn.py`'s `_activity_for_users` still lacks the real-workout filter**, so the older
   `/admin/churn` page can disagree with the board.

7. **Open design question:** the "All" window is now cheap but arguably still wrong for a *daily*
   board — a 730-row ledger is not presentable. Consider capping Daily at 90 days and leaving "All"
   to Executive and Money.

---

## 12. Deployment runbook

**Nothing in this session was committed. No migration was applied to Supabase by any agent.**

### Apply order (empirically verified by drop-and-reapply testing)

```
1. 210_viral_social_feed.sql          ─┐ already pending before this work
2. 211_streak_freeze.sql               ├─ any order among themselves
3. 212_community_growth_metrics.sql   ─┘
4. 224_board_real_workout.sql          ← defines real_completed_workouts
5. 213 … 223                           ← any order among themselves
6. 226_board_all_time_window.sql       ← parallel workstream; raises clamp to 9999
7. 230_board_daily_performance.sql     ← MUST be last; supersedes 223+226's daily body
```

**Why the order matters:** a `language sql` function body is validated against the catalog at
`CREATE FUNCTION` time. 213/215/218/223 reference tables from 210/211/212 **unguarded** — they will
fail to apply if those are absent. 224 must precede the five files that select from its view. 230
must come after 226 or 226 will overwrite the fast body with the slow one.

**If the Daily tab is timing out right now, this single command fixes it:**
```bash
psql "$DATABASE_URL" -f apps/api/sql/230_board_daily_performance.sql
```

### Dependency map

| Migration | Depends on | Guarded? | Fails to apply if absent? |
|---|---|---|---|
| 213 executive | `user_daily_activity` (212) | no | **yes** |
| 214 growth | — | n/a | no |
| 215 retention | `user_daily_activity` (212), `profile_streak_freezes` (211) | no | **yes** (either) |
| 216 churn | `coaching_subscription_pauses` (036 PARKED) | yes | no |
| 217 screens | `dm_messages` (210) | yes | no |
| 218 engagement | `profile_streak_freezes` (211) | no | **yes** |
| 219 monetization | — | n/a | no |
| 220 coaching | `coaching_tier_configs`, `coaching_clients.tier_changed_at` (036 PARKED) | yes | no |
| 221 community | 210 tables + `challenges.*` / `profiles.location_*` cols | yes | no |
| 222 reliability | — | n/a | no |
| 223 daily | `user_daily_activity` (212) | no | **yes** |
| 224 real-workout | — | n/a | no |
| 230 daily perf | same as 223 | no | **yes** |

### Still needs credentials to verify (could not be checked in the sandbox)

1. **HogQL queries in `board_screens.py`** (`row_number()`, `leadInFrame()`,
   `properties.$screen_name`) — written to documented conventions, **never executed against a real
   PostHog project.**
2. **RevenueCat Charts API path in `board_daily.py`** — tested only against mocks, no RC key.
3. **`saved_workouts.badge_label`** sourcing buckets match three string literals verified against
   call sites, not production values.
4. **`lift_set_logs` row count** — 218's PR detection is a full-table scan.
5. **`coaching_clients.tier_changed_at`** — confirm it is actually populated before trusting
   per-coach churn.

---

## 13. Things that look wrong but are deliberate

**Do not "clean up" any of these without reading the linked rationale.**

| Looks wrong | Why it is correct |
|---|---|
| `216` and `220` and `221` are `plpgsql`, not `language sql` | Only `plpgsql` can guard a possibly-absent table/column. `language sql` validates at `CREATE FUNCTION` time and would make the migration fail to apply. §7.5 |
| `215`/`218`/`223` keep inline copies of the real-workout predicate instead of using the `224` view | They were already verified; churning working code for cosmetic DRY was rejected. The predicates are identical, verbatim. §7.7 |
| `paying_users_total` ≠ `paying_app_users` + `paying_coaching_clients` | It is a deduped headcount, not a sum. §7.3 |
| `paid_conversion_rate` uses a *narrower* numerator than `paying_users_total` | Numerator and denominator must describe the same population. §7.2 |
| Cohort cells are blank, not `0%` | The period has not elapsed. Showing 0% for a week that has not happened is the classic cohort-chart lie. |
| RevenueCat daily cells show `—` for older days | The Charts API is capped at 35 days; `$0` would be a lie. §6 |
| Coaching churned-clients shows `—` on some deploys | `tier_changed_at` is missing → unmeasurable. `0` would read as good news. §7.6 |
| Migration-drift detection is in Python, not SQL | A check inside 222's own RPC could never report 222 itself as unapplied. §5 |
| Executive net-new MRR is "an approximation" | No historical MRR ledger exists. §10 #3 |
| Growth's K-factor has acceptance baked in | No invite-sent event exists. §5 |
| An explicit "Unattributed" bucket instead of "organic" | No UTM/store-attribution signal exists at signup; calling it organic would be a fabrication. |
| Section services never `raise` | Contractual. The router's `_render()` is a backstop, not the primary path. §3 |
| `board_daily_metrics` uses `timezone('utc', ts)::date` everywhere | Explicit UTC. The old `ts >= s.day` form silently bucketed by *session* timezone. §8 |

---

## 14. Verification commands

```bash
# Web: typecheck + production build   (expect 0 errors, "Compiled successfully")
cd apps/web && npx tsc --noEmit && npx next build

# API: all 11 services import with the correct entry point
cd apps/api && ./.venv/bin/python -c "
import importlib
mods=['daily','executive','growth','retention','churn','screens','engagement','monetization','coaching','community','reliability']
print(sum(callable(getattr(importlib.import_module(f'app.services.board_{m}'), f'get_{m}_board', None)) for m in mods), '/ 11')"

# API: all 12 endpoints resolve
cd apps/api && ./.venv/bin/python -c "
from app.main import app
print(sorted(p for p in app.openapi()['paths'] if p.startswith('/admin/board')))"

# Which board sections are actually deployed on this environment
curl -H "X-Admin-Token: \$ADMIN_TOKEN" "\$API_BASE/admin/board/sections"
```

**Local SQL validation harness** (no Docker needed). Critical gotchas learned the hard way:
- Set `LC_ALL=C LANG=C` and pass `--locale=C` to `initdb`, or the postmaster dies with
  *"became multithreaded during startup"* on macOS.
- Put the socket in a **short** path (`/tmp/fitfo_sock`) — a deep scratchpad path exceeds the socket
  length limit.
- Create roles `anon`, `authenticated`, `service_role` **before** applying, or the `revoke` lines fail.
- Benchmark with `select length(t::text) from fn(N) t;`, **never** `select count(*)`.

---

## 15. Complete file inventory

### Created — SQL (`apps/api/sql/`)
| File | Lines | RPC |
|---|---|---|
| `213_board_executive.sql` | 756 | `board_executive_metrics` |
| `214_board_growth.sql` | 440 | `board_growth_metrics` |
| `215_board_retention.sql` | 761 | `board_retention_metrics` |
| `216_board_churn.sql` | 681 | `board_churn_metrics` (plpgsql) |
| `217_board_screens.sql` | 239 | `board_screen_proxy_metrics` |
| `218_board_engagement.sql` | 606 | `board_engagement_metrics` (returns jsonb) |
| `219_board_monetization.sql` | 576 | `board_monetization_metrics` |
| `220_board_coaching.sql` | 968 | `board_coaching_metrics` (plpgsql, guarded) |
| `221_board_community.sql` | 904 | `board_community_metrics` (plpgsql, guarded) |
| `222_board_reliability.sql` | 597 | `board_reliability_metrics` |
| `223_board_daily.sql` | 687 | `board_daily_metrics` |
| `224_board_real_workout.sql` | 64 | view `real_completed_workouts` |
| `230_board_daily_performance.sql` | 779 | `board_daily_metrics` (fast rewrite) |
| `README_board_migrations.md` | — | apply order, 21 gaps, consistency debt |

### Created — Python (`apps/api/app/`)
`routers/admin_board.py` (269) · `services/board_{daily,executive,growth,retention,churn,screens,engagement,monetization,coaching,community,reliability}.py`

### Created — Web (`apps/web/src/`)
`app/admin/board/{page,layout}.tsx` · `app/api/admin/board/[...path]/route.ts` ·
`components/admin/board/{primitives.tsx,BoardChrome.tsx,useBoardSection.ts}` ·
`components/admin/board/sections/*.tsx` (11 sections)

### Modified
`apps/api/app/main.py` (router import + registration) ·
`apps/web/src/components/admin/adminNav.tsx` (nav entry, `Gauge` icon) ·
`apps/api/app/services/board_daily.py` (timeout-vs-missing diagnosis) ·
`apps/api/app/services/board_coaching.py` (availability-flag hoisting)

### Added by the parallel workstream — not this session
`board_cache.py` · `board_coach_drilldown.py` · `board_window.py` · `boardWindow.ts` ·
`DataHubSection.tsx` · `lib/parseFastApiDetail.ts` · `226_board_all_time_window.sql` ·
"All time" support in the proxy route

---

## Final state

- ✅ TypeScript: **0 errors** across the whole web app
- ✅ Production build: compiles clean
- ✅ Python: 11/11 services import with the correct signature
- ✅ API: 12/12 endpoints resolve on the live app object
- ✅ Slug contract: UI tabs, component registry, API registry, route decorators all agree
- ✅ SQL: all 13 migrations applied and executed against real Postgres 16 — empty and seeded,
  `p_days ∈ {1, 30, 365, 0, -5, 99999, NULL}`
- ✅ Daily performance: 5,930 ms → 91 ms; two windows that never finished now ~0.1 s; output
  byte-identical
- ⬜ **Not committed. Migration `230` not yet applied to Supabase.**
