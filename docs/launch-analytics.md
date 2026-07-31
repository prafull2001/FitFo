# Launch analytics (PostHog)

Canonical coaching funnel events (one completion per person / checkout session).
Implemented in `apps/web/src/lib/analytics.ts` (client) and
`apps/api/app/services/coaching_funnel_analytics.py` (server terminals).

Legacy names (`landing_page_opened`, `join_now_clicked`, `contact_captured`, …)
are still mirrored so older insights keep working.

## Canonical funnel events

| Step | Event | When |
|------|-------|------|
| 1 | `landing_viewed` | Landing mount (once per session) |
| 2 | `apply_clicked` | Apply / Join CTA (once per person+creator/session) |
| 3 | `contact_submitted` | Basics step continue (once) |
| 4 | `application_completed` | Quiz / commitment finished (once) |
| 5 | `checkout_started` | Stripe/Commas session created (once per `checkout_session_id`) |
| 6 | `checkout_completed` | Card saved / paid (client return + server webhook) |
| 7 | `trial_started` | Trial entitlement granted (same moment for 2:1) |
| 8 | `subscription_activated` | First real invoice paid after trial (server) |

## Required properties

Every funnel capture should include:

```text
user_id
anonymous_id
creator_slug
application_id
checkout_session_id
subscription_id
tier
timestamp
```

Plus `offer`, `page`, `source` / `handle` for attribution. Missing ids are
omitted (null) until known — never invent them.

## Deduplication

- Client: `sessionStorage` gate + PostHog `$insert_id`
  - `landing_viewed` / `apply_clicked` / `contact_submitted` / `application_completed`
    → `{event}:{creator}:{person}`
  - `checkout_*` / `trial_started` → `{event}:{checkout_session_id}`
  - `subscription_activated` → `{event}:{subscription_id}`
- Server webhook fulfillment emits the same `$insert_id` keys so client retries
  and webhook retries collapse to one event in PostHog.

Do **not** count:

- React remounts / Strict Mode
- Sticky CTA re-clicks after the first apply open
- Contact re-fire at checkout start
- Embedded Stripe mount after `checkout_started` already fired
- Plan selection as checkout (`apply_plan_selected` is intent only)

## Other launch events

| Event | Platform | Notes |
|-------|----------|-------|
| `ios_clicked` / `android_clicked` | Web | Store links |
| `signed_up` / `account_created` | Mobile | App account |
| `program_joined` / `community_joined` | Mobile | Access redeem |
| `first_workout_logged` | Mobile | Activation |
| `cancel_refund_request` | Web + mobile | Churn signal |

## Admin funnel

`/admin/2on1-funnel` reads HogQL via `apps/api/app/services/posthog_admin.py`.
Step keys stay on legacy names for UI stability; aliases include the canonical
set above.

## Env checklist

**Web:** `NEXT_PUBLIC_POSTHOG_KEY`, `NEXT_PUBLIC_POSTHOG_HOST`  
**API (server terminals):** `POSTHOG_PROJECT_TOKEN`, `POSTHOG_HOST`  
**Mobile (EAS):** `POSTHOG_PROJECT_TOKEN`, `POSTHOG_HOST`

Without keys, events no-op safely; pages still work.
