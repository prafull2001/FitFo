# Admin Data Board — One-Page Summary

**Full context:** [`handoff.md`](handoff.md) — **hand that file to Claude (or any AI assistant) and it
will understand this entire subsystem**: every decision, every bug and how it was proven, and a list
of things that look wrong but are deliberate.

**Ticket:** FITFO-644 · **Branch:** `main` · **Status:** built & verified, **not committed**

---

## What it is

A new admin page at **`/admin/board`** — 11 tabs covering the whole company. URL-synced state, so any
view is a shareable link. ~8k lines SQL · ~4.9k Python · ~8.5k TypeScript.

**Daily** (default) · Executive · Growth · Retention · Churn · Screens · Engagement · Money ·
Coaching · Community · Reliability

Every section is the same 4-layer contract:
`SQL RPC → board_<domain>.py → admin_board.py → /api/admin/board/[...path] → <Domain>Section.tsx`

Design rules baked in: no naked numbers (every KPI has a prior-period delta, a written definition,
and `higherIsBetter`); loading / error / no-data are three distinct states; a cohort cell that hasn't
elapsed renders blank, never `0%`; services never raise; no chart library (hand-rolled SVG).

---

## 🔴 Do this first

```bash
psql "$DATABASE_URL" -f apps/api/sql/230_board_daily_performance.sql
```

The Daily tab currently **times out** (`57014`). Migration `226` (parallel workstream) raised the
window clamp 365→9999 days, and `board_daily_metrics` built a 9999-row day spine running nested-loop
range joins against unbounded tables. Fixed and measured:

| Window | Before | After |
|---|---|---|
| 30d | 5,930 ms | **91 ms** |
| 365d | never finished (>10 min) | **109 ms** |
| All | never finished | **136 ms** |

Output is **byte-identical** across all 24 fields. Same numbers, just fast.

**Apply order for a fresh deploy:** `210, 211, 212` → `224` → `213–223` → `226` → **`230` last**.
Full dependency table in `handoff.md` §12.

---

## Bugs fixed (all found by audit, all proven)

| Severity | Bug |
|---|---|
| 🔴 | **Executive MRR/ARR was 100× too small** — micros→dollars mislabeled as cents, then divided by 100 again. $9.99/mo rendered as $0.0999, on the first tab an investor sees. |
| 🔴 | **Paid conversion could exceed 100%** (observed 200%) — coaching buyers with no app profile counted against a profiles-only denominator. |
| 🔴 | **Paying users double-counted twice over** — across billing systems, and `count(*)` on entitlements counted contracts not people. |
| 🔴 | **`/admin/board/daily` had no route handler** — the default tab would 404. |
| 🔴 | **Migration 220 couldn't be applied at all** — unguarded refs to a PARKED block. Now guarded; verified across 48 scenarios. |
| 🔴 | **Coaching churn showed `0` when it was unmeasurable** — reads as good news. Now shows `—`. |
| 🟠 | **Synthetic rows (`rest_day`, `streak_freeze`) counted as real workouts** in 5 of 8 places. A user coasting on freezes read "still training" on Churn and "zero activity" on Retention. Fixed via migration `224`; activation dropped from a fake 100% to a real 50%. |
| 🟡 | NULL rendering as "unknown" instead of zero; 2 inverted `higherIsBetter` flags; an error message blaming a missing migration for a timeout. |

---

## 🔴 The most important finding isn't a dashboard bug

**Your screen analytics are actively mislabeled, not merely incomplete.** `apps/mobile/App.tsx` has
exactly **one** `posthog.screen()` call site, collapsing 49 screens into ~17 buckets, with
`captureScreens: false`. **15 screens emit nothing** and inherit the previously-active bucket — so
their traffic is **attributed to the wrong screen**. The dark set includes `ViewPlansScreen`,
`TrialExplainerScreen`, `UsernameScreen`, `OnboardingReviewScreen`, `WorkoutSummaryScreen`,
`CoachingIntroScreen` — **the paywall and the onboarding funnel.**

Four more that block real measurement:
- **Workout abandonment rate is uncomputable** — `active_workout_sessions` is an overwritten
  heartbeat, so there's no record a workout ever *started*.
- **No revenue history exists** — RC/Stripe MRR are live point-in-time reads. Root cause of ~8
  caveats. A nightly `daily_metric_snapshots` table fixes all of them (schema drafted, deliberately
  not built — it needs a prod-writing cron, which is your call).
- **`dm_reports` has no `status`/`resolved_at`** — a DM abuse report can never be marked resolved.
  Compliance risk.
- **No webhook received/failed ledger** — a failed handler leaves zero trace.

Full 21-item list: `apps/api/sql/README_board_migrations.md`.

---

## ⚠️ Needs a decision, not a fix

1. **`_apply_fitfo_list_price_mrr` fabricates app MRR.** It overrides RevenueCat's real Charts-API
   number with `active_subscriptions × $9.99` flat, ignoring annual subscribers. Its docstring says
   "$6/mo" against a $9.99 constant. **Confirmed live:** the RC MRR tile reads **$5,874** against 588
   subs — exactly `588 × 9.99`. That tile is a headcount times a constant, not your MRR.
2. **`_money_metric_to_cents` guesses units** (whole number = cents, fractional = dollars), so a real
   `$50.00` reads as 50¢. Feeds the Daily RC series. Needs one look at a live API response.
3. **MRR is computed 6–7 non-reconciling ways**; per-coach GMV (raw) won't sum to company GMV
   (refund-netted, filtered). Both need one canonical helper.

---

## Still unverified (needs credentials I didn't have)

- HogQL queries in `board_screens.py` — never run against a real PostHog project
- RevenueCat Charts API path in `board_daily.py` — mocks only, no key
- `saved_workouts.badge_label` bucket values; `lift_set_logs` size (218 does a full scan)

---

## Final state

✅ 0 TypeScript errors · ✅ production build clean · ✅ 11/11 services import · ✅ 12/12 endpoints
resolve · ✅ all 13 migrations executed against real Postgres 16 (empty + seeded, `p_days ∈ {1, 30,
365, 0, -5, 99999, NULL}`)
⬜ **Not committed** · ⬜ **Migration 230 not yet applied**

**Open question for the CEO:** the "All" window is cheap now but a 730-row ledger isn't presentable
on a *daily* board. Suggest capping Daily at 90 days and leaving "All" to Executive and Money.
