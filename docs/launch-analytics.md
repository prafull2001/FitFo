# Launch analytics (PostHog)

Canonical event names for the Jacob & Nuno / 2:1 launch funnel. All new code should
fire these names; legacy aliases (`presale_viewed`, `checkout_opened`, …) are mirrored
automatically where noted in `apps/web/src/lib/analytics.ts`.

## Funnel events

| Step | Event | Platform | Where it fires |
|------|-------|----------|----------------|
| 1 | `landing_page_opened` | Web | 2:1 presale, creator presale/storefront, `/launch`, `/app` |
| 2 | `email_phone_captured` | Web | Presale forms, 2:1 apply modal (before card) |
| 3 | `checkout_started` | Web | Stripe checkout mount (also `checkout_opened`) |
| 4 | `card_hold_payment_completed` | Web | $0 card hold success or paid checkout success |
| 5 | `ios_clicked` | Web | Launch access screen, `/app` App Store link |
| 6 | `android_clicked` | Web | Launch access screen |
| 7 | `app_opened` | Mobile | Once per session after auth (`activationAnalytics`) |
| 8 | `account_created` | Mobile | OTP signup verify (also `sign_up_completed`) |
| 9 | `program_joined` | Mobile | Access code redeemed |
| 10 | `community_joined` | Mobile | Same redeem (also `coaching_community_claimed`) |
| 11 | `first_workout_viewed` | Mobile | First workout preview open (once per user) |
| 12 | `first_workout_logged` | Mobile | First set logged ever (also `first_exercise_logged`) |
| 13 | `user_returned_next_day` | Mobile | Second-day app open after signup |
| 14 | `cancel_refund_request` | Web + mobile | Cancel interview form, trial cancel feedback |

Common properties: `handle`, `coach_id`, `source`, `page`, `offer`, `flow` (`card_hold` | `paid`).

## Daily dashboard (build in PostHog)

Create a dashboard **“Launch — daily ops”** with these tiles:

### Acquisition
- **Signups** — Trends → `email_phone_captured` (daily, unique users)
- **Card holds** — Trends → `card_hold_payment_completed` where `flow = card_hold`
- **Paid customers** — Trends → `card_hold_payment_completed` where `flow = paid`

### Store clicks
- **iOS vs Android** — Trends → `ios_clicked` + `android_clicked` (breakdown none, compare series)

### Activation
- **Activation rate** — Funnel: `account_created` → `community_joined` → `first_workout_logged` (conversion window 7d)
- **Workout logs** — Trends → `first_workout_logged` + `workout_completed` (daily)

### Community
- **Community joins** — Trends → `community_joined` (daily)

### Retention & churn
- **Next-day return** — Trends → `user_returned_next_day` (daily)
- **Churn / refund signals** — Trends → `cancel_refund_request` (daily)

### Full funnel (weekly review)
Funnel insight (ordered, 14-day window):

1. `landing_page_opened`
2. `email_phone_captured`
3. `checkout_started`
4. `card_hold_payment_completed`
5. `ios_clicked` OR `android_clicked`
6. `app_opened`
7. `account_created`
8. `community_joined`
9. `first_workout_logged`

## Embed in FitFo admin

Set in web env (same project as production):

```bash
NEXT_PUBLIC_POSTHOG_DASHBOARD_EMBED_URL=https://us.posthog.com/embedded/…
NEXT_PUBLIC_APP_HEALTH_DASHBOARD_ENABLED=1
```

Then open `/admin/dashboard`.

## Env checklist

**Web:** `NEXT_PUBLIC_POSTHOG_KEY`, `NEXT_PUBLIC_POSTHOG_HOST`  
**Mobile (EAS):** `POSTHOG_PROJECT_TOKEN`, `POSTHOG_HOST`

Without keys, events no-op safely; pages still work.

## Legacy mapping

| Canonical | Legacy (still fired) |
|-----------|---------------------|
| `landing_page_opened` | `presale_viewed`, `storefront_viewed` |
| `email_phone_captured` | `presale_phone_submitted` |
| `checkout_started` | `checkout_opened` |
| `card_hold_payment_completed` | `payment_submitted` or `purchase_completed` |
| `account_created` | `sign_up_completed` |
| `community_joined` | `coaching_community_claimed` |
| `first_workout_logged` | `first_exercise_logged` |

PostHog project: **FitFo / Default project** (id 407085) on `us.posthog.com`.

**Growth / activation roadmap** (creator attribution, workout quality, churn, Activation Funnel dashboard): [`activation-analytics-roadmap.md`](./activation-analytics-roadmap.md).
