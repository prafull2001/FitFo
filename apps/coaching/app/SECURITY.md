# Security posture, fitness-coaching-app

Last updated: 2026-05-27. This doc covers the access-control + abuse-prevention setup for the deployed app. Read this before opening the SPA to public traffic.

---

## 1 · Roles + key surface

| Surface | Identity | Key | Reach |
|---|---|---|---|
| SPA (browser) | anon | `SUPABASE_ANON_KEY` (in bundle, public) | Edge functions only. NOT direct table reads. |
| Edge functions | service role | `SUPABASE_SERVICE_ROLE_KEY` (function secret, never leaves Supabase) | Full table access. RLS bypassed. |
| Cron / scheduler | service role | + `CRON_SECRET` header | adherence-eval, apply-credit, notify-daily |
| Coach dashboard (future) | authenticated | per-coach Supabase Auth JWT | Coach-scoped reads via RLS (when wired) |

**Key principle:** the SPA's anon key is the only thing in the browser. Anything it can't read directly (and it can't read much) must go through an edge function. This means the function is the only place rate limiting + business logic lives, direct PostgREST writes from the SPA are not used.

---

## 2 · RLS coverage

RLS is enabled on every table that holds business data:
- `coaches`, `clients`, `client_cycles`, `daily_checkins`, `reviews`, `testimonials`, `credits`, `client_consents`, `adherence_evaluations`, `programs`, `rate_limits`

The only public read policy is on `testimonials`:
```sql
create policy anon_read_published on testimonials
  for select to anon
  using (status = 'published' and published_at is not null);
```
This is what the `published_testimonials` view exposes. Anything not in `status='published'` is invisible to anon.

**Everything else has zero policies**, under RLS, no policy means no access for non-service-role identities. Service-role bypass keeps the edge functions working.

When Supabase Auth gets wired (next phase), add policies like:
- `coaches`: `auth.uid() = id` for SELECT/UPDATE
- `clients`: `auth.uid() = coach_id OR auth.uid() = id` for SELECT
- `daily_checkins`: `client_id in (select id from clients where coach_id = auth.uid() or id = auth.uid())`

---

## 3 · Rate limiting

Implemented in `_shared/security.ts` via the `check_rate_limit` Postgres function. Buckets:

| Endpoint | IP cap | Email cap |
|---|---|---|
| `signup` | 5 / hour | 1 / day |
| `intake` | 3 / hour | 1 / day |

A `rate_limits` table tracks counts per (key, window). `cleanup_rate_limits(7)` should run nightly via cron to keep the table small.

**Why these caps:** a busy quiz funnel hits signup repeatedly from a single IP (the influencer's website). 5/hour absorbs that. Intake is heavier and per-client-once, so tighter caps are fine.

**Tuning:** if false-positive rate limits start blocking legit users, raise the IP cap first, the email cap is the harder safety net.

---

## 4 · Cron-only function auth

`adherence-eval`, `apply-credit`, and `notify-daily` require a `X-Cron-Secret` header matching the `CRON_SECRET` function secret. Without it: 401.

Set the secret once on deploy:
```bash
supabase secrets set CRON_SECRET="$(openssl rand -base64 32)" --project-ref $PROJECT_REF
```

Scheduler config (Supabase pg_cron example):
```sql
select cron.schedule(
  'adherence-eval-nightly',
  '30 0 * * *',
  $$
    select net.http_post(
      url := 'https://<project-ref>.supabase.co/functions/v1/adherence-eval',
      headers := jsonb_build_object('X-Cron-Secret', '<secret>'),
      body := '{}'::jsonb
    );
  $$
);
```

External schedulers (GitHub Actions, Cloudflare Cron, etc.) follow the same pattern.

---

## 5 · CORS + origins

CORS is currently `Access-Control-Allow-Origin: *` for ease of testing. Before public launch:
1. Decide your production domain(s) (e.g. `https://app.fitness-coach.com`)
2. Replace `*` in `_shared/security.ts` with that origin (or a comma-checked list)
3. Redeploy all functions

---

## 6 · What's NOT covered yet

- **No Supabase Auth wired.** Coach dashboard and client dashboard both run unauthenticated. Add this before any real user is signing in. Path: enable email magic-link auth in Supabase → add `signIn` calls in the SPA → add `auth.uid()`-scoped RLS policies.
- **No CSRF protection.** Edge functions accept POST from any origin. CSRF risk is low for the current endpoints (signup/intake are idempotent-ish + rate-limited) but should be addressed before authenticated state changes.
- **No webhook signature verification.** When you wire Stripe webhooks → apply-credit, add Stripe signature verification (Stripe-Signature header) in addition to the cron-secret.
- **Coach notifications.** When a client signs up / submits a review, the coach gets no email. Worth adding a Slack/email webhook in `signup` + `intake` so the coach knows in real time.

---

## 7 · Verification

`scripts/verify-deploy.sh` exercises:
- Public functions return 400/429 (not 401) → confirms they're reachable + open
- Cron functions return 401 without the secret → confirms they're locked
- Cron functions return 200/400 WITH the secret → confirms the secret works (only runs if you pass `CRON_SECRET` env var)
- Direct PostgREST reads of `clients`, `coaches`, `client_cycles`, `reviews`, `credits` return empty under RLS → confirms anon can't bypass functions

Run after every deploy:
```bash
SUPABASE_URL=... SUPABASE_ANON_KEY=... CRON_SECRET=... ./scripts/verify-deploy.sh
```
