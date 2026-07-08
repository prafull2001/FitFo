# Activation & growth analytics roadmap

PostHog project: **FitFo / Default project** (id 407085) on `us.posthog.com`.

Companion doc for the presale/launch funnel: [`launch-analytics.md`](./launch-analytics.md).

## North star

**Signup → first workout logged** is the metric to obsess over.

As of early 2026: ~20.1K users, ~2,059 with at least one workout logged → **~10% activation**.

Target: **20–30%** activation before chasing more top-of-funnel traffic. Paid conversion and retention should follow.

---

## Activation Funnel dashboard (build in PostHog)

Create a dashboard named **Activation Funnel** with this ordered funnel (14-day conversion window):

```text
Signup
→ Onboarding complete
→ Plan generated
→ Paywall viewed
→ Trial started
→ First workout started
→ First workout completed
→ Second workout completed
→ Paid conversion
```

**Break down every step by:**

- Creator (`signup_creator_id`, `first_creator_selected`, `coach_id`, `handle`)
- Goal (`training_goal`, from onboarding)
- Age group (`age_group`, from onboarding)
- Training split (`training_split`, from onboarding / plan)
- Experience level (`experience_level`, from onboarding)
- Signup source (`utm_source`, `referral_code`, `source_link`)
- Trial vs paid (`is_paid`, `subscription_status`)

### Canonical funnel event mapping

| Funnel step | Canonical event | Status | Notes |
|-------------|-----------------|--------|-------|
| Signup | `account_created` | ✅ Live | Also `sign_up_completed`, `email_sign_up_completed`, etc. |
| Onboarding complete | `onboarding_completed` | ✅ Live | `App.tsx` after first onboarding save |
| Plan generated | `plan_generated` | ⚠️ Partial | Audience tab counts saved workouts; event still planned |
| Paywall viewed | `paywall_viewed` | ✅ Live | `PaywallScreen.tsx` |
| Trial started | `trial_started` | ⚠️ Partial | Audience tab counts trialing + creator codes; explicit event planned |
| First workout started | `start_workout_tapped` / `workout_started` | ✅ Live | `activationAnalytics.ts` |
| First workout completed | `workout_completed` | ✅ Live | Sets `first_workout_completed_at` on person |
| Second workout completed | `workout_completed` (2nd) | ✅ Live | [`/admin/audience`](https://www.fitfo.app/admin/audience) funnel step |
| Paid conversion | `subscription_started` | ✅ Live | Audience tab counts active Pro subscriptions |

---

## Priority 1 — Creator attribution

Know which creator, link, or campaign brought each user and which creators actually convert (not just drive traffic).

### Person properties (set at signup, `$set_once` where noted)

| Property | Description | Status |
|----------|-------------|--------|
| `signup_creator_id` | Creator/coach ID from landing link or deep link | ⚠️ Partial | PostHog `$set_once` via `growthAnalytics.ts` |
| `first_creator_selected` | First creator followed or program joined | ⚠️ Partial | `first_creator_selected` event + `$set_once` on community join |
| `source_link` | Full URL or deep link that opened the app | ⚠️ Partial | PostHog `$set_once` via `growthAnalytics.ts` |
| `referral_code` | Referral or access code used at signup | ⚠️ Partial | PostHog + Audience tab referral ledger |
| `utm_source` | UTM source | ⚠️ Partial | PostHog `$set_once` via `growthAnalytics.ts` |
| `utm_campaign` | UTM campaign | ⚠️ Partial | PostHog `$set_once` via `growthAnalytics.ts` |
| `utm_medium` | UTM medium | ⚠️ Partial | PostHog `$set_once` via `growthAnalytics.ts` |
| `handle` | Creator handle (web + mobile) | ✅ Live | Web `CreatorContext` |

### Events

| Event | When | Status |
|-------|------|--------|
| `creator_code_redeemed` | Pro/creator code applied | ✅ Live |
| `creator_pass_redeemed` | Free pass redeemed | ✅ Live |
| `referral_redeemed` | Referral code at signup | ✅ Live |
| `program_joined` | Access code / program claimed | ✅ Live |
| `community_joined` | Coaching community claimed | ✅ Live |

---

## Priority 2 — Activation funnel events

| Event | When | Status | Existing alias |
|-------|------|--------|----------------|
| `sign_up_initiated` | User taps sign up | ✅ Live | |
| `signup_started` | Alias for above | ❌ Planned | Mirror `sign_up_initiated` |
| `signup_completed` | Account created | ✅ Live | `account_created`, `sign_up_completed` |
| `onboarding_started` | First onboarding screen shown | ⚠️ Partial | `signup_onboarding_started_from_login` only |
| `onboarding_completed` | Onboarding saved | ✅ Live | |
| `onboarding_step_viewed` | Each onboarding step | ❌ Planned | Drop-off analysis |
| `plan_generated` | Plan built (custom, AI, quick start) | ⚠️ Partial | `custom_program_built` only |
| `plan_accepted` | User keeps generated plan | ❌ Planned | |
| `plan_regenerated` | User regenerates plan | ❌ Planned |
| `paywall_viewed` | Paywall shown | ✅ Live | |
| `trial_explainer_viewed` | Trial explainer shown | ✅ Live | |
| `trial_started` | Store trial begins | ❌ Planned | Wire from RevenueCat purchase |
| `first_workout_started` | First session start | ⚠️ Partial | `$set_once first_workout_started_at` on person |
| `first_workout_completed` | First session finish | ⚠️ Partial | `$set_once first_workout_completed_at` on person |

---

## Priority 3 — Workout quality

Explains what users want, whether plans fit, and how deeply they engage.

### Events

| Event / metric | Properties | Status |
|----------------|------------|--------|
| `workout_started_at` | ISO timestamp on person `$set_once` | ⚠️ Partial | `first_workout_started_at` only |
| `workout_completed_at` | ISO timestamp on person `$set` | ✅ Live | `last_workout_completed_at` |
| `completion_percentage` | 0–100 on `workout_completed` | ❌ Planned | |
| `sets_logged_count` | Per session | ❌ Planned | |
| `exercises_skipped_count` | Per session | ❌ Planned | |
| `exercises_swapped_count` | Per session | ❌ Planned | |
| `weights_entered_count` | Per session | ❌ Planned | |
| `prs_hit_count` | Per session / week | ❌ Planned | Strength analytics exists in-app; not in PostHog |
| `first_workout_type` | PPL, upper/lower, full body, etc. | ❌ Planned | From quick start / plan generator |
| `time_to_first_workout_hours` | Signup → first set logged | ⚠️ Partial | `hours_since_signup` on activation events |

### Existing workout events

- `workout_started`, `start_workout_tapped`, `workout_completed` — `activationAnalytics.ts`
- `first_workout_logged`, `first_exercise_logged` — launch funnel
- `workout_saved`, `workout_scheduled`, `workout_import_*` — `App.tsx`
- `custom_program_built`, `custom_program_deleted` — custom program flow
- `form_guide_opened`, `form_video_played`, `form_step_viewed` — support/help signal

---

## Priority 4 — Retention

| Person property / event | Description | Status |
|-------------------------|-------------|--------|
| `last_workout_at` | Last completed workout | ✅ Live | `last_workout_completed_at` |
| `current_streak` | Consecutive training days | ❌ Planned | Compute in app or nightly job |
| `longest_streak` | Best streak ever | ❌ Planned | |
| `workouts_last_7_days` | Rolling count | ❌ Planned | |
| `workouts_last_30_days` | Rolling count | ❌ Planned | |
| `days_since_last_workout` | Churn / reactivation signal | ❌ Planned | |
| `user_returned_next_day` | Second-day return | ✅ Live | `launchAnalytics.ts` |

---

## Priority 5 — Payment & churn

| Event / property | Description | Status |
|------------------|-------------|--------|
| `paywall_view_count` | Increment on each view | ❌ Planned | Only `paywall_viewed` events today |
| `upgrade_prompt_shown` | Feature-gated paywall prompt | ✅ Live | Includes `reason` |
| `subscription_started` | Purchase success | ✅ Live | |
| `subscription_restored` | Restore success | ✅ Live | |
| `trial_started_at` | Person property | ⚠️ Partial | RC webhook → admin; not on PostHog person |
| `trial_cancelled_at` | Person property | ❌ Planned | |
| `subscription_cancelled_at` | Person property | ❌ Planned | |
| `trial_cancellation_feedback_submitted` | Cancel reason capture | ✅ Live | `reason`, `has_free_text` |
| `cancel_refund_request` | Canonical cancel/refund | ✅ Live | Web + mobile |
| `cancel_retention_offer_accepted` / `_declined` | Retention step | ✅ Live | |
| `trial_day_at_cancel` | Day 0 vs day 2 vs day 3 cancel | ❌ Planned | Derive from `trial_started_at` |
| `cancel_reason` | 1-tap reason enum | ⚠️ Partial | On cancel feedback event; add to person `$set` |
| `refund_reason` | Refund form | ⚠️ Partial | `cancel_refund_request` on web |

Suggested **cancel_reason** values (1-tap):

- `too_expensive`
- `not_useful`
- `confusing`
- `already_have_plan`
- `technical_issue`
- `other`

---

## Other high-value signals

| Signal | Event / property | Status |
|--------|------------------|--------|
| Creator content viewed/imported | `workout_import_initiated`, `workout_import_completed` | ✅ Live |
| Most-used muscles / categories | Person `$set` from workout history | ❌ Planned |
| Support / help clicks | `form_guide_*`, feature suggestion events | ⚠️ Partial |
| Notification opened → workout | Push deep link + `workout_started` correlation | ❌ Planned |
| Paywall → trial → paid by segment | Funnel + breakdowns above | ❌ Dashboard only |

---

## Implementation order

1. **Person properties at signup** — `utm_*`, `signup_creator_id`, `referral_code`, `source_link` (deep link + web referrer).
2. **Onboarding step events** — `onboarding_step_viewed` with `step_name` for drop-off.
3. **Plan funnel** — `plan_generated`, `plan_accepted`, `plan_regenerated` with `plan_type`, `training_split`.
4. **Workout quality on `workout_completed`** — completion %, sets logged, swaps/skips, PRs.
5. **Retention person properties** — streaks, rolling 7/30-day counts, `days_since_last_workout`.
6. **Trial lifecycle** — `trial_started`, `trial_cancelled_at`, `trial_day_at_cancel` synced from RevenueCat webhook.
7. **PostHog dashboard** — Activation Funnel with breakdowns (see top of doc).

---

## Code touchpoints

| Area | File |
|------|------|
| Activation events | `apps/mobile/src/lib/activationAnalytics.ts` |
| Launch funnel | `apps/mobile/src/lib/launchAnalytics.ts` |
| Web funnel | `apps/web/src/lib/analytics.ts` |
| Paywall / trial | `apps/mobile/src/screens/PaywallScreen.tsx`, `TrialExplainerScreen.tsx` |
| Onboarding complete | `apps/mobile/App.tsx` |
| Cancel feedback | `apps/mobile/App.tsx`, `apps/web/src/lib/analytics.ts` |
| Form guide / help | `apps/mobile/src/lib/formGuideAnalytics.ts` |
| Admin RC state | `apps/web/src/app/admin/users/page.tsx` |
| **Audience funnel + attribution** | [`/admin/audience`](https://www.fitfo.app/admin/audience) via `admin_audience.py` |
| Mobile signup attribution | `apps/mobile/src/lib/growthAnalytics.ts` |

When adding events, prefer helpers in `activationAnalytics.ts` or a future `growthAnalytics.ts` rather than raw `posthog.capture` scattered in screens.
