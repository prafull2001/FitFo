# Fitness Coaching App, App Skeleton

Single-file React SPA + Supabase backend that powers the use-it-get-it-free coaching model. This README is the deploy guide.

## What's here

```
app/
  index.html                          ← Coach + Client dashboards (single file)
  supabase/
    schema.sql                        ← Tables, views, RLS
    functions/
      adherence-eval/index.ts         ← Nightly free-month evaluator
      signup/index.ts                 ← Public signup endpoint
  README.md                           ← this file
```

## Deploy

### 1. Create a Supabase project

```bash
# Get the CLI: https://supabase.com/docs/guides/cli
supabase login
supabase projects create fitness-coach-app
```

Note the project ref (e.g. `rrdjjwjiqvinzbsjyxjs`) and the public anon key.

### 2. Run the schema

In the Supabase dashboard → SQL editor → paste `schema.sql` and run. The file is idempotent, safe to re-run if you iterate.

### 3. Seed the coach row

```sql
insert into coaches (email, name, handle, timezone, founder_price_cents, steady_price_cents, cohort_cap)
values ('coach@example.com', 'Jamie', 'jamie-coach', 'America/Los_Angeles', 6700, 9700, 30);
```

### 4. Deploy edge functions

```bash
cd fitness-coaching-app/app/supabase

supabase functions deploy adherence-eval --project-ref YOUR_REF --no-verify-jwt
supabase functions deploy signup         --project-ref YOUR_REF --no-verify-jwt
```

Set the service role key as a secret for `adherence-eval`:

```bash
supabase secrets set SUPABASE_SERVICE_ROLE_KEY=eyJ... --project-ref YOUR_REF
```

### 5. Schedule the nightly evaluator

Supabase cron (Database → Cron jobs):

```sql
select cron.schedule(
  'adherence-eval-nightly',
  '30 0 * * *',  -- 00:30 UTC; adjust per coach timezone
  $$ select net.http_post(
    'https://YOUR_REF.supabase.co/functions/v1/adherence-eval',
    '{}'::jsonb,
    '{"Content-Type": "application/json"}'::jsonb
  ); $$
);
```

Or use an external scheduler (cron-job.org, GitHub Actions on schedule) if you don't want pg_cron.

### 6. Configure the SPA

Open `app/index.html`. Replace the `APP_CONFIG` block:

```javascript
window.APP_CONFIG = {
  SUPABASE_URL: "https://YOUR_REF.supabase.co",
  SUPABASE_ANON_KEY: "eyJ...",     // public anon key, safe in client
  COACH_HANDLE: "jamie-coach",
};
```

### 7. Host the SPA

Vercel:

```bash
vercel deploy app/index.html
```

Netlify, Cloudflare Pages, plain S3, all work too. Single file, no build step.

### 8. Wire billing (out of scope of this plugin)

The plugin produces `credits` rows when a client earns the free month. The billing layer (Stripe, Paddle, Lemon Squeezy, whatever) subscribes to that table and applies the credit on next invoice.

Suggested flow with Stripe:

- Pre-charge: subscription set up with the founder or steady price
- Pre-renewal webhook: query `credits` for unapplied `free_month` credits for this client; if found, issue a one-time coupon for 100% off the next cycle, mark `credits.applied_at = now()`

This is ~30 lines of code in a separate edge function, not bundled here so coaches with non-Stripe billing aren't locked in.

## Demo mode

If `APP_CONFIG.SUPABASE_URL` still says `YOUR_PROJECT`, the SPA renders with demo data (a fictional cohort of 6 clients + a fictional client view). The role switcher in the header toggles between Coach and Client views.

This is the fastest way to see what the UI does without standing up a backend. The demo is real React state, not screenshots, every chip, toggle, and modal works.

## Iterating on the rule

The free-month rule lives in **two** places that must stay in sync:

1. `program-brief.md § 4`, the prose rule the coach + clients read
2. `app/supabase/functions/adherence-eval/index.ts`, the code that runs it

The `free-month-rule` skill updates both. Don't hand-edit the function, run the skill so § 4 + code stay aligned, then redeploy with `supabase functions deploy adherence-eval`.

For one-off overrides (rare, testing a different threshold), set `ADHERENCE_RULE_JSON` as a function secret:

```bash
supabase secrets set ADHERENCE_RULE_JSON='{"min_checkins":22,"min_workout_pct":75}' --project-ref YOUR_REF
```

## Smoke test checklist

After deploy:

- [ ] Open the landing page, submit the signup form, verify a row appears in `clients`.
- [ ] Run intake for a test client, verify `client_cycles` row created with correct `start_date`/`end_date`.
- [ ] Submit a daily check-in, verify the row in `daily_checkins` + the rolling adherence view updates.
- [ ] Manually call `adherence-eval` for a backdated cycle:
  ```bash
  curl -X POST https://YOUR_REF.supabase.co/functions/v1/adherence-eval
  ```
  Verify `client_cycles.earned_free_month` and `adherence_evaluations` populate.
- [ ] If earned, verify a row in `credits` with the right payload.
