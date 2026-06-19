# Coaching Backend Migration Audit

Phase: **1 / audit only**  
Target: move Jacob/Nuno coaching behavior from Supabase Edge Functions into `apps/api` FastAPI without changing app-side behavior first.  
Non-goal: no endpoint implementation, no SQL squash, no `index.html` rewrite, no forced `clients`/`profiles` merge.

## 0. Executive recommendation

Use a strangler migration.

The SPA should keep its current screens and request shapes at first. FitFo should add a small coaching API surface in `apps/api` that mirrors the existing Edge Function response contracts, backed by Supabase Postgres through existing service-role helpers. Only after the mirrored endpoints are stable should the SPA move from `{SUPABASE_URL}/functions/v1/*` to a thin `COACHING_API_BASE` adapter.

Recommended database stance for Phase 2: **keep coaching data separate from FitFo user data** using a `coaching_` table prefix or a `coaching` Postgres schema. Do not merge `clients` into `profiles` until identity, billing ownership, and auth lifecycle are settled.

## 1. Audit source status

### Files requested by the migration brief

| Path | Status on current `main` | Notes |
| --- | --- | --- |
| `apps/api/README.md` | found | Confirms FastAPI backend, Supabase service role usage, phone OTP auth, SQL migration list, router/service patterns. |
| `apps/api/app/services/supabase_db.py` | found | Existing Supabase client factory and helper/service home. Coaching should reuse this pattern. |
| `apps/api/app/main.py` | found | Existing router registration pattern. Coaching routers should be added here only after Phase 2 approval. |
| `apps/coaching/app/supabase/schema.sql` | found | Base coaching schema includes `coaches`, `clients`, cycles, check-ins, reviews, testimonials, credits, consents, adherence, RLS, rate limits. |
| `apps/coaching/app/supabase/functions/me-cohort/index.ts` | found | Coach dashboard hydrator. |
| `apps/coaching/app/supabase/functions/client-login/index.ts` | found | Public client password login and token mint. |
| `apps/coaching/app/supabase/functions/stripe-webhook/index.ts` | found | Stripe webhook/idempotency/tier sync logic. |
| `apps/coaching/app/supabase/functions/_shared/auth.ts` | found | Coach passcode + client token model. |
| `apps/coaching/app/supabase/functions/_shared/security.ts` | found | CORS, rate-limit, cron-secret helpers. |
| `apps/coaching/app/index.html` | found but empty | Cannot grep `FN_BASE` call sites from current `main` because file content is blank. |
| `apps/coaching/app/SECURITY.md` | not found at requested path | Auth/rate-limit model inferred from `_shared/auth.ts`, `_shared/security.ts`, function headers, and schema comments. |
| `apps/coaching/app/supabase/migrations/` | path exists but not directory-listed by this audit pass | Individual known migration files are fetchable, but full 96-file ordered list needs local checkout or directory listing. |

### Important audit gap

This document intentionally does **not** pretend that the missing/blank files were inspected. Before Phase 2 starts, run a local inventory script against the working tree to generate the exact 96 migration names and all 81 function directories:

```bash
find apps/coaching/app/supabase/migrations -maxdepth 1 -type f -name '*.sql' | sort
find apps/coaching/app/supabase/functions -maxdepth 2 -name index.ts | sort
python - <<'PY'
from pathlib import Path
for p in sorted(Path('apps/coaching/app/supabase/migrations').glob('*.sql')):
    first = next((l.strip() for l in p.read_text(errors='ignore').splitlines() if l.strip() and not l.strip().startswith('--')), '')
    print(p.name, '=>', first[:140])
PY
```

## 2. Inventory

### 2.1 Coaching migration domains

The base schema and inspected migrations show these domains:

| Domain | Tables / objects | Purpose |
| --- | --- | --- |
| Coach identity | `coaches` | One row per influencer-coach. Handles Jacob/Nuno/demo, public branding, passcode hash, Stripe URLs, contact links. |
| Client identity | `clients` | Coaching customer/client record. Email/password/tier/status are coaching-specific and should not be collapsed into FitFo `profiles` yet. |
| Program/cycles | `programs`, `client_cycles` | Program versions and 30-day client cycles. |
| Daily adherence | `daily_checkins`, `client_adherence` view, `adherence_evaluations` | Client check-ins, rolling adherence, free-month evaluator audit log. |
| Reviews/testimonials | `reviews`, `testimonials`, `published_testimonials` view | End-of-cycle review capture and consented marketing/testimonial publishing. |
| Billing | `credits`, `stripe_events`, Stripe IDs on `clients`, tier columns | Subscription/tier sync, free-month credits, webhook dedupe. |
| Legal/consent | `client_consents`, `legal_documents` | Consent acceptance and public legal docs. |
| Rate limiting | `rate_limits`, `check_rate_limit`, `cleanup_rate_limits` | DB-backed abuse control used by public and auth endpoints. |
| Automation | `automations`, `automation_runs`, messaging/notification tables | Email/SMS/DM/push drip delivery. |
| Community | `community_channels`, posts, moderation queues | Client/coach community surfaces exposed by `me-client` and `me-cohort`. |
| Sessions/calls | session/call tables, Cal.com/Fireflies fields | Group calls, meeting notes, session surfaces. |
| Nutrition/body/progress | nutrition, body, training maxes/self-program fields | Client dashboard modules. |
| Leads/waitlist | `leads`, signup/waitlist source fields | Public signup, lead magnet, pre-checkout flow. |

#### Known inspected migrations

| Migration | Purpose |
| --- | --- |
| `schema.sql` | Idempotent base schema: coaches, clients, cycles, programs, daily check-ins, reviews, testimonials, credits, consents, adherence view, published testimonials view, RLS, rate limit RPCs. |
| `20260605210000_coach_meta_post_pivot.sql` | Adds post-pivot coach metadata fields: `brand_name`, group-call URL, ManyChat link, Fireflies webhook URL. |

#### Full 96 migration inventory status

The brief says there are **96** coaching SQL migrations. This audit pass could not safely list all 96 filenames from the connector because the directory API was unavailable and current audit access did not expose a recursive tree. Do not squash migrations into `036_` until the exact ordered list is generated locally and pasted/committed into this section.

Recommended Phase 1 completion command:

```bash
find apps/coaching/app/supabase/migrations -maxdepth 1 -type f -name '*.sql' | sort > /tmp/coaching_migrations.txt
```

Then classify each migration into:

- auth/security
- coach profile/settings
- client lifecycle/intake
- program/workout generation
- nutrition/body/progress
- community/messages/notifications
- billing/Stripe
- legal/consent
- automation/crons
- parked/deferred experiments

### 2.2 Edge function inventory

#### Auth models observed

| Auth model | Existing mechanism | Porting approach |
| --- | --- | --- |
| Public/anon | No auth, optional rate limit | FastAPI public router with same CORS + rate limit behavior. |
| Coach passcode | `X-Coach-Passcode`, env passcodes, DB `coaches.passcode_hash` fallback | Preserve short-term; implement dependency like `require_coach_request`. |
| Client token | `X-Client-Token` or `?client_token=`, HMAC of `client_id` | Preserve short-term; implement dependency like `require_client_token`. |
| Client password login | Public POST email/password, PBKDF2 verify, mint client token | Port as-is before changing identity model. |
| Cron secret | `X-Cron-Secret` header | Keep secret-gated endpoints or move to scheduler/worker after decision. |
| Stripe webhook | Stripe signature verification | Keep on old stack until last; webhook cutover is high-risk. |

#### Inspected functions

| Function | Method | Auth | Primary tables touched | Purpose / notes |
| --- | --- | --- | --- | --- |
| `me-cohort` | GET/POST + OPTIONS | Coach passcode | `coaches`, `clients`, `client_cycles`, community/moderation/session/message tables | Coach dashboard hydrator. Supports overview and `?client_id=` deep dive. Good read-only first port candidate. |
| `me-coach-public` | GET or POST + OPTIONS | Public | `coaches` | Public brand/checkout metadata for landing/pricing flow. Good first port candidate. |
| `legal-docs` | GET/POST + OPTIONS | Public | `legal_documents` | Public current legal docs list or one doc by slug. Good first port candidate. |
| `client-login` | POST + OPTIONS | Public + rate limit | `clients`, event log table | Verifies email/password and mints HMAC client token. Port after read-only endpoints because auth regressions can lock users out. |
| `signup` | POST + OPTIONS | Public + rate limit | `coaches`, `clients`, `client_cycles` | Public signup/waitlist/client creation. Port only after DB schema is settled. |
| `intake` | POST + OPTIONS | Public + rate limit | `coaches`, `clients`, `client_consents`, `client_cycles` | Intake completion, consent writes, cycle creation, active flip. Medium risk. |
| `me-client` | GET/POST + OPTIONS | Client token | `clients`, `coaches`, `community_channels`, cycles/check-ins/program/session/message/nutrition tables | Client dashboard hydrator. Response contract is broad; port after coach read-only slice. |
| `adherence-eval` | POST | Cron secret | `client_adherence`, `clients`, `client_cycles`, `adherence_evaluations`, `credits` | Nightly free-month evaluator. Keep old until scheduler decision. |
| `automation-runner` | POST + OPTIONS | Cron secret | `automation_runs`, `automations`, `leads`, `clients`, `coaches`, messages, notifications | Once-per-minute automation dispatcher via email/SMS/DM/push. Keep old until last. |
| `stripe-webhook` | POST + OPTIONS | Stripe signature | `stripe_events`, `leads`, `clients`, `coaches`, automation/event tables | High-risk billing/tier sync. Keep old until final cutover. |

#### Full 81 function inventory status

The brief says there are **81** edge functions. This audit pass verified key representative functions and shared auth/security modules, but did not enumerate all 81 directories because recursive directory listing was unavailable. Before Phase 2, generate the exact function table with:

```bash
find apps/coaching/app/supabase/functions -mindepth 2 -maxdepth 2 -name index.ts | sort
```

For each function, fill:

| Function | Method | Auth model | Tables touched | Port priority |
| --- | --- | --- | --- | --- |
| `<name>` | `<GET/POST/etc>` | `<public/coach/client/cron/webhook>` | `<tables>` | `<first/early/mid/last>` |

### 2.3 pg_cron jobs

Known/suspected cron jobs from inspected code and README:

| Job | Schedule | Target | Auth | Notes |
| --- | --- | --- | --- | --- |
| `adherence-eval-nightly` | `30 0 * * *` in old README example | `adherence-eval` | Cron secret should be required | Evaluates completed cycles and writes credits. |
| `automation-runner` | every minute per function header | `automation-runner` | Cron secret | Dispatches pending `automation_runs`. |
| rate-limit cleanup | nightly/manual | `cleanup_rate_limits()` RPC or scheduled SQL | DB | Keeps `rate_limits` small. |

Full pg_cron audit needs this grep locally:

```bash
grep -R "cron.schedule\|net.http_post\|pg_cron\|cleanup_rate_limits" -n apps/coaching/app/supabase/migrations apps/coaching/app/supabase/schema.sql
```

## 3. Overlap analysis

### 3.1 FitFo tables already in `apps/api`

FitFo API already uses Supabase as Postgres, not as the Edge Function runtime. Existing backend patterns:

- `profiles`: phone OTP app users.
- `ingestion_jobs`, `transcripts`, `workouts`: social video import pipeline.
- `saved_workouts`, `completed_workouts`, `body_weight`, `scheduled_workouts`: authenticated user workout persistence.
- `creators`, `content_sources`, `content_chunks`, `content_embeddings`: creator corpus / RAG / library.
- Billing/revenuecat/webhook/admin notification routers already exist.

### 3.2 Coaching table collisions / semantic overlaps

| Coaching object | FitFo object | Collision risk | Recommendation |
| --- | --- | --- | --- |
| `clients` | `profiles` | High semantic overlap, different auth/lifecycle. `clients` are coaching customers with email/password/tier/status; `profiles` are phone OTP FitFo app users. | Keep separate as `coaching_clients` or `coaching.clients`; optionally link `profile_id` later. |
| `coaches` | `creators` | Medium. `creators` is content/library identity; `coaches` owns coaching business state, passcodes, Stripe URLs, scheduling links. | Keep separate initially; add optional `creator_id`/`profile_id` later. |
| `programs` | `workouts` / `saved_workouts` | Medium. Coaching programs are coach-authored multi-week plans; FitFo workouts are imported/logged plans. | Prefix/scope coaching programs to avoid confusing product semantics. |
| `daily_checkins` | `completed_workouts`, `body_weight` | Medium. Coaching check-ins include adherence, mood, sleep, nutrition, photo, notes. | Keep separate; later mirror selected metrics into FitFo history if needed. |
| `credits` | billing/revenuecat/Stripe | High. Coaching credits affect Stripe/free-month economics; FitFo mobile billing is RevenueCat. | Keep coaching billing tables isolated. |
| `rate_limits` | app-level middleware/rate limits | Low/medium. Could share helper but table keys must remain namespaced. | Prefix keys `coaching:*` if moving into shared DB. |
| `notifications`, `messages` | FitFo push/admin notifications | Medium. Coaching uses DM/thread semantics and automation messages; FitFo push is product notifications. | Keep domain-specific tables or prefix. |

### 3.3 Shared integrations both stacks need

| Integration | FitFo currently | Coaching currently | Migration note |
| --- | --- | --- | --- |
| Supabase Postgres | Yes via `supabase_db.py` | Yes via service-role edge functions | Reuse existing client factory. |
| Twilio | Phone OTP | SMS automation | Avoid mixing Verify credentials with messaging/from-number secrets. |
| Stripe | Existing webhooks/billing may exist | Coaching subscription/payment-link webhooks | Keep webhook endpoint separate: `/coaching/webhooks/stripe`. |
| RevenueCat | FitFo mobile paywall | Not core coaching billing | Do not route coaching through RevenueCat unless product decision changes. |
| Resend | Some email/admin uses possible | Automation/email + coach sender | Add coaching-specific sender config. |
| Anthropic/OpenAI | FitFo parsing/RAG | Program automation / AI surfaces likely | Keep prompts/services in `app/services/coaching_*`. |
| Push/Web Push | FitFo push/admin notifications | `automation-runner` push channel/webpush | Do not share push tables until semantics are mapped. |

## 4. SPA coupling

### 4.1 Current repo-state blocker

`apps/coaching/app/index.html` exists on `main` but has no content, so this audit could not grep live `FN_BASE` / `functions/v1` calls. Do not rewrite or patch the SPA in Phase 1. First restore/confirm the actual 27k-line SPA source branch/file, then run:

```bash
grep -n "FN_BASE\|functions/v1\|callFn\|fetch(.*supabase" apps/coaching/app/index.html
```

### 4.2 Endpoint → function → screen matrix, from inspected function headers

| Endpoint/function | Used by screen / surface | Current coupling | Port plan |
| --- | --- | --- | --- |
| `me-coach-public` | Anon landing, pricing, checkout button | Public fetch for brand + Stripe URL | First read-only port. Keep same response shape. |
| `legal-docs` | Legal viewer, signup/intake consent gate | Public list/doc fetch | First read-only port. Keep slug behavior. |
| `me-cohort` | Coach Today/dashboard, Settings client picker, client deep dive | Coach passcode header, broad hydrator response | First coach-auth port; start with read-only overview and deep-dive. |
| `client-login` | Client login | Public POST, email/password, client token storage | Port after token helper tests. |
| `me-client` | Client Today/Workouts/Nutrition/Body/Community/Sessions/Messages/Progress | Client token hydrator, very broad contract | Port after read-only coach slice; high regression risk. |
| `signup` | Landing/signup/lead magnet | Public POST with rate limits | Port after schema decisions. |
| `intake` | Client intake flow | Public POST with validations/consent writes | Port after signup/client-login are stable. |
| `stripe-webhook` | Stripe billing lifecycle | Stripe signature + idempotency | Last. Keep old until cutover day. |
| `automation-runner` | Background drips/nudges/push/SMS/email | Cron secret + queue semantics | Last. Scheduler decision required. |
| `adherence-eval` | Nightly free-month rule | Cron secret + credits | Late. Needs cron replacement decision. |

## 5. Migration strategy recommendation

### 5.1 First endpoints to port: read-only coach dashboard slice

Port these first because they reduce risk and do not mutate billing/client lifecycle:

1. `GET/POST /coaching/me-coach-public`
2. `GET/POST /coaching/legal-docs`
3. `GET/POST /coaching/me-cohort` overview mode
4. `GET/POST /coaching/me-cohort?client_id=...` deep-dive mode
5. `GET /coaching/health` or `/coaching/config` if the SPA adapter needs feature detection
6. Coach settings read-only endpoint if the SPA currently fetches it separately
7. Any small static/bootstrap endpoint required by landing/pricing screens

### 5.2 Endpoints to delay until last

Keep these on the old Supabase functions until the schema, data import, and scheduler/webhook cutover are proven:

- `stripe-webhook`: money movement, idempotency, retries, tier grants.
- `automation-runner`: once-per-minute queue dispatcher; duplicate-send risk.
- `adherence-eval`: free-month credits and billing impact.
- Any function that mutates `clients.tier`, `stripe_*`, `automation_runs`, `credits`, or sends external email/SMS/push.
- Program generation or AI automation jobs if they depend on exact queued timing.

### 5.3 Schema approach

Recommended: **same FitFo Supabase database, separate coaching namespace**.

Best options:

| Option | Pros | Cons | Recommendation |
| --- | --- | --- | --- |
| `coaching_` table prefix in `public` | Simple Supabase/PostgREST compatibility; easy SQL migrations; no schema search_path surprises. | More verbose names. | Best for fastest safe migration. |
| Separate Postgres schema `coaching.*` | Clean domain separation; avoids public namespace clutter. | Supabase client/RLS/search_path/config can be trickier; existing SQL may need more edits. | Good if you want stronger boundary and have time. |
| Merge into existing FitFo tables | Fewer tables long-term. | Highest regression risk; auth and billing semantics conflict. | Do not do in Phase 2. |

Initial table strategy:

- `coaching_coaches`
- `coaching_clients`
- `coaching_client_cycles`
- `coaching_daily_checkins`
- `coaching_programs`
- `coaching_reviews`
- `coaching_testimonials`
- `coaching_client_consents`
- `coaching_legal_documents`
- `coaching_rate_limits`
- `coaching_stripe_events`
- `coaching_automations`
- `coaching_automation_runs`

Add later:

- `coaching_clients.profile_id uuid null references profiles(id)`
- `coaching_coaches.profile_id uuid null references profiles(id)`
- `coaching_coaches.creator_id uuid null references creators(id)` if creator content identity should connect to coaching business identity.

## 6. Risk register

| Risk | Severity | Why it matters | Mitigation |
| --- | --- | --- | --- |
| App behavior regression | High | SPA likely depends on exact JSON shapes from Edge Functions. | Mirror response contracts first; add FastAPI tests using captured fixtures; use adapter base URL only after parity. |
| Missing SPA source in current branch | High | Cannot build endpoint matrix from blank `index.html`. | Restore/confirm actual SPA source before Phase 2; do not rewrite it. |
| Missing `SECURITY.md` at requested path | Medium | Auth/rate-limit model must be inferred from code. | Recreate/commit security notes or point audit to correct path. |
| Auth bridge: FitFo phone users vs coaching clients | High | Phone OTP JWT identity is not the same as email/password coaching identity. | Keep `coaching_clients` separate; add nullable `profile_id` link only after login/linking UX is designed. |
| Coach auth | High | Passcodes are currently product-critical and support Jacob/Nuno/demo routing. | Preserve passcodes short-term; add DB-backed passcode hash dependency; later migrate coaches to Supabase/FitFo JWT. |
| Client tokens are permanent HMACs | High | Token revocation depends on `clients.status`; secret rotation invalidates everyone. | Preserve current checks; add tests for inactive clients; design refreshable sessions later. |
| Cron replacement | High | Duplicate or missed cron runs can double-send messages or miss credits. | Keep pg_cron/old functions initially; later use APScheduler/Celery beat/external scheduler with DB idempotency. |
| Stripe webhook cutover | Critical | Duplicate or lost Stripe events affect paid access and revenue. | Last-port only; dual-read logs; exact signature verification; reuse `stripe_events` dedupe semantics. |
| Data migration from `bafzuretzbspcxcbkobt` | Critical | Prod data lives in old project. | Export/import with row counts/checksums; freeze writes or run backfill delta; never point SPA to new API until verified. |
| PARKED migrations | Medium/high | Multi-tier/deferred experiments may be in migrations but not live product. | Mark parked migrations; do not blindly squash into live schema unless referenced by active endpoints. |
| Table naming collisions | Medium | `clients`, `coaches`, `programs`, `credits`, `notifications` can confuse FitFo domain. | Prefix/scope coaching tables. |
| External sender secrets | Medium | Resend/Twilio/Stripe keys may differ by coach/product. | Use `COACHING_*` env names; do not reuse FitFo OTP secrets for coaching SMS. |

## 7. Proposed `apps/api` file layout

```text
apps/api/
  app/
    routers/
      coaching_public.py          # me-coach-public, legal-docs, public bootstrap
      coaching_coach.py           # coach-passcode endpoints: me-cohort, settings reads/writes later
      coaching_client.py          # client-token endpoints: me-client, check-ins, client mutations later
      coaching_auth.py            # client-login, token/password flows
      coaching_webhooks.py        # stripe webhook, last slice only
      coaching_crons.py           # cron-secret endpoints, late slice only
    services/
      coaching_auth.py            # passcode, HMAC client token, PBKDF2 verify/mint helpers
      coaching_db.py              # Supabase table wrappers and query helpers
      coaching_rate_limit.py      # check_rate_limit wrapper, namespaced keys
      coaching_public.py          # legal docs + public coach metadata
      coaching_cohort.py          # me-cohort query/service assembly
      coaching_client.py          # me-client query/service assembly
      coaching_billing.py         # Stripe tier/webhook logic, late
      coaching_automation.py      # automation runner, late
    schemas/
      coaching.py                 # Pydantic request/response contracts
    tests/
      test_coaching_auth.py
      test_coaching_public.py
      test_coaching_me_cohort.py
      fixtures/
        coaching/
          me_cohort_response.json
          me_coach_public_response.json
          legal_docs_response.json
  sql/
    036_coaching_schema_core.sql       # after audit approval; do not create yet
    037_coaching_security_rate_limit.sql
    038_coaching_seed_or_views.sql
```

Router registration in `app/main.py` should follow the existing include pattern:

```python
from app.routers import coaching_public, coaching_coach, coaching_client, coaching_auth

app.include_router(coaching_public.router)
app.include_router(coaching_auth.router)
app.include_router(coaching_coach.router)
app.include_router(coaching_client.router)
```

## 8. Phase 2 approval questions

Ask before writing any non-doc code:

1. Same Supabase project as FitFo prod, or new project with data import?
2. Coaching clients = FitFo `profiles`, or separate `coaching_clients` linked by `profile_id`?
3. Keep coach passcode auth short-term, or wire Supabase Auth / FitFo JWT for coaches?
4. Cron jobs: keep pg_cron on Supabase, or move to FastAPI scheduler / external worker?

## 9. Phase 2 guardrails

- No big-bang migration.
- No `index.html` rewrite.
- No forced `clients`/`profiles` merge.
- No Stripe webhook cutover until read-only endpoints and data import are verified.
- Start with a small vertical slice: schema subset + public/legal + coach read-only dashboard.
- Keep old Supabase functions running in parallel until a specific endpoint is proven and switched via adapter.

## 10. Immediate next steps before Phase 2

1. Restore or identify the actual 27k-line `apps/coaching/app/index.html` source so SPA coupling can be grepped.
2. Locate or recreate `apps/coaching/app/SECURITY.md`.
3. Run the local migration/function inventory commands above and paste the output into this audit.
4. Decide the four Phase 2 questions.
5. Only then start `036_` SQL and first FastAPI routers.
