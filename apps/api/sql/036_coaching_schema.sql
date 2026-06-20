-- Coaching schema (flattened) — Phase 0.
-- GENERATED from apps/coaching/app/supabase {schema.sql + 96 migrations}
-- by scripts gen_coaching_schema.py: DDL only (no seed/data), pg_cron
-- stripped, every coaching relation prefixed `coaching_`, run in the
-- FitFo Supabase DB alongside FitFo's own public tables.
-- Identity stays separate from FitFo; nullable link columns appended.

create extension if not exists pgcrypto;
-- ===== source: schema.sql =====
-- Fitness Coaching App, Supabase schema
-- Safe to re-run: every statement is idempotent.

create extension if not exists "pgcrypto";
-- ---------------------------------------------------------------------------
-- Coaches (one per influencer-coach using the app)
-- ---------------------------------------------------------------------------
create table if not exists coaching_coaches (
  id            uuid primary key default gen_random_uuid(),
  email         text unique not null,
  name          text not null,
  handle        text unique,                     -- e.g. @jamie-coach
  timezone      text not null default 'America/Los_Angeles',
  founder_price_cents int default 6700,          -- locked-in price for founders
  steady_price_cents  int default 9700,          -- public price
  cohort_cap    int default 30,
  active        boolean not null default true,
  created_at    timestamptz not null default now()
);
-- ---------------------------------------------------------------------------
-- Clients (one per program participant)
-- ---------------------------------------------------------------------------
create table if not exists coaching_clients (
  id                       uuid primary key default gen_random_uuid(),
  coach_id                 uuid references coaching_coaches(id) on delete cascade,
  email                    text not null,
  name                     text,
  preferred_name           text,
  phone                    text,
  timezone                 text not null default 'America/Los_Angeles',
  goal_statement           text,
  goal_trigger             text,
  baseline                 jsonb default '{}'::jsonb,    -- {history, equipment, time_per_session, sessions_per_week, ...}
  schedule                 jsonb default '{}'::jsonb,    -- {workout_days, preferred_time, travel_notes}
  status                   text not null default 'waitlist'
                             check (status in ('waitlist','active','paused','cancelled')),
  is_founder               boolean not null default false,
  source                   text,                         -- waitlist_launch_hot / lead_magnet_quiz / landing_page / intake
  stripe_customer_id       text,                         -- populated when client first checks out
  stripe_subscription_id   text,                         -- populated when subscription starts
  created_at               timestamptz not null default now(),
  unique (coach_id, email)
);
create index if not exists idx_clients_coach_status on coaching_clients(coach_id, status);
-- ---------------------------------------------------------------------------
-- Client cycles (one per 30-day cycle per client)
-- ---------------------------------------------------------------------------
create table if not exists coaching_client_cycles (
  id                       uuid primary key default gen_random_uuid(),
  client_id                uuid references coaching_clients(id) on delete cascade,
  cycle_number             int not null,
  start_date               date not null,
  end_date                 date not null,
  programmed_workouts      int not null,        -- e.g. 20 (5 sessions × 4 weeks)
  program_brief_version    text,                -- hash of program-brief.md at cycle start
  earned_free_month        boolean,             -- null until day-31 evaluation
  earned_free_month_reason text,
  evaluated_at             timestamptz,
  created_at               timestamptz not null default now(),
  unique (client_id, cycle_number)
);
create index if not exists idx_client_cycles_dates on coaching_client_cycles(start_date, end_date);
create index if not exists idx_client_cycles_unevaluated
  on coaching_client_cycles(end_date)
  where evaluated_at is null;
-- ---------------------------------------------------------------------------
-- Programs (one row per coach's program; can have multiple versions)
-- ---------------------------------------------------------------------------
create table if not exists coaching_programs (
  id                  uuid primary key default gen_random_uuid(),
  coach_id            uuid references coaching_coaches(id) on delete cascade,
  name                text not null,
  program_type        text,                          -- 'strength_recomp', 'fat_loss', etc.
  sessions_per_week   int not null default 5,
  time_per_session    int not null default 45,        -- minutes
  equipment           text,                           -- 'home_db', 'commercial_gym', etc.
  nutrition_approach  text,
  non_negotiables     text[],
  version             text not null default 'v1',
  weeks               jsonb not null default '[]'::jsonb,
  -- Shape: [{week:1, theme:"Foundation", milestone:"...",
  --   workouts:[{day:1, name:"Lower body, squat focus", duration:45,
  --     exercises:[{name:"DB Squat", sets:4, reps:"8-10", notes:"RPE 7"}]}]}, ...]
  created_at          timestamptz not null default now()
);
-- Each client cycle references the program that was active at cycle start.
alter table coaching_client_cycles
  add column if not exists program_id uuid references coaching_programs(id);
-- ---------------------------------------------------------------------------
-- Daily check-ins (one per (client, date))
-- ---------------------------------------------------------------------------
create table if not exists coaching_daily_checkins (
  id                  uuid primary key default gen_random_uuid(),
  client_id           uuid references coaching_clients(id) on delete cascade,
  cycle_id            uuid references coaching_client_cycles(id) on delete cascade,
  date                date not null,
  workout_completed   text check (workout_completed in ('yes','modified','skipped','rest_day')),
  workout_notes       text,
  nutrition_on_plan   text check (nutrition_on_plan in ('yes','mostly','no')),
  weight              numeric,
  mood                int check (mood between 1 and 5),
  sleep_hours         numeric,
  photo_url           text,
  submitted_at        timestamptz not null default now(),
  unique (client_id, date)
);
create index if not exists idx_daily_checkins_cycle on coaching_daily_checkins(cycle_id);
-- ---------------------------------------------------------------------------
-- Reviews (one per (client, cycle))
-- ---------------------------------------------------------------------------
create table if not exists coaching_reviews (
  id                   uuid primary key default gen_random_uuid(),
  client_id            uuid references coaching_clients(id) on delete cascade,
  cycle_id             uuid references coaching_client_cycles(id) on delete cascade,
  q1_what_changed      text,
  q2_hardest_part      text,
  q3_adherence_story   text,
  q4_right_wrong_fit   text,
  q5_recommend         text,
  video_url            text,
  consent_to_publish   boolean not null default false,
  status               text not null default 'submitted'
                         check (status in ('submitted','approved','flagged','published')),
  submitted_at         timestamptz not null default now(),
  approved_at          timestamptz,
  published_at         timestamptz,
  unique (client_id, cycle_id)
);
create index if not exists idx_reviews_status on coaching_reviews(status);
-- ---------------------------------------------------------------------------
-- Testimonials (output of testimonial-cut, one per published review)
-- ---------------------------------------------------------------------------
create table if not exists coaching_testimonials (
  id              uuid primary key default gen_random_uuid(),
  review_id       uuid references coaching_reviews(id) on delete cascade unique,
  client_id       uuid references coaching_clients(id) on delete cascade,
  caption_ig      text,
  caption_tt      text,
  caption_li      text,
  hooks           text[],                       -- array of hook variants
  edit_notes      text,
  b_roll_spec     text,
  compliance_line text,
  published_at    timestamptz,
  channel         text                          -- where it was published: instagram / tiktok / linkedin
);
-- (published_testimonials view defined after client_adherence below)

-- ---------------------------------------------------------------------------
-- Credits (one row per granted credit, billing layer subscribes)
-- ---------------------------------------------------------------------------
create table if not exists coaching_credits (
  id                       uuid primary key default gen_random_uuid(),
  client_id                uuid references coaching_clients(id) on delete cascade,
  cycle_id                 uuid references coaching_client_cycles(id) on delete cascade,
  credit_type              text not null
                             check (credit_type in ('free_month','founder_discount','manual_refund')),
  amount_cents             int not null,
  currency                 text not null default 'USD',
  valid_for_cycle_starting date,
  issued_at                timestamptz not null default now(),
  issued_reason            text,
  applied_at               timestamptz,
  unique (cycle_id, credit_type)
);
create index if not exists idx_credits_unapplied on coaching_credits(applied_at) where applied_at is null;
-- ---------------------------------------------------------------------------
-- Client consents (acknowledgment records from intake)
-- ---------------------------------------------------------------------------
create table if not exists coaching_client_consents (
  id            uuid primary key default gen_random_uuid(),
  client_id     uuid references coaching_clients(id) on delete cascade,
  consent_type  text not null
                  check (consent_type in
                    ('adherence_rule','free_month_rule','data_use','check_in_channel','testimonial_publish')),
  rule_version  text,
  value         text,                           -- the exact text shown to the client
  consented_at  timestamptz not null default now()
);
create index if not exists idx_consents_client on coaching_client_consents(client_id, consent_type);
-- ---------------------------------------------------------------------------
-- Adherence evaluations (audit log, every nightly run)
-- ---------------------------------------------------------------------------
create table if not exists coaching_adherence_evaluations (
  id                     uuid primary key default gen_random_uuid(),
  cycle_id               uuid references coaching_client_cycles(id) on delete cascade,
  days_checked_in        int,
  workout_adherence_pct  numeric,
  review_submitted       boolean,
  earned_free_month      boolean,
  reason                 text,
  rule_version           text,
  evaluated_at           timestamptz not null default now()
);
create index if not exists idx_eval_cycle on coaching_adherence_evaluations(cycle_id, evaluated_at);
-- ---------------------------------------------------------------------------
-- Rolling adherence view
-- ---------------------------------------------------------------------------
create or replace view coaching_client_adherence as
select
  c.id                        as client_id,
  cc.id                       as cycle_id,
  cc.cycle_number,
  cc.start_date,
  cc.end_date,
  count(d.id)                 as days_checked_in,
  count(d.id) filter (where d.workout_completed in ('yes','modified'))
                              as workouts_completed,
  cc.programmed_workouts,
  round(
    100.0 * count(d.id) filter (where d.workout_completed in ('yes','modified'))
    / nullif(cc.programmed_workouts, 0),
    1
  )                           as workout_adherence_pct,
  round(
    100.0 * count(d.id)
    / nullif(cc.end_date - cc.start_date + 1, 0),
    1
  )                           as checkin_adherence_pct,
  exists (
    select 1 from coaching_reviews r
    where r.cycle_id = cc.id
      and r.submitted_at <= (cc.end_date + interval '1 day' - interval '1 second')
  )                           as review_submitted,
  cc.earned_free_month
from coaching_clients c
join coaching_client_cycles cc on cc.client_id = c.id
left join coaching_daily_checkins d
  on d.client_id = c.id and d.date between cc.start_date and cc.end_date
group by c.id, cc.id;
-- Public-safe view: only published, with consented coaching_testimonials.
-- Depends on coaching_client_adherence above.
create or replace view coaching_published_testimonials as
select
  t.id,
  t.caption_ig,
  c.preferred_name as client_first_name,
  ca.workout_adherence_pct,
  ca.days_checked_in,
  t.published_at
from coaching_testimonials t
join coaching_reviews r       on r.id = t.review_id
join coaching_clients c       on c.id = t.client_id
join coaching_client_adherence ca on ca.cycle_id = r.cycle_id
where r.consent_to_publish = true
  and r.status = 'published'
order by t.published_at desc;
-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------
-- Threat model:
--   * Edge functions use the SERVICE_ROLE_KEY, which bypasses RLS entirely.
--   * The SPA uses the ANON_KEY, which is exposed in the bundle. Any policy
--     using `auth.uid()` is moot for now (no Supabase Auth wired). Therefore:
--   * Anon role gets NOTHING readable except the published_testimonials view.
--   * All client/coach reads go through the SPA → edge function → service
--     role, never anon → PostgREST → tables directly.

alter table coaching_coaches              enable row level security;
alter table coaching_clients              enable row level security;
alter table coaching_client_cycles        enable row level security;
alter table coaching_daily_checkins       enable row level security;
alter table coaching_reviews              enable row level security;
alter table coaching_testimonials         enable row level security;
alter table coaching_credits              enable row level security;
alter table coaching_client_consents      enable row level security;
alter table coaching_adherence_evaluations enable row level security;
alter table coaching_programs             enable row level security;
-- Drop any prior loose policy (idempotent re-runs).
drop policy if exists anon_read_published on coaching_testimonials;
-- Anon role: ONLY published testimonials, and only the public-safe columns.
-- Sensitive columns (private_notes, client_id) stay hidden via the view.
create policy anon_read_published on coaching_testimonials
  for select
  to anon
  using (published_at is not null);
-- Force the published_testimonials view to enforce row-level checks too.
alter view coaching_published_testimonials set (security_invoker = on);
-- Everything else is closed to anon by default (no policy = no access under RLS).

-- ---------------------------------------------------------------------------
-- Rate limiting
-- ---------------------------------------------------------------------------
-- Token-bucket-ish: track (key, window_start, count) and reject if count
-- exceeds the limit for the window. Edge functions call check_rate_limit().
--
-- Keys we use (each function picks its own):
--   signup:ip:<ip>           5/hour
--   signup:email:<email>     1/day
--   intake:ip:<ip>           3/hour
--   intake:email:<email>     1/day
--
-- Windows are rolling, older buckets stay around as audit log. A nightly
-- cleanup keeps the table small.

create table if not exists coaching_rate_limits (
  id           bigserial primary key,
  key          text not null,
  window_start timestamptz not null default now(),
  count        int not null default 1,
  last_seen    timestamptz not null default now(),
  unique (key, window_start)
);
create index if not exists idx_rate_limits_key_window on coaching_rate_limits(key, window_start desc);
create index if not exists idx_rate_limits_cleanup on coaching_rate_limits(last_seen);
alter table coaching_rate_limits enable row level security;
-- No policies = service role only.

-- Returns true if the request is ALLOWED, false if it should be rejected (429).
-- Uses a single upsert: increments count if a bucket exists for this window,
-- creates a new bucket otherwise.
create or replace function check_rate_limit(
  p_key text,
  p_max_count int,
  p_window_seconds int
) returns boolean
language plpgsql
security definer
as $$
declare
  v_bucket_start timestamptz;
  v_count int;
begin
  -- Truncate now() to the start of the current window.
  v_bucket_start := to_timestamp(
    floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds
  );

  insert into coaching_rate_limits (key, window_start, count, last_seen)
  values (p_key, v_bucket_start, 1, now())
  on conflict (key, window_start)
  do update set count = coaching_rate_limits.count + 1, last_seen = now()
  returning count into v_count;

  return v_count <= p_max_count;
end;
$$;
-- Cleanup function, call nightly via cron to keep the table small.
create or replace function cleanup_rate_limits(p_retain_days int default 7)
returns int
language plpgsql
security definer
as $$
declare v_deleted int;
begin
  delete from coaching_rate_limits
    where last_seen < now() - (p_retain_days || ' days')::interval;
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;
-- ===== source: 20260527000000_initial_schema.sql =====
-- Fitness Coaching App, Supabase schema
-- Safe to re-run: every statement is idempotent.

create extension if not exists "pgcrypto";
-- ---------------------------------------------------------------------------
-- Coaches (one per influencer-coach using the app)
-- ---------------------------------------------------------------------------
create table if not exists coaching_coaches (
  id            uuid primary key default gen_random_uuid(),
  email         text unique not null,
  name          text not null,
  handle        text unique,                     -- e.g. @jamie-coach
  timezone      text not null default 'America/Los_Angeles',
  founder_price_cents int default 6700,          -- locked-in price for founders
  steady_price_cents  int default 9700,          -- public price
  cohort_cap    int default 30,
  active        boolean not null default true,
  created_at    timestamptz not null default now()
);
-- ---------------------------------------------------------------------------
-- Clients (one per program participant)
-- ---------------------------------------------------------------------------
create table if not exists coaching_clients (
  id                       uuid primary key default gen_random_uuid(),
  coach_id                 uuid references coaching_coaches(id) on delete cascade,
  email                    text not null,
  name                     text,
  preferred_name           text,
  phone                    text,
  timezone                 text not null default 'America/Los_Angeles',
  goal_statement           text,
  goal_trigger             text,
  baseline                 jsonb default '{}'::jsonb,    -- {history, equipment, time_per_session, sessions_per_week, ...}
  schedule                 jsonb default '{}'::jsonb,    -- {workout_days, preferred_time, travel_notes}
  status                   text not null default 'waitlist'
                             check (status in ('waitlist','active','paused','cancelled')),
  is_founder               boolean not null default false,
  source                   text,                         -- waitlist_launch_hot / lead_magnet_quiz / landing_page / intake
  stripe_customer_id       text,                         -- populated when client first checks out
  stripe_subscription_id   text,                         -- populated when subscription starts
  created_at               timestamptz not null default now(),
  unique (coach_id, email)
);
create index if not exists idx_clients_coach_status on coaching_clients(coach_id, status);
-- ---------------------------------------------------------------------------
-- Client cycles (one per 30-day cycle per client)
-- ---------------------------------------------------------------------------
create table if not exists coaching_client_cycles (
  id                       uuid primary key default gen_random_uuid(),
  client_id                uuid references coaching_clients(id) on delete cascade,
  cycle_number             int not null,
  start_date               date not null,
  end_date                 date not null,
  programmed_workouts      int not null,        -- e.g. 20 (5 sessions × 4 weeks)
  program_brief_version    text,                -- hash of program-brief.md at cycle start
  earned_free_month        boolean,             -- null until day-31 evaluation
  earned_free_month_reason text,
  evaluated_at             timestamptz,
  created_at               timestamptz not null default now(),
  unique (client_id, cycle_number)
);
create index if not exists idx_client_cycles_dates on coaching_client_cycles(start_date, end_date);
create index if not exists idx_client_cycles_unevaluated
  on coaching_client_cycles(end_date)
  where evaluated_at is null;
-- ---------------------------------------------------------------------------
-- Programs (one row per coach's program; can have multiple versions)
-- ---------------------------------------------------------------------------
create table if not exists coaching_programs (
  id                  uuid primary key default gen_random_uuid(),
  coach_id            uuid references coaching_coaches(id) on delete cascade,
  name                text not null,
  program_type        text,                          -- 'strength_recomp', 'fat_loss', etc.
  sessions_per_week   int not null default 5,
  time_per_session    int not null default 45,        -- minutes
  equipment           text,                           -- 'home_db', 'commercial_gym', etc.
  nutrition_approach  text,
  non_negotiables     text[],
  version             text not null default 'v1',
  weeks               jsonb not null default '[]'::jsonb,
  -- Shape: [{week:1, theme:"Foundation", milestone:"...",
  --   workouts:[{day:1, name:"Lower body, squat focus", duration:45,
  --     exercises:[{name:"DB Squat", sets:4, reps:"8-10", notes:"RPE 7"}]}]}, ...]
  created_at          timestamptz not null default now()
);
-- Each client cycle references the program that was active at cycle start.
alter table coaching_client_cycles
  add column if not exists program_id uuid references coaching_programs(id);
-- ---------------------------------------------------------------------------
-- Daily check-ins (one per (client, date))
-- ---------------------------------------------------------------------------
create table if not exists coaching_daily_checkins (
  id                  uuid primary key default gen_random_uuid(),
  client_id           uuid references coaching_clients(id) on delete cascade,
  cycle_id            uuid references coaching_client_cycles(id) on delete cascade,
  date                date not null,
  workout_completed   text check (workout_completed in ('yes','modified','skipped','rest_day')),
  workout_notes       text,
  nutrition_on_plan   text check (nutrition_on_plan in ('yes','mostly','no')),
  weight              numeric,
  mood                int check (mood between 1 and 5),
  sleep_hours         numeric,
  photo_url           text,
  submitted_at        timestamptz not null default now(),
  unique (client_id, date)
);
create index if not exists idx_daily_checkins_cycle on coaching_daily_checkins(cycle_id);
-- ---------------------------------------------------------------------------
-- Reviews (one per (client, cycle))
-- ---------------------------------------------------------------------------
create table if not exists coaching_reviews (
  id                   uuid primary key default gen_random_uuid(),
  client_id            uuid references coaching_clients(id) on delete cascade,
  cycle_id             uuid references coaching_client_cycles(id) on delete cascade,
  q1_what_changed      text,
  q2_hardest_part      text,
  q3_adherence_story   text,
  q4_right_wrong_fit   text,
  q5_recommend         text,
  video_url            text,
  consent_to_publish   boolean not null default false,
  status               text not null default 'submitted'
                         check (status in ('submitted','approved','flagged','published')),
  submitted_at         timestamptz not null default now(),
  approved_at          timestamptz,
  published_at         timestamptz,
  unique (client_id, cycle_id)
);
create index if not exists idx_reviews_status on coaching_reviews(status);
-- ---------------------------------------------------------------------------
-- Testimonials (output of testimonial-cut, one per published review)
-- ---------------------------------------------------------------------------
create table if not exists coaching_testimonials (
  id              uuid primary key default gen_random_uuid(),
  review_id       uuid references coaching_reviews(id) on delete cascade unique,
  client_id       uuid references coaching_clients(id) on delete cascade,
  caption_ig      text,
  caption_tt      text,
  caption_li      text,
  hooks           text[],                       -- array of hook variants
  edit_notes      text,
  b_roll_spec     text,
  compliance_line text,
  published_at    timestamptz,
  channel         text                          -- where it was published: instagram / tiktok / linkedin
);
-- (published_testimonials view defined after client_adherence below)

-- ---------------------------------------------------------------------------
-- Credits (one row per granted credit, billing layer subscribes)
-- ---------------------------------------------------------------------------
create table if not exists coaching_credits (
  id                       uuid primary key default gen_random_uuid(),
  client_id                uuid references coaching_clients(id) on delete cascade,
  cycle_id                 uuid references coaching_client_cycles(id) on delete cascade,
  credit_type              text not null
                             check (credit_type in ('free_month','founder_discount','manual_refund')),
  amount_cents             int not null,
  currency                 text not null default 'USD',
  valid_for_cycle_starting date,
  issued_at                timestamptz not null default now(),
  issued_reason            text,
  applied_at               timestamptz,
  unique (cycle_id, credit_type)
);
create index if not exists idx_credits_unapplied on coaching_credits(applied_at) where applied_at is null;
-- ---------------------------------------------------------------------------
-- Client consents (acknowledgment records from intake)
-- ---------------------------------------------------------------------------
create table if not exists coaching_client_consents (
  id            uuid primary key default gen_random_uuid(),
  client_id     uuid references coaching_clients(id) on delete cascade,
  consent_type  text not null
                  check (consent_type in
                    ('adherence_rule','free_month_rule','data_use','check_in_channel','testimonial_publish')),
  rule_version  text,
  value         text,                           -- the exact text shown to the client
  consented_at  timestamptz not null default now()
);
create index if not exists idx_consents_client on coaching_client_consents(client_id, consent_type);
-- ---------------------------------------------------------------------------
-- Adherence evaluations (audit log, every nightly run)
-- ---------------------------------------------------------------------------
create table if not exists coaching_adherence_evaluations (
  id                     uuid primary key default gen_random_uuid(),
  cycle_id               uuid references coaching_client_cycles(id) on delete cascade,
  days_checked_in        int,
  workout_adherence_pct  numeric,
  review_submitted       boolean,
  earned_free_month      boolean,
  reason                 text,
  rule_version           text,
  evaluated_at           timestamptz not null default now()
);
create index if not exists idx_eval_cycle on coaching_adherence_evaluations(cycle_id, evaluated_at);
-- ---------------------------------------------------------------------------
-- Rolling adherence view
-- ---------------------------------------------------------------------------
create or replace view coaching_client_adherence as
select
  c.id                        as client_id,
  cc.id                       as cycle_id,
  cc.cycle_number,
  cc.start_date,
  cc.end_date,
  count(d.id)                 as days_checked_in,
  count(d.id) filter (where d.workout_completed in ('yes','modified'))
                              as workouts_completed,
  cc.programmed_workouts,
  round(
    100.0 * count(d.id) filter (where d.workout_completed in ('yes','modified'))
    / nullif(cc.programmed_workouts, 0),
    1
  )                           as workout_adherence_pct,
  round(
    100.0 * count(d.id)
    / nullif(cc.end_date - cc.start_date + 1, 0),
    1
  )                           as checkin_adherence_pct,
  exists (
    select 1 from coaching_reviews r
    where r.cycle_id = cc.id
      and r.submitted_at <= (cc.end_date + interval '1 day' - interval '1 second')
  )                           as review_submitted,
  cc.earned_free_month
from coaching_clients c
join coaching_client_cycles cc on cc.client_id = c.id
left join coaching_daily_checkins d
  on d.client_id = c.id and d.date between cc.start_date and cc.end_date
group by c.id, cc.id;
-- Public-safe view: only published, with consented coaching_testimonials.
-- Depends on coaching_client_adherence above.
create or replace view coaching_published_testimonials as
select
  t.id,
  t.caption_ig,
  c.preferred_name as client_first_name,
  ca.workout_adherence_pct,
  ca.days_checked_in,
  t.published_at
from coaching_testimonials t
join coaching_reviews r       on r.id = t.review_id
join coaching_clients c       on c.id = t.client_id
join coaching_client_adherence ca on ca.cycle_id = r.cycle_id
where r.consent_to_publish = true
  and r.status = 'published'
order by t.published_at desc;
-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------
-- Threat model:
--   * Edge functions use the SERVICE_ROLE_KEY, which bypasses RLS entirely.
--   * The SPA uses the ANON_KEY, which is exposed in the bundle. Any policy
--     using `auth.uid()` is moot for now (no Supabase Auth wired). Therefore:
--   * Anon role gets NOTHING readable except the published_testimonials view.
--   * All client/coach reads go through the SPA → edge function → service
--     role, never anon → PostgREST → tables directly.

alter table coaching_coaches              enable row level security;
alter table coaching_clients              enable row level security;
alter table coaching_client_cycles        enable row level security;
alter table coaching_daily_checkins       enable row level security;
alter table coaching_reviews              enable row level security;
alter table coaching_testimonials         enable row level security;
alter table coaching_credits              enable row level security;
alter table coaching_client_consents      enable row level security;
alter table coaching_adherence_evaluations enable row level security;
alter table coaching_programs             enable row level security;
-- Drop any prior loose policy (idempotent re-runs).
drop policy if exists anon_read_published on coaching_testimonials;
-- Anon role: ONLY published testimonials, and only the public-safe columns.
-- Sensitive columns (private_notes, client_id) stay hidden via the view.
create policy anon_read_published on coaching_testimonials
  for select
  to anon
  using (published_at is not null);
-- Force the published_testimonials view to enforce row-level checks too.
alter view coaching_published_testimonials set (security_invoker = on);
-- Everything else is closed to anon by default (no policy = no access under RLS).

-- ---------------------------------------------------------------------------
-- Rate limiting
-- ---------------------------------------------------------------------------
-- Token-bucket-ish: track (key, window_start, count) and reject if count
-- exceeds the limit for the window. Edge functions call check_rate_limit().
--
-- Keys we use (each function picks its own):
--   signup:ip:<ip>           5/hour
--   signup:email:<email>     1/day
--   intake:ip:<ip>           3/hour
--   intake:email:<email>     1/day
--
-- Windows are rolling, older buckets stay around as audit log. A nightly
-- cleanup keeps the table small.

create table if not exists coaching_rate_limits (
  id           bigserial primary key,
  key          text not null,
  window_start timestamptz not null default now(),
  count        int not null default 1,
  last_seen    timestamptz not null default now(),
  unique (key, window_start)
);
create index if not exists idx_rate_limits_key_window on coaching_rate_limits(key, window_start desc);
create index if not exists idx_rate_limits_cleanup on coaching_rate_limits(last_seen);
alter table coaching_rate_limits enable row level security;
-- No policies = service role only.

-- Returns true if the request is ALLOWED, false if it should be rejected (429).
-- Uses a single upsert: increments count if a bucket exists for this window,
-- creates a new bucket otherwise.
create or replace function check_rate_limit(
  p_key text,
  p_max_count int,
  p_window_seconds int
) returns boolean
language plpgsql
security definer
as $$
declare
  v_bucket_start timestamptz;
  v_count int;
begin
  -- Truncate now() to the start of the current window.
  v_bucket_start := to_timestamp(
    floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds
  );

  insert into coaching_rate_limits (key, window_start, count, last_seen)
  values (p_key, v_bucket_start, 1, now())
  on conflict (key, window_start)
  do update set count = coaching_rate_limits.count + 1, last_seen = now()
  returning count into v_count;

  return v_count <= p_max_count;
end;
$$;
-- Cleanup function, call nightly via cron to keep the table small.
create or replace function cleanup_rate_limits(p_retain_days int default 7)
returns int
language plpgsql
security definer
as $$
declare v_deleted int;
begin
  delete from coaching_rate_limits
    where last_seen < now() - (p_retain_days || ' days')::interval;
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;
-- ===== source: 20260527120000_features.sql =====
-- ============================================================================
-- fitness-coaching-app, feature expansion migration
-- Adds: workouts (logging), nutrition, water/steps, weight, measurements,
--       progress photos, community, sessions/calls, coaching_messages.
-- Generated: 2026-05-27.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Coach passcode (interim auth)
-- ---------------------------------------------------------------------------
alter table coaching_coaches
  add column if not exists passcode_hash text,
  add column if not exists timezone      text not null default 'America/Los_Angeles';
-- ============================================================================
-- WORKOUTS, granular session + per-set logging
-- ============================================================================

create table if not exists coaching_workout_sessions (
  id              uuid primary key default gen_random_uuid(),
  client_id       uuid not null references coaching_clients(id) on delete cascade,
  cycle_id        uuid references coaching_client_cycles(id) on delete cascade,
  day             int  not null,                          -- cycle day (1-30)
  scheduled_for   date,
  started_at      timestamptz,
  completed_at    timestamptz,
  duration_min    int,
  rating          int check (rating is null or rating between 1 and 5),
  notes           text,
  created_at      timestamptz not null default now()
);
create index if not exists idx_workout_sessions_client_day on coaching_workout_sessions(client_id, day);
create index if not exists idx_workout_sessions_completed on coaching_workout_sessions(client_id, completed_at desc);
create table if not exists coaching_workout_logs (
  id              uuid primary key default gen_random_uuid(),
  session_id      uuid not null references coaching_workout_sessions(id) on delete cascade,
  client_id       uuid not null references coaching_clients(id) on delete cascade, -- denormalized for fast cohort views
  exercise_name   text not null,
  set_number      int  not null,
  reps            int,
  weight_lbs      numeric(6,2),
  rpe             numeric(3,1) check (rpe is null or (rpe between 1 and 10)),
  completed       boolean not null default true,
  notes           text,
  created_at      timestamptz not null default now(),
  unique (session_id, exercise_name, set_number)
);
create index if not exists idx_workout_logs_session  on coaching_workout_logs(session_id, set_number);
create index if not exists idx_workout_logs_pr_lookup on coaching_workout_logs(client_id, exercise_name, weight_lbs desc);
create table if not exists coaching_exercise_library (
  id              uuid primary key default gen_random_uuid(),
  coach_id        uuid references coaching_coaches(id) on delete cascade,
  name            text not null,
  muscle_groups   text[] default '{}',
  instructions    text,
  cues            text[],
  video_url       text,
  alternatives    text[] default '{}',
  is_global       boolean not null default false,
  created_at      timestamptz not null default now(),
  unique (coach_id, name)
);
create index if not exists idx_exercise_library_coach on coaching_exercise_library(coach_id);
create index if not exists idx_exercise_library_global on coaching_exercise_library(is_global) where is_global = true;
-- View: each client's all-time PR per exercise
create or replace view coaching_client_prs as
select
  client_id,
  exercise_name,
  max(weight_lbs)                              as top_weight_lbs,
  max(reps) filter (where weight_lbs is null) as top_bodyweight_reps,
  max(created_at)                              as last_lifted_at
from coaching_workout_logs
where completed = true and (weight_lbs > 0 or reps > 0)
group by client_id, exercise_name;
-- ============================================================================
-- NUTRITION, targets, daily logs, water
-- ============================================================================

create table if not exists coaching_nutrition_targets (
  client_id     uuid primary key references coaching_clients(id) on delete cascade,
  protein_g     int not null default 150,
  carbs_g       int,
  fat_g         int,
  calories      int,
  water_oz      int not null default 64,
  steps         int not null default 8000,
  approach      text, -- free-text coach notes
  updated_at    timestamptz not null default now()
);
create table if not exists coaching_nutrition_logs (
  id          uuid primary key default gen_random_uuid(),
  client_id   uuid not null references coaching_clients(id) on delete cascade,
  date        date not null,
  meal_name   text,
  protein_g   int,
  carbs_g     int,
  fat_g       int,
  calories    int,
  notes       text,
  logged_at   timestamptz not null default now()
);
create index if not exists idx_nutrition_logs_client_date on coaching_nutrition_logs(client_id, date desc);
-- Daily totals view (joined with target for adherence math)
create or replace view coaching_nutrition_daily as
select
  l.client_id,
  l.date,
  coalesce(sum(l.protein_g), 0)  as protein_g,
  coalesce(sum(l.carbs_g),   0)  as carbs_g,
  coalesce(sum(l.fat_g),     0)  as fat_g,
  coalesce(sum(l.calories),  0)  as calories,
  count(*)                       as meals_logged,
  nt.protein_g                   as target_protein_g,
  nt.calories                    as target_calories
from coaching_nutrition_logs l
left join coaching_nutrition_targets nt on nt.client_id = l.client_id
group by l.client_id, l.date, nt.protein_g, nt.calories;
create table if not exists coaching_water_logs (
  client_id   uuid not null references coaching_clients(id) on delete cascade,
  date        date not null,
  glasses     int  not null default 0,                    -- 8oz glasses
  updated_at  timestamptz not null default now(),
  primary key (client_id, date)
);
create table if not exists coaching_steps_logs (
  client_id   uuid not null references coaching_clients(id) on delete cascade,
  date        date not null,
  steps       int  not null default 0,
  source      text not null default 'manual',             -- manual / apple_health / google_fit
  updated_at  timestamptz not null default now(),
  primary key (client_id, date)
);
-- ============================================================================
-- BODY, weight, measurements, progress photos
-- ============================================================================

create table if not exists coaching_weight_logs (
  id          uuid primary key default gen_random_uuid(),
  client_id   uuid not null references coaching_clients(id) on delete cascade,
  date        date not null,
  weight_lbs  numeric(5,1) not null,
  notes       text,
  created_at  timestamptz not null default now(),
  unique (client_id, date)
);
create index if not exists idx_weight_client_date on coaching_weight_logs(client_id, date desc);
-- Rolling 7-day weight average per client (smooths daily fluctuation noise)
create or replace view coaching_weight_trend as
select
  client_id,
  date,
  weight_lbs,
  avg(weight_lbs) over (
    partition by client_id
    order by date
    rows between 6 preceding and current row
  ) as rolling_7day_lbs
from coaching_weight_logs;
create table if not exists coaching_body_measurements (
  id              uuid primary key default gen_random_uuid(),
  client_id       uuid not null references coaching_clients(id) on delete cascade,
  date            date not null,
  waist_in        numeric(4,1),
  hips_in         numeric(4,1),
  chest_in        numeric(4,1),
  arm_in          numeric(4,1),
  thigh_in        numeric(4,1),
  neck_in         numeric(4,1),
  bf_pct          numeric(4,1),
  notes           text,
  created_at      timestamptz not null default now(),
  unique (client_id, date)
);
create index if not exists idx_measurements_client_date on coaching_body_measurements(client_id, date desc);
create table if not exists coaching_progress_photos (
  id              uuid primary key default gen_random_uuid(),
  client_id       uuid not null references coaching_clients(id) on delete cascade,
  taken_at        timestamptz not null default now(),
  storage_path    text not null,                          -- path in 'progress-photos' bucket
  angle           text check (angle in ('front', 'side_left', 'side_right', 'back', 'other')),
  shareable       boolean not null default false,         -- opt-in to share with coach
  notes           text,
  created_at      timestamptz not null default now()
);
create index if not exists idx_photos_client_date on coaching_progress_photos(client_id, taken_at desc);
-- ============================================================================
-- COMMUNITY, posts, comments, reactions
-- ============================================================================

create table if not exists coaching_community_posts (
  id              uuid primary key default gen_random_uuid(),
  client_id       uuid references coaching_clients(id) on delete cascade,
  coach_id        uuid references coaching_coaches(id) on delete cascade,
  body            text not null,
  photo_url       text,                                   -- signed URL or absolute
  post_type       text not null default 'text'            -- text / photo / pr_share / checkin_share
                    check (post_type in ('text','photo','pr_share','checkin_share','announcement')),
  pinned          boolean not null default false,
  hidden          boolean not null default false,
  is_announcement boolean not null default false,
  metadata        jsonb default '{}'::jsonb,              -- pr details, etc.
  created_at      timestamptz not null default now(),
  -- author: either client or coach
  check ((client_id is not null)::int + (coach_id is not null)::int = 1)
);
create index if not exists idx_posts_created on coaching_community_posts(created_at desc) where hidden = false;
create index if not exists idx_posts_pinned  on coaching_community_posts(created_at desc) where pinned = true and hidden = false;
create table if not exists coaching_community_comments (
  id              uuid primary key default gen_random_uuid(),
  post_id         uuid not null references coaching_community_posts(id) on delete cascade,
  client_id       uuid references coaching_clients(id) on delete cascade,
  coach_id        uuid references coaching_coaches(id) on delete cascade,
  body            text not null,
  hidden          boolean not null default false,
  created_at      timestamptz not null default now(),
  check ((client_id is not null)::int + (coach_id is not null)::int = 1)
);
create index if not exists idx_comments_post on coaching_community_comments(post_id, created_at);
create table if not exists coaching_community_reactions (
  id              uuid primary key default gen_random_uuid(),
  post_id         uuid not null references coaching_community_posts(id) on delete cascade,
  client_id       uuid references coaching_clients(id) on delete cascade,
  coach_id        uuid references coaching_coaches(id) on delete cascade,
  emoji           text not null,
  created_at      timestamptz not null default now(),
  check ((client_id is not null)::int + (coach_id is not null)::int = 1)
);
create unique index if not exists ux_reactions_client on coaching_community_reactions(post_id, client_id, emoji) where client_id is not null;
create unique index if not exists ux_reactions_coach  on coaching_community_reactions(post_id, coach_id, emoji)  where coach_id  is not null;
create index if not exists idx_reactions_post on coaching_community_reactions(post_id);
-- ============================================================================
-- SESSIONS / CALLS
-- ============================================================================

create table if not exists coaching_sessions (
  id              uuid primary key default gen_random_uuid(),
  coach_id        uuid not null references coaching_coaches(id) on delete cascade,
  client_id       uuid references coaching_clients(id) on delete cascade,  -- non-null for 1-on-1
  type            text not null check (type in ('group','one_on_one')),
  title           text,
  description     text,
  scheduled_for   timestamptz not null,
  duration_min    int not null default 60,
  join_url        text,
  recording_url   text,
  recording_notes text,
  cancelled       boolean not null default false,
  created_at      timestamptz not null default now()
);
create index if not exists idx_sessions_scheduled on coaching_sessions(scheduled_for desc);
create index if not exists idx_sessions_coach on coaching_sessions(coach_id, scheduled_for);
create table if not exists coaching_session_attendees (
  session_id      uuid not null references coaching_sessions(id) on delete cascade,
  client_id       uuid not null references coaching_clients(id) on delete cascade,
  rsvp            text check (rsvp in ('yes','no','maybe')),
  attended        boolean,
  responded_at    timestamptz default now(),
  primary key (session_id, client_id)
);
-- View: hydrated upcoming sessions for a client (with their RSVP if any)
create or replace view coaching_sessions_upcoming as
select
  s.id, s.coach_id, s.type, s.title, s.description, s.scheduled_for,
  s.duration_min, s.join_url, s.client_id as one_on_one_with,
  sa.rsvp, sa.attended,
  sa.client_id as attendee_client_id
from coaching_sessions s
left join coaching_session_attendees sa on sa.session_id = s.id
where s.cancelled = false
  and s.scheduled_for >= now() - interval '1 hour';
-- ============================================================================
-- MESSAGES (DM)
-- ============================================================================

create table if not exists coaching_messages (
  id              uuid primary key default gen_random_uuid(),
  from_client_id  uuid references coaching_clients(id) on delete cascade,
  from_coach_id   uuid references coaching_coaches(id) on delete cascade,
  to_client_id    uuid references coaching_clients(id) on delete cascade,
  to_coach_id     uuid references coaching_coaches(id) on delete cascade,
  body            text not null,
  read_at         timestamptz,
  created_at      timestamptz not null default now(),
  -- exactly one sender + exactly one recipient
  check ((from_client_id is not null)::int + (from_coach_id is not null)::int = 1),
  check ((to_client_id   is not null)::int + (to_coach_id   is not null)::int = 1)
);
create index if not exists idx_messages_from_client on coaching_messages(from_client_id, created_at desc);
create index if not exists idx_messages_from_coach  on coaching_messages(from_coach_id,  created_at desc);
create index if not exists idx_messages_to_client   on coaching_messages(to_client_id,   created_at desc);
create index if not exists idx_messages_to_coach    on coaching_messages(to_coach_id,    created_at desc);
-- ============================================================================
-- Row-level security, everything new
-- ============================================================================

alter table coaching_workout_sessions   enable row level security;
alter table coaching_workout_logs       enable row level security;
alter table coaching_exercise_library   enable row level security;
alter table coaching_nutrition_targets  enable row level security;
alter table coaching_nutrition_logs     enable row level security;
alter table coaching_water_logs         enable row level security;
alter table coaching_steps_logs         enable row level security;
alter table coaching_weight_logs        enable row level security;
alter table coaching_body_measurements  enable row level security;
alter table coaching_progress_photos    enable row level security;
alter table coaching_community_posts    enable row level security;
alter table coaching_community_comments enable row level security;
alter table coaching_community_reactions enable row level security;
alter table coaching_sessions           enable row level security;
alter table coaching_session_attendees  enable row level security;
alter table coaching_messages           enable row level security;
-- ============================================================================
-- Audit log for sensitive coach actions
-- ============================================================================
create table if not exists coaching_coach_actions (
  id          uuid primary key default gen_random_uuid(),
  coach_id    uuid references coaching_coaches(id) on delete cascade,
  action      text not null,                                -- e.g. 'hide_post', 'edit_program', 'send_broadcast'
  target_id   uuid,                                         -- post id, client id, etc.
  metadata    jsonb default '{}'::jsonb,
  created_at  timestamptz not null default now()
);
create index if not exists idx_coach_actions_recent on coaching_coach_actions(coach_id, created_at desc);
alter table coaching_coach_actions enable row level security;
-- ===== source: 20260527150000_food_log_extensions.sql =====
-- ============================================================================
-- Food log extensions, exercise library expansion, habits, journal tags
-- ============================================================================

-- Extend nutrition_logs with food references (keeps old free-form entries valid)
alter table coaching_nutrition_logs
  add column if not exists food_id        text,    -- id from food DB (coaching_foods.ts)
  add column if not exists food_name      text,    -- denormalized for display
  add column if not exists portion_g      numeric(8,2),
  add column if not exists portion_label  text,
  add column if not exists meal_type      text     -- breakfast / lunch / dinner / snack
                              check (meal_type is null or meal_type in ('breakfast','lunch','dinner','snack'));
-- Saved meals (named bundles of foods the client wants to reuse)
create table if not exists coaching_saved_meals (
  id            uuid primary key default gen_random_uuid(),
  client_id     uuid not null references coaching_clients(id) on delete cascade,
  name          text not null,
  meal_type     text check (meal_type is null or meal_type in ('breakfast','lunch','dinner','snack')),
  items         jsonb not null default '[]'::jsonb,
  -- items: [{food_id, food_name, portion_g, portion_label, protein_g, carbs_g, fat_g, calories}, ...]
  -- Cached totals so we can show "Save X cal/30g protein" without re-summing
  total_calories  int,
  total_protein_g int,
  total_carbs_g   int,
  total_fat_g     int,
  use_count      int not null default 0,
  last_used_at   timestamptz,
  created_at     timestamptz not null default now()
);
create index if not exists idx_saved_meals_client on coaching_saved_meals(client_id, last_used_at desc nulls last);
alter table coaching_saved_meals enable row level security;
-- Frequent foods view: top 25 foods a client has logged, by usage in last 60 days
create or replace view coaching_client_frequent_foods as
select
  client_id,
  food_id,
  max(food_name)                                  as food_name,
  count(*)                                        as use_count,
  max(logged_at)                                  as last_used_at,
  round(avg(portion_g)::numeric, 1)               as avg_portion_g,
  mode() within group (order by portion_label)    as common_portion_label
from coaching_nutrition_logs
where food_id is not null
  and logged_at >= now() - interval '60 days'
group by client_id, food_id;
-- ============================================================================
-- Exercise library, expand with curated set + flag global vs coach
-- (table already exists; just adding indexes if missing)
-- ============================================================================
create index if not exists idx_exercise_library_name on coaching_exercise_library using gin (to_tsvector('english', name));
-- ============================================================================
-- Daily journal, WHOOP-style tags + sleep + energy correlation
-- ============================================================================
-- Extend daily_checkins with sleep quality + journal tags + energy
alter table coaching_daily_checkins
  add column if not exists energy         int
                              check (energy is null or energy between 1 and 5),
  add column if not exists sleep_quality  int
                              check (sleep_quality is null or sleep_quality between 1 and 5),
  add column if not exists soreness       int
                              check (soreness is null or soreness between 1 and 5),
  add column if not exists stress         int
                              check (stress is null or stress between 1 and 5),
  add column if not exists notes          text,
  add column if not exists journal_tags   text[]
                              default '{}'::text[];
-- Recovery score derived from check-in signals + workout history (computed in app)
-- We surface a `recovery_signal` view that joins everything for a coach's at-risk pipeline.
create or replace view coaching_client_recovery as
select
  d.client_id,
  d.date,
  d.sleep_hours,
  d.sleep_quality,
  d.mood,
  d.energy,
  d.soreness,
  d.stress,
  d.journal_tags,
  -- simple recovery score: 100 = great, 0 = wrecked
  greatest(0, least(100,
    50
    + coalesce(d.sleep_quality, 3) * 5
    + coalesce(d.energy, 3) * 5
    + coalesce(d.mood, 3) * 3
    - coalesce(d.soreness, 1) * 4
    - coalesce(d.stress, 1) * 3
    + case when d.sleep_hours >= 7 then 10 when d.sleep_hours >= 6 then 5 else -5 end
  ))::int as recovery_score
from coaching_daily_checkins d;
-- ============================================================================
-- Habits, daily checklist clients can opt into
-- ============================================================================
-- Coach (or client) defines habits to track. Client checks each day.
create table if not exists coaching_habits (
  id            uuid primary key default gen_random_uuid(),
  client_id     uuid not null references coaching_clients(id) on delete cascade,
  coach_id      uuid references coaching_coaches(id) on delete set null,
  name          text not null,
  cadence       text not null default 'daily'
                  check (cadence in ('daily','weekly','custom')),
  icon          text,
  target_per_week int,   -- for weekly cadence
  is_active     boolean not null default true,
  created_at    timestamptz not null default now()
);
create index if not exists idx_habits_client on coaching_habits(client_id, is_active);
create table if not exists coaching_habit_logs (
  id          uuid primary key default gen_random_uuid(),
  habit_id    uuid not null references coaching_habits(id) on delete cascade,
  client_id   uuid not null references coaching_clients(id) on delete cascade,
  date        date not null,
  completed   boolean not null default true,
  notes       text,
  logged_at   timestamptz not null default now(),
  unique (habit_id, date)
);
create index if not exists idx_habit_logs_client_date on coaching_habit_logs(client_id, date desc);
alter table coaching_habits enable row level security;
alter table coaching_habit_logs enable row level security;
-- Habit streaks view: current and longest streak per (client, habit)
create or replace view coaching_habit_streaks as
with streaks as (
  select
    habit_id,
    client_id,
    date,
    date - (row_number() over (partition by habit_id order by date))::int * interval '1 day' as grp
  from coaching_habit_logs
  where completed = true
)
select
  habit_id,
  client_id,
  count(*)                              as longest_streak,
  max(date)                             as last_completed,
  case when max(date) >= current_date - interval '1 day'
       then (select count(*) from coaching_habit_logs hl where hl.habit_id = s.habit_id and hl.client_id = s.client_id and hl.completed = true and hl.date >= (select min(date) from streaks s2 where s2.habit_id = s.habit_id and s2.client_id = s.client_id and s2.grp = (select grp from streaks s3 where s3.habit_id = s.habit_id and s3.client_id = s.client_id order by date desc limit 1)))
       else 0
  end as current_streak
from streaks s
group by habit_id, client_id;
-- ============================================================================
-- Cohort leaderboard view, for community + coach view
-- Per-client weekly stats so the coach can show "this week's leader board"
-- ============================================================================
create or replace view coaching_cohort_week_stats as
select
  c.coach_id,
  c.id                                                  as client_id,
  c.preferred_name,
  c.name,
  -- Workouts completed this week
  (select count(*) from coaching_workout_sessions ws
    where ws.client_id = c.id
      and ws.completed_at >= date_trunc('week', current_date))           as workouts_week,
  -- Total weight lifted this week (sum of weight_lbs * reps for completed sets)
  (select coalesce(sum(wl.weight_lbs * wl.reps), 0)::int from coaching_workout_logs wl
    join coaching_workout_sessions ws on ws.id = wl.session_id
    where wl.client_id = c.id and wl.completed = true
      and ws.completed_at >= date_trunc('week', current_date))           as volume_week_lbs,
  -- Check-ins this week
  (select count(*) from coaching_daily_checkins dc
    where dc.client_id = c.id and dc.date >= date_trunc('week', current_date))  as checkins_week,
  -- Streak, consecutive days with a check-in ending today/yesterday
  (select count(*) from coaching_daily_checkins dc2
    where dc2.client_id = c.id and dc2.date >= current_date - interval '60 days')  as checkins_60d
from coaching_clients c
where c.status = 'active';
-- ============================================================================
-- Notifications (in-app), coach-driven + system-driven
-- ============================================================================
create table if not exists coaching_notifications (
  id          uuid primary key default gen_random_uuid(),
  client_id   uuid references coaching_clients(id) on delete cascade,
  coach_id    uuid references coaching_coaches(id) on delete cascade,
  kind        text not null,           -- 'workout_reminder' / 'comment_on_post' / 'coach_message' / 'pr_celebration' / 'cycle_complete' / ...
  title       text not null,
  body        text,
  link_path   text,                    -- e.g. '/community/post/<id>' for in-app deep link
  read_at     timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists idx_notifs_client on coaching_notifications(client_id, created_at desc) where read_at is null;
create index if not exists idx_notifs_coach on coaching_notifications(coach_id, created_at desc) where read_at is null;
alter table coaching_notifications enable row level security;
-- ===== source: 20260527180000_custom_foods_and_swaps.sql =====
-- ============================================================================
-- Custom foods + exercise swaps + chatbot session log
-- ============================================================================

-- ---------- Custom foods clients add themselves --------------------------
create table if not exists coaching_custom_foods (
  id            uuid primary key default gen_random_uuid(),
  client_id     uuid not null references coaching_clients(id) on delete cascade,
  name          text not null,
  brand         text,
  serving_g     numeric(8,2) not null default 100,
  serving_label text not null default '100g',
  calories      int not null,
  protein_g     numeric(6,1) not null default 0,
  carbs_g       numeric(6,1) not null default 0,
  fat_g         numeric(6,1) not null default 0,
  fiber_g       numeric(6,1),
  sugar_g       numeric(6,1),
  sodium_mg     int,
  is_recipe     boolean not null default false,        -- if true, this is a multi-ingredient meal saved as one "food"
  created_at    timestamptz not null default now()
);
create index if not exists idx_custom_foods_client on coaching_custom_foods(client_id, name);
alter table coaching_custom_foods enable row level security;
-- ---------- Exercise swap reference (substitution map) -------------------
-- Each exercise can have suggested swaps. Globals seeded; coach can add per-coach.
create table if not exists coaching_exercise_swaps (
  id              uuid primary key default gen_random_uuid(),
  coach_id        uuid references coaching_coaches(id) on delete cascade,
  exercise_name   text not null,
  alt_name        text not null,
  reason          text,     -- 'no_equipment', 'easier', 'harder', 'same_pattern'
  is_global       boolean not null default false,
  created_at      timestamptz not null default now()
);
create index if not exists idx_swaps_exercise on coaching_exercise_swaps(exercise_name);
create index if not exists idx_swaps_global on coaching_exercise_swaps(is_global) where is_global = true;
alter table coaching_exercise_swaps enable row level security;
-- ---------- Exercise notes per session (already exists via coaching_workout_sessions.notes) ----
-- coaching_workout_sessions.notes ✅ already there
-- coaching_workout_logs.notes ✅ already there
-- No schema change needed; SPA wires them.

-- ---------- AI assistant conversation log -------------------------------
create table if not exists coaching_assistant_messages (
  id          uuid primary key default gen_random_uuid(),
  client_id   uuid references coaching_clients(id) on delete cascade,
  coach_id    uuid references coaching_coaches(id) on delete cascade,
  role        text not null check (role in ('user','assistant','system')),
  content     text not null,
  created_at  timestamptz not null default now(),
  check ((client_id is not null)::int + (coach_id is not null)::int = 1)
);
create index if not exists idx_assistant_client on coaching_assistant_messages(client_id, created_at);
alter table coaching_assistant_messages enable row level security;
-- ===== source: 20260528000000_tier_model.sql =====
-- ============================================================================
-- Tier model + sales funnel, Strategy V2
-- Two coaches (Jacob + Nuno), three tiers (free / group / one_on_one),
-- community channels, leads, bookings, automations, program generations.
--
-- IMPORTANT positioning rule: NO user-facing reference to "AI" anywhere.
-- The program_generations / nutrition_generations tables are internal plumbing.
-- All client-visible copy frames work as "Jacob + Nuno's programming."
--
-- Safe to re-run: idempotent everywhere we can be.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Extend coaches with bio / photo / capacity / Cal.com
-- ----------------------------------------------------------------------------
alter table coaching_coaches add column if not exists bio text;
alter table coaching_coaches add column if not exists photo_url text;
alter table coaching_coaches add column if not exists one_on_one_capacity int not null default 10;
alter table coaching_coaches add column if not exists one_on_one_price_cents int not null default 50000;
-- $500
alter table coaching_coaches add column if not exists cal_com_discovery_url text;
-- 15-min discovery call
alter table coaching_coaches add column if not exists cal_com_one_on_one_url text;
-- weekly 1-on-1
alter table coaching_coaches add column if not exists is_accepting_one_on_one boolean not null default true;
-- ----------------------------------------------------------------------------
-- 2. Extend clients with tier + assigned coach
-- ----------------------------------------------------------------------------
alter table coaching_clients add column if not exists tier text not null default 'free'
  check (tier in ('free', 'group', 'one_on_one'));
alter table coaching_clients add column if not exists assigned_coach_id uuid references coaching_coaches(id);
alter table coaching_clients add column if not exists tier_started_at timestamptz;
alter table coaching_clients add column if not exists intake_completed_at timestamptz;
alter table coaching_clients add column if not exists stripe_price_id text;
create index if not exists idx_clients_tier on coaching_clients(tier, status);
create index if not exists idx_clients_assigned_coach on coaching_clients(assigned_coach_id) where assigned_coach_id is not null;
-- ----------------------------------------------------------------------------
-- 3. Community channels, tier-gated read + post
-- ----------------------------------------------------------------------------
create table if not exists coaching_community_channels (
  id                  uuid primary key default gen_random_uuid(),
  slug                text unique not null,                    -- 'free-lobby', 'announcements', 'group-chat', 'wins', 'form-checks'
  name                text not null,
  description         text,
  min_tier            text not null default 'free'
                        check (min_tier in ('free','group','one_on_one')),
  can_post_min_tier   text not null default 'free'
                        check (can_post_min_tier in ('free','group','one_on_one','coach_only')),
  is_default          boolean not null default false,          -- which channel the UI lands on
  sort_order          int not null default 0,
  archived            boolean not null default false,
  created_at          timestamptz not null default now()
);
create index if not exists idx_channels_sort on coaching_community_channels(sort_order) where archived = false;
-- Add channel_id to existing community_posts (nullable for backfill, defaults to free-lobby after seed)
alter table coaching_community_posts add column if not exists channel_id uuid references coaching_community_channels(id) on delete set null;
create index if not exists idx_posts_channel on coaching_community_posts(channel_id, created_at desc) where hidden = false;
-- ----------------------------------------------------------------------------
-- 4. Voice calibration, coaches paste samples + style notes for LLM
--    (internal table; never surfaced to clients)
-- ----------------------------------------------------------------------------
create table if not exists coaching_voice_calibration (
  coach_id            uuid primary key references coaching_coaches(id) on delete cascade,
  style_notes         text,                                    -- "Direct, no fluff. Uses 'let's' a lot. Short sentences."
  writing_samples     text[],                                  -- array of pasted samples
  banned_phrases      text[] default '{}',                     -- phrases the coach hates
  preferred_phrases   text[] default '{}',                     -- signature openers
  updated_at          timestamptz not null default now()
);
-- ----------------------------------------------------------------------------
-- 5. Leads, sales pipeline
-- ----------------------------------------------------------------------------
create table if not exists coaching_leads (
  id                  uuid primary key default gen_random_uuid(),
  email               text,
  phone               text,
  name                text,
  source              text,                                    -- 'instagram','tiktok','direct','referral','organic'
  source_url          text,
  utm                 jsonb default '{}'::jsonb,
  tier_interest       text check (tier_interest in ('free','group','one_on_one')),
  coach_preference    uuid references coaching_coaches(id),             -- if they specifically want Jacob or Nuno
  status              text not null default 'new'
                        check (status in ('new','contacted','qualified','booked','closed_won','closed_lost','cold')),
  qualification_score int,                                     -- 0-100 from lead-qualify chat
  qualification_notes text,
  notes               text,                                    -- coach notes
  assigned_coach_id   uuid references coaching_coaches(id),             -- routed coach for 1-on-1 inquiries
  converted_client_id uuid references coaching_clients(id) on delete set null,
  last_contacted_at   timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create index if not exists idx_leads_status on coaching_leads(status, created_at desc);
create index if not exists idx_leads_assigned on coaching_leads(assigned_coach_id, status) where assigned_coach_id is not null;
create index if not exists idx_leads_email on coaching_leads(lower(email));
create table if not exists coaching_lead_events (
  id                  uuid primary key default gen_random_uuid(),
  lead_id             uuid not null references coaching_leads(id) on delete cascade,
  kind                text not null,                           -- 'created','contacted','qualifier_started','qualifier_completed','booked','reminded','attended','no_show','purchased','dropped'
  meta                jsonb default '{}'::jsonb,
  created_at          timestamptz not null default now()
);
create index if not exists idx_lead_events_lead on coaching_lead_events(lead_id, created_at desc);
-- ----------------------------------------------------------------------------
-- 6. Bookings, discovery + weekly 1-on-1 + onboarding (Cal.com mirror)
-- ----------------------------------------------------------------------------
create table if not exists coaching_bookings (
  id                  uuid primary key default gen_random_uuid(),
  lead_id             uuid references coaching_leads(id) on delete cascade,
  client_id           uuid references coaching_clients(id) on delete cascade,
  coach_id            uuid not null references coaching_coaches(id),
  kind                text not null check (kind in ('discovery','one_on_one','onboarding','group_call')),
  scheduled_for       timestamptz not null,
  duration_min        int not null default 30,
  join_url            text,
  cal_com_booking_id  text,                                    -- Cal.com's UID for webhook reconciliation
  status              text not null default 'scheduled'
                        check (status in ('scheduled','confirmed','reminded','attended','no_show','cancelled','rescheduled')),
  outcome             text,                                    -- 'purchased_group','purchased_1on1','follow_up','not_now','not_a_fit'
  outcome_notes       text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  check (lead_id is not null or client_id is not null)
);
create index if not exists idx_bookings_coach_when on coaching_bookings(coach_id, scheduled_for);
create index if not exists idx_bookings_lead on coaching_bookings(lead_id, scheduled_for) where lead_id is not null;
create index if not exists idx_bookings_client on coaching_bookings(client_id, scheduled_for) where client_id is not null;
-- ----------------------------------------------------------------------------
-- 7. Automations, coach-voice cron/event triggers (drip + nudges)
-- ----------------------------------------------------------------------------
create table if not exists coaching_automations (
  id                  uuid primary key default gen_random_uuid(),
  slug                text unique not null,                    -- 'new-lead-nurture','no-show-recovery','group-onboarding','missed-day-poke'
  name                text not null,
  description         text,
  trigger_kind        text not null check (trigger_kind in ('cron','event')),
  trigger_value       text not null,                           -- cron expression OR event name
  audience            text not null default 'lead'             -- 'lead','client','tier:free','tier:group','tier:one_on_one'
                        check (audience in ('lead','client','tier:free','tier:group','tier:one_on_one','all')),
  is_active           boolean not null default true,
  steps               jsonb not null,                          -- [{delay_h, channel:'sms|email|dm|push', template_slug, condition}]
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create table if not exists coaching_automation_runs (
  id                  uuid primary key default gen_random_uuid(),
  automation_id       uuid not null references coaching_automations(id) on delete cascade,
  lead_id             uuid references coaching_leads(id) on delete cascade,
  client_id           uuid references coaching_clients(id) on delete cascade,
  step_index          int not null,
  scheduled_for       timestamptz not null,
  fired_at            timestamptz,
  status              text not null default 'pending'
                        check (status in ('pending','sent','skipped','failed','cancelled')),
  channel             text,                                    -- realized channel
  error               text,
  meta                jsonb default '{}'::jsonb,
  created_at          timestamptz not null default now(),
  check (lead_id is not null or client_id is not null)
);
create index if not exists idx_automation_runs_due on coaching_automation_runs(scheduled_for) where status = 'pending';
create index if not exists idx_automation_runs_lead on coaching_automation_runs(lead_id, scheduled_for) where lead_id is not null;
create index if not exists idx_automation_runs_client on coaching_automation_runs(client_id, scheduled_for) where client_id is not null;
-- ----------------------------------------------------------------------------
-- 8. Program + nutrition generations, INTERNAL history (never user-facing)
--    The UI labels the output "your coaches' programming" / "Jacob + Nuno
--    updated your week." These tables exist only for coach review + rollback.
-- ----------------------------------------------------------------------------
create table if not exists coaching_program_generations (
  id                  uuid primary key default gen_random_uuid(),
  client_id           uuid not null references coaching_clients(id) on delete cascade,
  cycle_id            uuid references coaching_client_cycles(id) on delete set null,
  trigger             text not null check (trigger in ('intake','weekly_review','manual','retry')),
  input_snapshot      jsonb,                                   -- everything the model saw
  output_program      jsonb,                                   -- the program JSON
  rationale_internal  text,                                    -- model's internal reasoning (coach-only)
  coach_summary       text,                                    -- "what changed" line shown to client framed as coach voice
  model               text,
  prompt_tokens       int,
  completion_tokens   int,
  status              text not null default 'pending_review'
                        check (status in ('pending_review','approved','applied','rejected','superseded')),
  applied_at          timestamptz,
  applied_by_coach_id uuid references coaching_coaches(id),
  created_at          timestamptz not null default now()
);
create index if not exists idx_program_gen_client on coaching_program_generations(client_id, created_at desc);
create index if not exists idx_program_gen_pending on coaching_program_generations(status, created_at) where status = 'pending_review';
create table if not exists coaching_nutrition_generations (
  id                  uuid primary key default gen_random_uuid(),
  client_id           uuid not null references coaching_clients(id) on delete cascade,
  trigger             text not null check (trigger in ('intake','weekly_review','manual','retry')),
  input_snapshot      jsonb,
  output_targets      jsonb,                                   -- {protein_g, carbs_g, fat_g, calories, water_oz, steps}
  rationale_internal  text,
  coach_summary       text,
  model               text,
  prompt_tokens       int,
  completion_tokens   int,
  status              text not null default 'pending_review'
                        check (status in ('pending_review','approved','applied','rejected','superseded')),
  applied_at          timestamptz,
  applied_by_coach_id uuid references coaching_coaches(id),
  created_at          timestamptz not null default now()
);
create index if not exists idx_nutrition_gen_client on coaching_nutrition_generations(client_id, created_at desc);
-- ----------------------------------------------------------------------------
-- 9. Intake quiz responses
-- ----------------------------------------------------------------------------
create table if not exists coaching_intake_responses (
  id                  uuid primary key default gen_random_uuid(),
  client_id           uuid references coaching_clients(id) on delete cascade,
  lead_id             uuid references coaching_leads(id) on delete cascade,
  email               text,
  -- structured intake
  goals               text[],                                  -- ['fat_loss','muscle','strength','performance']
  primary_goal        text,
  equipment           text[],                                  -- ['barbell','dumbbells','cables','bodyweight_only',...]
  time_per_session    int,                                     -- minutes
  sessions_per_week   int,
  experience_level    text,                                    -- 'beginner','intermediate','advanced'
  history             text,                                    -- freeform
  injuries            text,
  food_restrictions   text[],                                  -- ['vegetarian','dairy_free','gluten_free']
  food_dislikes       text,
  age                 int,
  sex                 text check (sex in ('male','female','other','prefer_not_to_say')),
  height_in           numeric,
  weight_lbs          numeric,
  body_fat_estimate   numeric,
  schedule_notes      text,
  motivation          text,
  extra               jsonb default '{}'::jsonb,
  completed_at        timestamptz not null default now(),
  check (client_id is not null or lead_id is not null or email is not null)
);
create index if not exists idx_intake_client on coaching_intake_responses(client_id, completed_at desc) where client_id is not null;
create index if not exists idx_intake_lead on coaching_intake_responses(lead_id, completed_at desc) where lead_id is not null;
-- ----------------------------------------------------------------------------
-- 10. Lead qualifier conversations (the AI chat, internal table)
-- ----------------------------------------------------------------------------
create table if not exists coaching_qualifier_messages (
  id                  uuid primary key default gen_random_uuid(),
  lead_id             uuid not null references coaching_leads(id) on delete cascade,
  role                text not null check (role in ('user','assistant','system')),
  body                text not null,
  meta                jsonb default '{}'::jsonb,
  created_at          timestamptz not null default now()
);
create index if not exists idx_qualifier_lead on coaching_qualifier_messages(lead_id, created_at);
-- ----------------------------------------------------------------------------
-- 11. Helper view: which channels can a given tier see + post in
-- ----------------------------------------------------------------------------
create or replace view coaching_channels_for_tier as
select
  c.id, c.slug, c.name, c.description, c.min_tier, c.can_post_min_tier,
  c.is_default, c.sort_order,
  tier_levels.tier as viewer_tier,
  (tier_levels.rank >= min_rank.rank) as can_view,
  case
    when c.can_post_min_tier = 'coach_only' then false
    else (tier_levels.rank >= post_rank.rank)
  end as can_post
from coaching_community_channels c
cross join (
  values ('free', 1), ('group', 2), ('one_on_one', 3)
) as tier_levels(tier, rank)
join lateral (
  select case c.min_tier when 'free' then 1 when 'group' then 2 when 'one_on_one' then 3 end as rank
) min_rank on true
join lateral (
  select case c.can_post_min_tier
    when 'free' then 1
    when 'group' then 2
    when 'one_on_one' then 3
    when 'coach_only' then 99
  end as rank
) post_rank on true
where c.archived = false;
-- ----------------------------------------------------------------------------
-- 12. RLS, enable on all new tables (service-role-only, like the rest)
-- ----------------------------------------------------------------------------
alter table coaching_community_channels    enable row level security;
alter table coaching_voice_calibration     enable row level security;
alter table coaching_leads                 enable row level security;
alter table coaching_lead_events           enable row level security;
alter table coaching_bookings              enable row level security;
alter table coaching_automations           enable row level security;
alter table coaching_automation_runs       enable row level security;
alter table coaching_program_generations   enable row level security;
alter table coaching_nutrition_generations enable row level security;
alter table coaching_intake_responses      enable row level security;
alter table coaching_qualifier_messages    enable row level security;
-- No anon policies, all access goes through edge functions with service role.

-- ----------------------------------------------------------------------------
-- 13. updated_at trigger helper (reused)
-- ----------------------------------------------------------------------------
create or replace function set_updated_at() returns trigger as $$
begin
  new.updated_at := now();
  return new;
end;
$$ language plpgsql;
drop trigger if exists trg_leads_updated on coaching_leads;
create trigger trg_leads_updated before update on coaching_leads
  for each row execute function set_updated_at();
drop trigger if exists trg_bookings_updated on coaching_bookings;
create trigger trg_bookings_updated before update on coaching_bookings
  for each row execute function set_updated_at();
drop trigger if exists trg_automations_updated on coaching_automations;
create trigger trg_automations_updated before update on coaching_automations
  for each row execute function set_updated_at();
-- ===== source: 20260528040000_push_subscriptions_and_sms_optin.sql =====
-- ============================================================================
-- Push subscriptions + SMS opt-in tracking
--
-- Two channels we want to use for retargeting beyond email:
--   1. Web push (works today, no carrier approval needed)
--   2. SMS (gated by A2P 10DLC carrier registration; this migration just
--      prepares the consent + opt-out columns so the moment 10DLC approves,
--      sending works without further schema changes)
--
-- TCPA compliance: SMS marketing requires explicit opt-in with a clear
-- disclosure. We track the timestamp + the disclosure text shown.
--
-- Idempotent. Safe to re-run.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. push_subscriptions: one row per (client_id, endpoint).
--    A single client may have multiple devices/browsers subscribed.
-- ---------------------------------------------------------------------------
create table if not exists coaching_push_subscriptions (
  id              uuid primary key default gen_random_uuid(),
  client_id       uuid references coaching_clients(id) on delete cascade,
  lead_id         uuid references coaching_leads(id) on delete cascade,
  endpoint        text not null,                          -- the push service URL (Apple/Google/Mozilla)
  p256dh          text not null,                          -- ECDH public key (base64url)
  auth            text not null,                          -- auth secret (base64url)
  user_agent      text,                                   -- for debugging which device this is
  platform        text,                                   -- 'web', 'ios_pwa', 'android' (best-effort)
  created_at      timestamptz not null default now(),
  last_seen_at    timestamptz not null default now(),
  last_used_at    timestamptz,                            -- updated each successful send
  failed_at       timestamptz,                            -- set when push returns 404/410 (gone)
  failure_reason  text,
  -- At least one of client_id / lead_id must be present (lead can subscribe pre-conversion)
  check (client_id is not null or lead_id is not null),
  unique (client_id, endpoint),
  unique (lead_id, endpoint)
);
create index if not exists idx_push_subs_client on coaching_push_subscriptions(client_id) where client_id is not null and failed_at is null;
create index if not exists idx_push_subs_lead on coaching_push_subscriptions(lead_id) where lead_id is not null and failed_at is null;
-- ---------------------------------------------------------------------------
-- 2. SMS + push opt-in/opt-out tracking on both clients and coaching_leads.
--    Opt-IN is required by TCPA before any marketing SMS goes out.
--    Opt-OUT must be honored within 10 business days.
-- ---------------------------------------------------------------------------
alter table coaching_clients add column if not exists opt_in_sms_at timestamptz;
alter table coaching_clients add column if not exists opt_out_sms_at timestamptz;
alter table coaching_clients add column if not exists opt_in_push_at timestamptz;
alter table coaching_clients add column if not exists opt_out_push_at timestamptz;
alter table coaching_clients add column if not exists sms_disclosure_version text;
alter table coaching_leads add column if not exists opt_in_sms_at timestamptz;
alter table coaching_leads add column if not exists opt_out_sms_at timestamptz;
alter table coaching_leads add column if not exists opt_in_push_at timestamptz;
alter table coaching_leads add column if not exists opt_out_push_at timestamptz;
alter table coaching_leads add column if not exists sms_disclosure_version text;
create index if not exists idx_clients_sms_optin on coaching_clients(opt_in_sms_at) where opt_in_sms_at is not null and opt_out_sms_at is null;
create index if not exists idx_leads_sms_optin on coaching_leads(opt_in_sms_at) where opt_in_sms_at is not null and opt_out_sms_at is null;
-- ---------------------------------------------------------------------------
-- 3. notification_preferences: per-user channel toggles + quiet hours.
--    Defaults are conservative (push on, SMS on if opted in, email always).
-- ---------------------------------------------------------------------------
create table if not exists coaching_notification_preferences (
  client_id              uuid primary key references coaching_clients(id) on delete cascade,
  push_enabled           boolean not null default true,
  sms_enabled            boolean not null default true,
  email_enabled          boolean not null default true,
  quiet_hours_start      int default 21,    -- 9pm local
  quiet_hours_end        int default 8,     -- 8am local
  weekly_recap_enabled   boolean not null default true,
  missed_day_nudge_enabled boolean not null default true,
  group_call_reminders   boolean not null default true,
  updated_at             timestamptz not null default now()
);
-- ---------------------------------------------------------------------------
-- 4. RLS
-- ---------------------------------------------------------------------------
alter table coaching_push_subscriptions     enable row level security;
alter table coaching_notification_preferences enable row level security;
-- Service-role only, like the rest of the platform.

-- ---------------------------------------------------------------------------
-- 5. SMS audit log (every SMS sent + every STOP received)
-- ---------------------------------------------------------------------------
create table if not exists coaching_sms_log (
  id            uuid primary key default gen_random_uuid(),
  client_id     uuid references coaching_clients(id) on delete set null,
  lead_id       uuid references coaching_leads(id) on delete set null,
  direction     text not null check (direction in ('outbound', 'inbound')),
  phone         text not null,
  body          text not null,
  twilio_sid    text,
  template_slug text,
  status        text,                                -- 'sent','delivered','failed','received'
  error         text,
  created_at    timestamptz not null default now()
);
create index if not exists idx_sms_log_client on coaching_sms_log(client_id, created_at desc) where client_id is not null;
create index if not exists idx_sms_log_lead on coaching_sms_log(lead_id, created_at desc) where lead_id is not null;
create index if not exists idx_sms_log_inbound on coaching_sms_log(direction, created_at desc) where direction = 'inbound';
alter table coaching_sms_log enable row level security;
-- ===== source: 20260528050000_social_handles_outreach.sql =====
-- ============================================================================
-- Social handles + outreach log
--
-- Adds Instagram / TikTok handles to leads + clients so coaches can DM
-- directly from the CRM. The outreach_log captures every coach-initiated
-- DM (IG, in-app, SMS, etc.) so we don't double-touch and can measure
-- response rate over time.
-- ============================================================================

alter table coaching_leads   add column if not exists instagram_handle text;
alter table coaching_leads   add column if not exists tiktok_handle text;
alter table coaching_clients add column if not exists instagram_handle text;
alter table coaching_clients add column if not exists tiktok_handle text;
-- Quick lookups by handle for de-dup / search
create index if not exists idx_leads_ig   on coaching_leads(lower(instagram_handle))   where instagram_handle is not null;
create index if not exists idx_leads_tik  on coaching_leads(lower(tiktok_handle))      where tiktok_handle is not null;
create index if not exists idx_clients_ig on coaching_clients(lower(instagram_handle)) where instagram_handle is not null;
-- Outreach log: every coach-initiated touch
create table if not exists coaching_outreach_log (
  id            uuid primary key default gen_random_uuid(),
  coach_id      uuid references coaching_coaches(id) on delete set null,
  client_id     uuid references coaching_clients(id) on delete cascade,
  lead_id       uuid references coaching_leads(id) on delete cascade,
  channel       text not null check (channel in ('instagram_dm','tiktok_dm','twitter_dm','in_app_dm','email','sms','call','other')),
  template_slug text,                          -- which template was used (or null for ad-hoc)
  message_body  text,                          -- what the coach actually sent (or pre-filled)
  reason        text,                          -- 'stale_paid', 'new_client_checkin', 'cold_lead', 'winback', etc.
  outcome       text,                          -- 'sent', 'no_response', 'replied', 'booked', 'closed_lost'
  outcome_at    timestamptz,
  notes         text,
  created_at    timestamptz not null default now(),
  -- Exactly one of client_id / lead_id must be set
  check ((client_id is not null)::int + (lead_id is not null)::int = 1)
);
create index if not exists idx_outreach_client on coaching_outreach_log(client_id, created_at desc) where client_id is not null;
create index if not exists idx_outreach_lead   on coaching_outreach_log(lead_id,   created_at desc) where lead_id   is not null;
create index if not exists idx_outreach_coach  on coaching_outreach_log(coach_id,  created_at desc);
create index if not exists idx_outreach_reason on coaching_outreach_log(reason,    created_at desc);
alter table coaching_outreach_log enable row level security;
-- ===== source: 20260528060000_coach_pitch.sql =====
-- ============================================================================
-- Per-coach pitch column.
--
-- The pitch is what the qualifier LLM uses when recommending a specific
-- coach. Stored on coaching_coaches.pitch so each coach controls their own narrative.
-- Default seeds for Jacob + Nuno are conservative; coaches edit in Settings.
-- ============================================================================

alter table coaching_coaches add column if not exists pitch text;
-- ===== source: 20260528120000_voice_notes.sql =====
-- ============================================================================
-- Voice notes, weekly coach-to-cohort audio drops.
--
-- Panel: Devon + Mike consensus, single highest-retention coaching feature.
-- 30 to 60 seconds, recorded in-app, fans out to all active clients on the
-- coach's roster. Client opens a notification, hits play, hears Jacob or Nuno.
--
-- Three pieces:
--   1. coach_voice_notes   , the audio + caption + audience
--   2. voice_note_deliveries, per-client fan-out + listen tracking
--   3. notifications row    , surfaces in client app drawer (existing table)
--   + storage bucket "voice-notes" (private, signed-URL playback via the
--     voice-note-fetch edge function)
-- ============================================================================

create table if not exists coaching_coach_voice_notes (
  id            uuid primary key default gen_random_uuid(),
  coach_id      uuid not null references coaching_coaches(id) on delete cascade,
  audio_path    text not null,           -- storage object key, e.g. "<coach_id>/<id>.webm"
  audio_mime    text not null default 'audio/webm',
  duration_sec  int,
  caption       text,                    -- one-line text the coach types alongside the recording
  audience      text not null default 'active_clients'
                  check (audience in ('active_clients','one_on_one','group','custom')),
  recipient_ids uuid[] default '{}',     -- when audience='custom'; otherwise resolved at send time
  delivered_to  int not null default 0,  -- denormalized count
  created_at    timestamptz not null default now()
);
create index if not exists idx_voice_notes_coach on coaching_coach_voice_notes(coach_id, created_at desc);
create table if not exists coaching_voice_note_deliveries (
  voice_note_id uuid not null references coaching_coach_voice_notes(id) on delete cascade,
  client_id     uuid not null references coaching_clients(id) on delete cascade,
  delivered_at  timestamptz not null default now(),
  listened_at   timestamptz,
  primary key (voice_note_id, client_id)
);
create index if not exists idx_voice_note_deliveries_client
  on coaching_voice_note_deliveries(client_id, delivered_at desc);
alter table coaching_coach_voice_notes     enable row level security;
alter table coaching_voice_note_deliveries enable row level security;
-- ===== source: 20260529000000_events_table.sql =====
-- ============================================================================
-- Structured event log.
--
-- One row per meaningful thing that happens in the funnel or the product:
-- a lead is created, a qualifier turn fires, a coach advances a lead, a
-- program is approved, a booking is attended.
--
-- Why a single events table when we already have lead_events,
-- program_generations, etc:
--   - those are domain-specific and cross-cut nothing
--   - this is the table you actually query when you want "what happened to
--     leads from instagram in May" or "show me funnel drop-off per coach"
--   - cheap to write to (single insert, never blocks the request) and easy
--     to drop fields on later
--
-- Naming convention for event names: `subject.action`
--   lead.created, lead.advanced, lead.converted
--   qualifier.started, qualifier.message, qualifier.completed
--   intake.completed
--   booking.created, booking.reminded, booking.attended, booking.no_show, booking.recovered
--   program.generated, program.approved, program.rejected
--   nutrition.generated, nutrition.approved
--   outreach.sent, outreach.skipped
--   sms.inbound, sms.outbound, sms.opt_in, sms.opt_out
--   push.subscribed, push.unsubscribed
--   automation.fired
--
-- Props is jsonb, channel, source, template_slug, utm, score, whatever the
-- caller wants to attach. Don't put PII in props that we wouldn't keep in the
-- parent row.
-- ============================================================================

create table if not exists coaching_events (
  id           uuid primary key default gen_random_uuid(),
  name         text not null,
  lead_id      uuid references coaching_leads(id)    on delete set null,
  client_id    uuid references coaching_clients(id)  on delete set null,
  coach_id     uuid references coaching_coaches(id)  on delete set null,
  props        jsonb not null default '{}'::jsonb,
  occurred_at  timestamptz not null default now()
);
create index if not exists idx_events_name_occurred
  on coaching_events(name, occurred_at desc);
create index if not exists idx_events_lead
  on coaching_events(lead_id, occurred_at desc) where lead_id is not null;
create index if not exists idx_events_client
  on coaching_events(client_id, occurred_at desc) where client_id is not null;
create index if not exists idx_events_coach
  on coaching_events(coach_id, occurred_at desc) where coach_id is not null;
create index if not exists idx_events_occurred
  on coaching_events(occurred_at desc);
alter table coaching_events enable row level security;
-- Service-role only, same as everything else in this app.

-- ===== source: 20260601000000_leads_attribution_and_test_flag.sql =====
-- Round 2 panel additions:
--   1. referral_source, free-text where-did-you-hear-about-us answer,
--      captured optionally on the lead-capture form. Lets the per-channel
--      payback tracker (60-90d item) attribute leads back to source.
--   2. auto_test, boolean flag so we can mark smoke-test / audit leads
--      and exclude them from real funnel analytics + cohort counts.

alter table coaching_leads
  add column if not exists referral_source text,
  add column if not exists auto_test boolean not null default false;
-- Index lets the funnel analytics view filter auto_test=false cheaply.
create index if not exists leads_auto_test_idx on coaching_leads(auto_test) where auto_test = false;
-- ===== source: 20260601100000_monthly_review.sql =====
-- Loop R3: monthly client review (Mike, Domain expert).
--
-- The premium pricing on 1-on-1 falls apart by month 6 if there isn't a
-- deeper monthly review on top of weekly voice notes. This column lets
-- the coach mark when they last did one for each client; the Cohort row
-- surfaces "Due" at 28 days and "Overdue" at 35 days.

alter table coaching_clients
  add column if not exists last_monthly_review_at timestamptz;
-- Index makes the cohort scan + ORDER BY cheap when filtering for due.
create index if not exists clients_last_monthly_review_idx on coaching_clients(last_monthly_review_at);
-- ===== source: 20260601200000_coach_service_seen.sql =====
-- Loop R4: auto-detect Stripe + Resend gates on the PaymentReadinessCard.
--
-- The card was lying when both were manual toggles, a coach could check
-- "Stripe ready" without an actual webhook event having ever fired.
-- These columns are written by the services themselves the first time
-- each one successfully completes a real operation:
--   * stripe_webhook_first_seen_at, set by stripe-webhook on first
--     successful checkout.session.completed (i.e. a real charge landed).
--   * resend_first_seen_at       , set by automation-runner on first
--     successful Resend send (HTTP 200 from api.resend.com).

alter table coaching_coaches
  add column if not exists stripe_webhook_first_seen_at timestamptz,
  add column if not exists resend_first_seen_at         timestamptz;
-- ===== source: 20260601300000_free_upsell_dismissal.sql =====
-- Loop R5 review (Mike): the free-tier upsell bucket stops being trustworthy
-- if there's no way to dismiss a client who's not going to convert. Without
-- a skip, every "no" becomes a fake-contacted entry that pollutes analytics.
-- This column lets the coach hide a free client from the bucket for 90 days
-- without lying about having contacted them.

alter table coaching_clients
  add column if not exists free_upsell_dismissed_until timestamptz;
-- ===== source: 20260601400000_lead_consequence_quote.sql =====
-- Loop R7 (Jordan, Closer): surface the NEPQ Turn-4 consequence answer
-- on the lead row so the coach's PreCallPrepCard can render it as a
-- pull-quote. The qualifier prompt explicitly tells the LLM to ask
-- "what does this cost you in 90 days" at Turn 4, that answer is the
-- close. Pulling it out of qualifier_messages on every render is heavy;
-- denormalize once on completion.

alter table coaching_leads
  add column if not exists consequence_quote text;
-- ===== source: 20260601500000_free_upsell_idx.sql =====
-- Loop R8 (Priya, Engineer): the free-tier upsell-ready bucket scan
-- in me-cohort filters on `free_upsell_dismissed_until is null or
-- dismissed_until < now()`. As the clients table grows, that turns into
-- a seq scan on a hot path. Partial index covers the dismissed branch.

create index if not exists clients_free_upsell_idx
  on coaching_clients(free_upsell_dismissed_until)
 where free_upsell_dismissed_until is not null;
-- ===== source: 20260601600000_meeting_notes.sql =====
-- Loop R10: per-call meeting notes for 1-on-1, discovery, onboarding,
-- upsell-call coaching_bookings. Monthly review (R3) is the longer reflection
-- cadence; this is the per-call working memory: what they said, what
-- they committed to, what to open the next call with.
--
-- One row per booking. Upsert keyed on booking_id so re-saves overwrite.
-- Action items are jsonb arrays of { text, done } shapes, kept simple
-- on purpose; the value is the conversation, the structure is the recall.

create table if not exists coaching_meeting_notes (
  id                     uuid primary key default gen_random_uuid(),
  booking_id             uuid not null unique references coaching_bookings(id) on delete cascade,
  client_id              uuid references coaching_clients(id) on delete set null,
  lead_id                uuid references coaching_leads(id) on delete set null,
  coach_id               uuid references coaching_coaches(id) on delete set null,
  kind                   text,  -- mirrors coaching_bookings.kind for fast filtering
  summary                text,  -- what we talked about
  key_wins               text,  -- what's working for them
  challenges             text,  -- what came up as a problem
  action_items_client    jsonb not null default '[]'::jsonb, -- [{text, done}]
  action_items_coach     jsonb not null default '[]'::jsonb, -- [{text, done}]
  next_call_focus        text,  -- what to open with next time
  duration_minutes       int,

  -- Loop R10b review (Mike): trajectory chip for early-warning churn signal.
  -- Three states: 'on_track' / 'wobbling' / 'at_risk'. Aggregated on the
  -- Cohort row as a red-dot count so the coach sees risk before it
  -- becomes "they cancelled."
  trajectory             text check (trajectory in ('on_track','wobbling','at_risk')),

  -- Loop R10b review (Jordan): discovery + upsell calls are sales moments.
  -- One form is fine for the spine; these fields are the sales-motion
  -- artifact that lets you compute close rate, objection mix, won-by-tier.
  -- Only populated for kind in ('discovery','upsell_call').
  outcome                text check (outcome in ('booked_next','closed_won','closed_lost','no_show','rescheduled')),
  objections             text[] default '{}'::text[],  -- ['price','time','spouse','trust','timing','fit']
  price_quoted_cents     int,
  follow_up_at           timestamptz,

  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);
create index if not exists meeting_notes_client_idx on coaching_meeting_notes(client_id, created_at desc);
create index if not exists meeting_notes_lead_idx   on coaching_meeting_notes(lead_id,   created_at desc);
create index if not exists meeting_notes_coach_idx  on coaching_meeting_notes(coach_id,  created_at desc);
alter table coaching_meeting_notes enable row level security;
-- Coach service role writes (admin endpoint uses service role). Clients
-- never read these. No anon access.
create policy "meeting_notes_service_only"
  on coaching_meeting_notes
  for all
  using (false)
  with check (false);
-- ===== source: 20260601700000_first_paid_coach_flag.sql =====
-- Loop R19 fix (Greg + Devon, R18 sweep):
-- First-paid celebration was localStorage-only AND fired on comp clients
-- without any Stripe record. Both lies. Persist a server-side flag on
-- the coach record so:
--   1. The banner shows once across all devices, not once per browser.
--   2. The flag only sets when a real Stripe customer/subscription lands.
--
-- Audit trail lives in events table already; this column is just for
-- the cheap "already-celebrated?" check on every page load.

alter table coaching_coaches
  add column if not exists first_paid_celebrated_at timestamptz;
-- ===== source: 20260601800000_weekly_review.sql =====
-- R26: weekly coach-review timestamp on coaching_clients.
--
-- The bread-and-butter coaching motion is the weekly read-logs-and-reply
-- cycle. WeeklyReviewQueue on Coach Today reads last_coach_review_at and
-- sorts paid clients ascending so the oldest review surfaces first.
--
-- Applied directly to prod via psql on 2026-06-01 before this file existed.
-- Idempotent so re-running on a fresh environment is safe.

alter table coaching_clients
  add column if not exists last_coach_review_at timestamptz,
  add column if not exists last_coach_review_note text;
create index if not exists clients_last_coach_review_idx
  on coaching_clients(last_coach_review_at)
  where last_coach_review_at is not null;
-- ===== source: 20260601900000_trajectory_updates.sql =====
-- R27: adhoc trajectory updates outside the meeting_notes table.
--
-- coaching_meeting_notes.booking_id is NOT NULL UNIQUE so a real meeting is required
-- to log a trajectory there. Coaches need to update trajectory between
-- calls (e.g. after reviewing weekly logs). Separate table keeps
-- meeting_notes pure and lets me-cohort merge the most-recent signal from
-- either source per client.
--
-- Applied directly to prod via psql on 2026-06-01 before this file existed.
-- Idempotent.

create table if not exists coaching_trajectory_updates (
  id          uuid primary key default gen_random_uuid(),
  client_id   uuid not null references coaching_clients(id) on delete cascade,
  coach_id    uuid references coaching_coaches(id) on delete set null,
  trajectory  text not null check (trajectory in ('on_track','wobbling','at_risk')),
  reason      text,
  source      text not null default 'cohort_inline',
  created_at  timestamptz not null default now()
);
create index if not exists trajectory_updates_client_idx
  on coaching_trajectory_updates(client_id, created_at desc);
alter table coaching_trajectory_updates enable row level security;
do $$
begin
  if not exists (
    select 1 from pg_policies
    where tablename = 'coaching_trajectory_updates'
      and policyname = 'trajectory_updates_service_only'
  ) then
    create policy "trajectory_updates_service_only"
      on coaching_trajectory_updates
      for all
      using (false)
      with check (false);
  end if;
end$$;
-- ===== source: 20260602000000_manychat_routing.sql =====
-- R30: ManyChat inbound + heat routing.
--
-- ManyChat handles the IG-side setter conversation, then webhooks the
-- lead into our pipeline at the right depth. A "warm" lead skips the
-- in-app NEPQ qualifier entirely and goes straight to Cal.com; cold/
-- lurker leads still get the full landing-page + qualifier flow.
--
-- manychat_subscriber_id provides idempotency for the inbound webhook ,
-- ManyChat may retry; we upsert on this key.
--
-- qualification_tier captures how hot the lead arrived. The SPA reads
-- ?heat= from the URL and persists it onto the lead row; the
-- LandingPage uses it to decide whether to render the qualifier or
-- skip straight to booking.

alter table coaching_leads
  add column if not exists manychat_subscriber_id text,
  add column if not exists qualification_tier text;
-- Soft constraint via CHECK so future tiers can be added without a
-- migration. 'unset' is the default for any lead that didn't come through
-- ManyChat or hasn't been qualified yet.
do $$
begin
  if not exists (
    select 1 from information_schema.check_constraints
    where constraint_name = 'leads_qualification_tier_chk'
  ) then
    alter table coaching_leads
      add constraint leads_qualification_tier_chk
      check (qualification_tier is null or qualification_tier in ('warm','cold','lurker','unset'));
  end if;
end$$;
create unique index if not exists leads_manychat_subscriber_idx
  on coaching_leads(manychat_subscriber_id)
  where manychat_subscriber_id is not null;
create index if not exists leads_qualification_tier_idx
  on coaching_leads(qualification_tier)
  where qualification_tier is not null;
-- ===== source: 20260602100000_precall_intake.sql =====
-- R30b: track that the pre-call intake email was sent to the lead. The
-- coach reads this on PreCallPrepCard so they know whether to expect
-- intake answers when prepping the call.
alter table coaching_leads
  add column if not exists precall_intake_sent_at timestamptz,
  add column if not exists precall_intake_completed_at timestamptz;
create index if not exists leads_precall_intake_idx
  on coaching_leads(precall_intake_completed_at)
  where precall_intake_completed_at is not null;
-- ===== source: 20260603000000_stripe_event_idempotency.sql =====
-- R30z: Stripe event idempotency table. Stripe retries every 5xx, so without
-- this table the same event.id processes N times and double-onboards paying
-- coaching_clients. id is the PK; subsequent inserts of the same id fail with 23505
-- and the webhook short-circuits to a 200.
create table if not exists coaching_stripe_events (
  id text primary key,
  type text not null,
  received_at timestamptz not null default now()
);
create index if not exists stripe_events_received_at_idx on coaching_stripe_events (received_at desc);
-- Cleanup: drop events older than 90 days. Stripe's retry window is ~3 days
-- so 90 is generous; keep memory bounded.
-- (Schedule via pg_cron if desired post-launch.)
comment on table coaching_stripe_events is 'R30z: idempotency for Stripe webhook event.id; dedupes Stripe 5xx retries';
-- R30z bookings unique constraint on cal_com_booking_id. Cal.com retries
-- BOOKING_CREATED on 5xx, without this constraint, retries either insert
-- duplicates or 500. ON CONFLICT lets cal-com-webhook use upsert safely.
do $$
begin
  if exists (select 1 from information_schema.columns where table_name = 'coaching_bookings' and column_name = 'cal_com_booking_id')
     and not exists (select 1 from pg_constraint where conname = 'bookings_cal_com_booking_id_key') then
    alter table coaching_bookings add constraint bookings_cal_com_booking_id_key unique (cal_com_booking_id);
  end if;
end $$;
-- ===== source: 20260603100000_tranche_a_foundation.sql =====
-- Tranche A: schema foundation for free tier + program builder + table stakes
--
-- Adds the new tables + column extensions needed for:
--  - Coach program builder + assignment workflow (extends `programs`)
--  - Adaptive macro engine (client_macros + macro_adjustments + weekly_check_ins)
--  - Nutrition tracking (foods global lookup + food_logs daily entries)
--  - Streaks + achievements + cohort wins (retention features)
--  - Pricing terms (duration discount infrastructure, Friday-editable)
--
-- Idempotent: every CREATE uses IF NOT EXISTS; every ALTER uses IF NOT EXISTS
-- on the column. Safe to re-apply.
--
-- RLS: every new table has RLS enabled. Policies allow service-role (edge
-- functions) full access; anon access only where explicitly safe (foods is
-- read-only public; pricing_terms read-only public).

-- =============================================================================
-- 1. PROGRAM BUILDER + ASSIGNMENT (extends existing `programs`)
-- =============================================================================
-- The `programs` table already exists with coach_id + weeks jsonb.
-- We extend it so the same shape powers BOTH templates and assigned-to-client
-- copies. Pattern:
--   - is_template=true, client_id=null, parent_program_id=null  → library template
--   - is_template=false, client_id=<uuid>, parent_program_id=<template_id> → assigned copy
-- When a coach assigns a template to a client, we INSERT a new row with
-- parent_program_id pointing back. Coach edits on the assigned copy do not
-- mutate the template.

alter table coaching_programs add column if not exists is_template boolean not null default false;
alter table coaching_programs add column if not exists client_id uuid references coaching_clients(id) on delete cascade;
alter table coaching_programs add column if not exists parent_program_id uuid references coaching_programs(id) on delete set null;
alter table coaching_programs add column if not exists assigned_at timestamptz;
alter table coaching_programs add column if not exists start_date date;
alter table coaching_programs add column if not exists status text default 'active' check (status in ('draft','active','paused','archived'));
alter table coaching_programs add column if not exists description text;
alter table coaching_programs add column if not exists tags text[] default '{}';
alter table coaching_programs add column if not exists est_weeks int;
create index if not exists idx_programs_template on coaching_programs(coach_id, is_template) where is_template = true;
create index if not exists idx_programs_assignment on coaching_programs(client_id, status) where client_id is not null;
create index if not exists idx_programs_parent on coaching_programs(parent_program_id) where parent_program_id is not null;
-- =============================================================================
-- 2. CLIENT MACROS (current target + weekly weight goal)
-- =============================================================================
-- One active row per client at a time. Auto-adjust engine writes new rows
-- (rather than mutate) so we have full history. is_current=true on the latest.

create table if not exists coaching_client_macros (
  id                          uuid primary key default gen_random_uuid(),
  client_id                   uuid not null references coaching_clients(id) on delete cascade,
  effective_from              date not null default current_date,
  target_kcal                 int not null,
  target_protein_g            int not null,
  target_carbs_g              int not null,
  target_fat_g                int not null,
  weekly_weight_target_lbs    numeric(4,2) not null default 0,   -- negative = cut, positive = gain, 0 = maintain
  goal_kind                   text not null check (goal_kind in ('cut','recomp','maintain','lean_gain','aggressive_cut','aggressive_gain')),
  is_current                  boolean not null default true,
  adjustment_source           text not null default 'coach_initial' check (adjustment_source in ('coach_initial','coach_override','auto_adjust','client_request')),
  pending_coach_approval      boolean not null default false,    -- when auto_adjust writes a row, set true; coach approves it
  approved_by_coach_at        timestamptz,
  approved_by_coach_id        uuid references coaching_coaches(id) on delete set null,
  notes                       text,
  created_at                  timestamptz not null default now()
);
create unique index if not exists idx_client_macros_current on coaching_client_macros(client_id) where is_current = true;
create index if not exists idx_client_macros_pending on coaching_client_macros(client_id, pending_coach_approval) where pending_coach_approval = true;
-- =============================================================================
-- 3. MACRO ADJUSTMENTS (audit log of every auto-adjust + the inputs that fired it)
-- =============================================================================
-- One row per Sunday-night engine run. Even if no change happens (e.g.
-- adherence too low), we log the no-op for the coach's "why didn't it adjust?"
-- question.

create table if not exists coaching_macro_adjustments (
  id                       uuid primary key default gen_random_uuid(),
  client_id                uuid not null references coaching_clients(id) on delete cascade,
  ran_at                   timestamptz not null default now(),
  -- Inputs the engine saw
  rolling_weight_avg_lbs   numeric(5,2),
  prior_weight_avg_lbs     numeric(5,2),
  actual_delta_lbs         numeric(5,2),
  target_delta_lbs         numeric(5,2),
  adherence_pct            int check (adherence_pct is null or adherence_pct between 0 and 100),
  -- Decision
  decision                 text not null check (decision in ('cut_macros','raise_macros','hold','insufficient_data','low_adherence_flag_only')),
  kcal_delta               int not null default 0,   -- positive = added kcal, negative = removed
  protein_g_delta          int not null default 0,
  carbs_g_delta            int not null default 0,
  fat_g_delta              int not null default 0,
  new_macros_id            uuid references coaching_client_macros(id) on delete set null,
  notes                    text,
  coach_notified_at        timestamptz
);
create index if not exists idx_macro_adj_client on coaching_macro_adjustments(client_id, ran_at desc);
create index if not exists idx_macro_adj_pending on coaching_macro_adjustments(client_id) where coach_notified_at is null;
-- =============================================================================
-- 4. WEEKLY CHECK-INS (Saturday recap, distinct from coaching_daily_checkins)
-- =============================================================================
-- daily_checkins is per-day adherence. weekly_check_ins is the Saturday-evening
-- recap form: rate the week, what worked, what didn't, photo upload, weight.
-- This is the artifact the macro engine + coach review pull from.

create table if not exists coaching_weekly_check_ins (
  id                       uuid primary key default gen_random_uuid(),
  client_id                uuid not null references coaching_clients(id) on delete cascade,
  week_start               date not null,             -- Monday of the week being reviewed
  submitted_at             timestamptz,
  -- Self-reports
  weight_lbs               numeric(5,1),
  adherence_nutrition_pct  int check (adherence_nutrition_pct is null or adherence_nutrition_pct between 0 and 100),
  adherence_workout_pct    int check (adherence_workout_pct is null or adherence_workout_pct between 0 and 100),
  energy_level             int check (energy_level is null or energy_level between 1 and 5),
  sleep_quality            int check (sleep_quality is null or sleep_quality between 1 and 5),
  stress_level             int check (stress_level is null or stress_level between 1 and 5),
  hunger_level             int check (hunger_level is null or hunger_level between 1 and 5),
  -- Free text
  what_worked              text,
  what_did_not             text,
  next_week_focus          text,
  -- Photo (optional)
  photo_url                text,
  -- Coach response
  coach_reply              text,
  coach_replied_at         timestamptz,
  coach_replied_by         uuid references coaching_coaches(id) on delete set null,
  created_at               timestamptz not null default now(),
  unique (client_id, week_start)
);
create index if not exists idx_weekly_checkins_client on coaching_weekly_check_ins(client_id, week_start desc);
create index if not exists idx_weekly_checkins_unread on coaching_weekly_check_ins(coach_replied_at, submitted_at) where coach_replied_at is null and submitted_at is not null;
-- =============================================================================
-- 5. FOODS (global database; UPC barcode + name + macros)
-- =============================================================================
-- Separate from coaching_custom_foods (per-coach private). This is the public reference
-- database. Seeds from OpenFoodFacts + a small curated common-foods set.

create table if not exists coaching_foods (
  id                  uuid primary key default gen_random_uuid(),
  upc                 text unique,                    -- barcode if known
  name                text not null,
  brand               text,
  serving_size_g      numeric(7,2),
  serving_size_label  text,                           -- "1 cup", "1 slice", etc.
  kcal_per_serving    numeric(6,1),
  protein_g           numeric(6,2),
  carbs_g             numeric(6,2),
  fat_g               numeric(6,2),
  fiber_g             numeric(5,2),
  source              text default 'openfoodfacts' check (source in ('openfoodfacts','usda','curated','user_submitted')),
  verified            boolean not null default false,
  created_at          timestamptz not null default now()
);
create index if not exists idx_foods_name_search on coaching_foods using gin (to_tsvector('english', name || ' ' || coalesce(brand, '')));
create index if not exists idx_foods_upc on coaching_foods(upc) where upc is not null;
-- =============================================================================
-- 6. FOOD LOGS (daily entries)
-- =============================================================================
-- One row per food a client logged on a given day. Sums up to compute daily
-- macros for adherence vs target_kcal/protein/etc.

create table if not exists coaching_food_logs (
  id                  uuid primary key default gen_random_uuid(),
  client_id           uuid not null references coaching_clients(id) on delete cascade,
  date                date not null default current_date,
  meal_slot           text check (meal_slot in ('breakfast','lunch','dinner','snack','other')),
  food_id             uuid references coaching_foods(id) on delete set null,
  custom_food_id      uuid references coaching_custom_foods(id) on delete set null,
  food_name           text not null,                  -- denormalized so deleting food/custom_food keeps log intact
  servings            numeric(6,2) not null default 1.0,
  kcal                numeric(7,1),
  protein_g           numeric(6,2),
  carbs_g             numeric(6,2),
  fat_g               numeric(6,2),
  logged_at           timestamptz not null default now(),
  created_at          timestamptz not null default now()
);
create index if not exists idx_food_logs_client_date on coaching_food_logs(client_id, date desc);
-- =============================================================================
-- 7. STREAKS (per client log-streak counter)
-- =============================================================================
-- Updated when client submits a daily checkin or food log or workout.
-- "Logged today" = any of: daily_checkin, food_log entry, workout_log entry.

create table if not exists coaching_streaks (
  client_id             uuid primary key references coaching_clients(id) on delete cascade,
  current_streak_days   int not null default 0,
  longest_streak_days   int not null default 0,
  last_logged_date      date,
  updated_at            timestamptz not null default now()
);
-- =============================================================================
-- 8. ACHIEVEMENTS (earned milestone badges)
-- =============================================================================
-- Keyed by achievement_key so we can ship new badge types without schema changes.

create table if not exists coaching_achievements (
  id                  uuid primary key default gen_random_uuid(),
  client_id           uuid not null references coaching_clients(id) on delete cascade,
  achievement_key     text not null,                  -- 'first_pr', 'first_4wk_streak', 'first_month_complete', 'photo_streak_4wk', etc.
  meta                jsonb default '{}'::jsonb,      -- optional payload: {pr_lift:"squat", pr_lbs:225}
  earned_at           timestamptz not null default now(),
  shared_to_cohort    boolean not null default false,
  unique (client_id, achievement_key)
);
create index if not exists idx_achievements_client on coaching_achievements(client_id, earned_at desc);
-- =============================================================================
-- 9. COHORT WINS FEED (group tier opt-in)
-- =============================================================================
-- Public PR/milestone feed for the group cohort. Opt-in via coaching_clients.share_cohort_wins.

alter table coaching_clients add column if not exists share_cohort_wins boolean not null default false;
create table if not exists coaching_cohort_wins (
  id                  uuid primary key default gen_random_uuid(),
  client_id           uuid not null references coaching_clients(id) on delete cascade,
  coach_id            uuid references coaching_coaches(id) on delete set null,
  win_kind            text not null check (win_kind in ('pr','streak','milestone','transformation','check_in_highlight')),
  title               text not null,
  detail              text,
  achievement_id      uuid references coaching_achievements(id) on delete set null,
  posted_at           timestamptz not null default now(),
  archived            boolean not null default false
);
create index if not exists idx_cohort_wins_recent on coaching_cohort_wins(posted_at desc) where archived = false;
-- =============================================================================
-- 10. PRICING TERMS (Friday-editable duration discount infrastructure)
-- =============================================================================
-- Each row is one purchasable term for one tier. SPA reads this table to
-- render the term selector. Coaches edit discount_pct + perks after Friday.
--
-- IMPORTANT: discount_pct is nullable. When null, the term is "coming soon"
-- and the SPA hides it. This lets us ship the infrastructure today without
-- committing to numbers.

create table if not exists coaching_pricing_terms (
  id                       uuid primary key default gen_random_uuid(),
  term_key                 text not null,             -- 'monthly','quarterly','semi_annual','annual'
  tier                     text not null check (tier in ('group','one_on_one')),
  duration_months          int not null,
  discount_pct             int check (discount_pct is null or discount_pct between 0 and 60),
  free_months              int not null default 0,    -- alternative framing: "month X free" instead of % off
  rate_lock_eligible       boolean not null default false,  -- annual=true grandfathers the price for life
  perks                    jsonb default '[]'::jsonb,  -- ['rate lock for life', 'one form-review per quarter', ...]
  customer_label           text not null,             -- shown in the SPA: 'Monthly', 'Quarterly · month 3 free'
  is_active                boolean not null default true,
  sort_order               int not null default 0,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),
  unique (term_key, tier)
);
-- Launch discount perks table (separate axis from duration).
create table if not exists coaching_launch_perks (
  id                  uuid primary key default gen_random_uuid(),
  perk_key            text not null unique,           -- 'founders_rate_lock', 'bring_a_friend', 'testimonial_for_month'
  label               text not null,
  description         text,
  is_active           boolean not null default true,
  expires_at          timestamptz,
  max_redemptions     int,                             -- null = unlimited
  redemption_count    int not null default 0,
  created_at          timestamptz not null default now()
);
-- =============================================================================
-- 11. FREE-TIER COMMUNITY ACCESS (helpers + columns)
-- =============================================================================
-- Free tier already exists in the tier enum. Adding helpers so the SPA can
-- distinguish "follower-converted-to-free-account" from "paid client".

alter table coaching_clients add column if not exists became_free_at timestamptz;
alter table coaching_clients add column if not exists ig_source_handle text;
-- the IG handle that brought them in (for funnel attribution)
alter table coaching_clients add column if not exists invite_to_discovery_sent_at timestamptz;
-- coach-pushed invite
create index if not exists idx_clients_free_tier on coaching_clients(tier, became_free_at) where tier = 'free';
-- =============================================================================
-- 12. RLS, enable on every new table
-- =============================================================================
-- Edge functions use service_role and bypass RLS. These policies are guardrails
-- for any direct PostgREST access from the SPA (we keep most access edge-mediated).

alter table coaching_client_macros        enable row level security;
alter table coaching_macro_adjustments    enable row level security;
alter table coaching_weekly_check_ins     enable row level security;
alter table coaching_foods                enable row level security;
alter table coaching_food_logs            enable row level security;
alter table coaching_streaks              enable row level security;
alter table coaching_achievements         enable row level security;
alter table coaching_cohort_wins          enable row level security;
alter table coaching_pricing_terms        enable row level security;
alter table coaching_launch_perks         enable row level security;
-- Anon read on coaching_foods (public lookup table)
drop policy if exists foods_anon_read on coaching_foods;
create policy foods_anon_read on coaching_foods for select using (true);
-- Anon read on coaching_pricing_terms (SPA displays terms to anon visitors)
drop policy if exists pricing_terms_anon_read on coaching_pricing_terms;
create policy pricing_terms_anon_read on coaching_pricing_terms for select using (is_active = true);
-- Anon read on coaching_launch_perks (SPA displays active launch perks)
drop policy if exists launch_perks_anon_read on coaching_launch_perks;
create policy launch_perks_anon_read on coaching_launch_perks for select using (is_active = true);
-- All other tables: service_role only. SPA accesses through edge functions
-- (me-client, me-cohort, etc.) which use the service-role key.

-- =============================================================================
-- updated_at trigger for pricing_terms (so coaches editing rows triggers cache invalidation)
-- =============================================================================
create or replace function set_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;
drop trigger if exists trg_pricing_terms_updated on coaching_pricing_terms;
create trigger trg_pricing_terms_updated
  before update on coaching_pricing_terms
  for each row execute function set_updated_at();
-- ===== source: 20260603200000_workout_session_checkins.sql =====
-- Workout session check-ins (pre and post)
--
-- Captures the client's self-report immediately before and after a workout.
-- Pre-workout: sleep, caffeine, stress, readiness. Post-workout: pumps, RIR
-- sense, soreness, plus the shared "stuck to plan / feeling / pains" trio.
--
-- Upsert key: (session_id, phase). A client gets one row per phase per
-- session so they can edit before submitting again.

create table if not exists coaching_workout_session_checkins (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references coaching_clients(id) on delete cascade,
  session_id uuid references coaching_workout_sessions(id) on delete cascade,
  phase text not null check (phase in ('pre','post')),
  stuck_to_plan boolean,
  feeling_1to5 int check (feeling_1to5 between 1 and 5),
  pains text,
  -- pre-specific
  sleep_hours numeric(3,1),
  caffeine_mg int,
  stress_1to5 int check (stress_1to5 between 1 and 5),
  readiness_1to5 int check (readiness_1to5 between 1 and 5),
  -- post-specific
  pumps_1to5 int check (pumps_1to5 between 1 and 5),
  rir_sense text check (rir_sense is null or rir_sense in ('had_more_in_tank','exactly_right','pushed_past_plan')),
  soreness_post_1to5 int check (soreness_post_1to5 between 1 and 5),
  notes text,
  submitted_at timestamptz not null default now(),
  unique (session_id, phase)
);
create index if not exists idx_workout_checkins_client_date
  on coaching_workout_session_checkins(client_id, submitted_at desc);
alter table coaching_workout_session_checkins enable row level security;
-- ===== source: 20260603210000_workout_templates.sql =====
-- Workout templates: per-session reusable building blocks for the program editor.
--
-- Trainerize-style: a coach picks a template (e.g. "Push day A") and drops it
-- into one day of a multi-week program. Templates carry only a single session
-- worth of exercises with full set schemes; the program editor stitches them
-- together into the program weeks jsonb.
--
-- Two visibility tiers:
--   - is_global=true, coach_id=null      shared library all coaches see
--   - is_global=false, coach_id=<uuid>   coach's private library
--
-- The exercises jsonb shape:
--   [{ exercise_name: string,
--      sets: [{ reps: int|"8-10", rpe: number, rest_sec: int, notes: string }],
--      notes: string }]
--
-- RLS: service-role (edge functions) reads/writes. No direct anon access; the
-- workout-template-list/save functions are the gateways.

create table if not exists coaching_workout_templates (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid references coaching_coaches(id) on delete cascade,
  name text not null,
  category text check (category is null or category in ('push','pull','legs','upper','lower','full_body','conjugate','metcon','accessory','hypertrophy','strength','mobility')),
  est_duration_min int,
  exercises jsonb not null default '[]'::jsonb,
  -- shape: [{exercise_name: string, sets: [{reps: int|"8-10", rpe: number, rest_sec: int, notes: string}], notes: string}]
  tags text[] default '{}',
  is_global boolean not null default false,
  notes text,
  created_at timestamptz not null default now()
);
create index if not exists idx_workout_templates_global on coaching_workout_templates(category) where is_global = true;
create index if not exists idx_workout_templates_coach on coaching_workout_templates(coach_id) where coach_id is not null;
alter table coaching_workout_templates enable row level security;
-- ===== source: 20260603220000_meeting_notes_fireflies_columns.sql =====
-- Fireflies.ai webhook ingest: extend meeting_notes with the columns the
-- meeting-notes-webhook edge function writes.
--
-- meeting_notes already exists (20260601600000_meeting_notes.sql) keyed on
-- booking_id. Fireflies fires per call regardless of whether the call came
-- through Cal.com, so the Fireflies path inserts a notes row that may not
-- have a booking_id at all. We make booking_id nullable, add provenance
-- columns, and dedupe on fireflies_transcript_id so retries idempotent.

alter table coaching_meeting_notes
  add column if not exists source                  text default 'manual',
  add column if not exists fireflies_transcript_id text,
  add column if not exists transcript_url          text,
  add column if not exists raw_summary             jsonb,
  add column if not exists action_items            text[] default '{}'::text[],
  add column if not exists key_topics              text[] default '{}'::text[],
  add column if not exists meeting_kind            text,
  add column if not exists meeting_title           text;
-- Fireflies rows have no booking_id. Original migration declared
-- booking_id NOT NULL with a unique constraint; relax both so the same
-- table can hold both Cal.com-keyed rows and Fireflies-keyed rows.
alter table coaching_meeting_notes
  alter column booking_id drop not null;
-- Unique on fireflies_transcript_id so Fireflies retries upsert cleanly.
-- Partial index, nulls (Cal.com rows) are not constrained.
create unique index if not exists meeting_notes_fireflies_transcript_uniq
  on coaching_meeting_notes (fireflies_transcript_id)
  where fireflies_transcript_id is not null;
-- Fast lookup by source for analytics ("how many calls did Fireflies catch
-- this week vs. how many we logged manually").
create index if not exists meeting_notes_source_idx
  on coaching_meeting_notes (source, created_at desc);
-- ===== source: 20260603230000_intake_deep.sql =====
-- Deep intake expansion. The original intake_responses table captured a thin
-- 6-step quiz (goal, schedule, equipment, body, food, history). The deeper
-- intake captures everything a real coach needs before writing a program:
-- measurements, current lifts, mobility flags, nutrition coaching_habits, sleep,
-- health flags, psychology, comms preferences, consents.
--
-- All new columns are nullable so existing in-flight intakes don't break.
-- Long-form narrative fields are text; structured collections are jsonb.

alter table coaching_intake_responses
  -- Goal depth
  add column if not exists secondary_goals     jsonb,
  add column if not exists goal_weight_lbs     numeric(6,2),
  add column if not exists goal_target_date    date,
  add column if not exists twelve_month_identity text,
  add column if not exists past_attempts_at_goal text,

  -- Body composition deep
  add column if not exists waist_in            numeric(5,2),
  add column if not exists hip_in              numeric(5,2),
  add column if not exists chest_in            numeric(5,2),
  add column if not exists thigh_in            numeric(5,2),
  add column if not exists arm_in              numeric(5,2),

  -- Training history
  add column if not exists years_lifting       smallint,
  add column if not exists years_consistent    smallint,
  add column if not exists one_rm_squat_lbs    numeric(6,1),
  add column if not exists one_rm_bench_lbs    numeric(6,1),
  add column if not exists one_rm_deadlift_lbs numeric(6,1),
  add column if not exists one_rm_ohp_lbs      numeric(6,1),
  add column if not exists training_style_preference text,
  add column if not exists current_split       text,
  add column if not exists cardio_minutes_per_week smallint,
  add column if not exists past_coaching_history text,

  -- Movement screen deep
  add column if not exists pain_aggravators    text,
  add column if not exists mobility_flags      jsonb,
  add column if not exists doctor_cleared      boolean,
  add column if not exists pregnancy_status    text,
  add column if not exists menstrual_tracking_opt_in boolean default false,

  -- Nutrition deep
  add column if not exists eating_pattern      text,
  add column if not exists food_allergies      jsonb,
  add column if not exists cooking_ability     text,
  add column if not exists eating_out_per_week smallint,
  add column if not exists alcohol_drinks_per_week smallint,
  add column if not exists caffeine_mg_per_day smallint,
  add column if not exists water_oz_per_day    smallint,
  add column if not exists supplements         jsonb,
  add column if not exists estimated_daily_calories integer,

  -- Sleep + recovery + lifestyle
  add column if not exists sleep_consistency   text,
  add column if not exists stress_level        smallint,
  add column if not exists stress_sources      text,
  add column if not exists job_activity        text,
  add column if not exists daily_steps_estimate integer,
  add column if not exists recovery_practices  jsonb,

  -- Health flags
  add column if not exists medications         text,
  add column if not exists chronic_conditions  jsonb,

  -- Psychology + program affinity
  add column if not exists coach_voice_preference text,
  add column if not exists quit_triggers       text,
  add column if not exists best_program_experience text,
  add column if not exists worst_program_experience text,

  -- Comms + cadence preferences
  add column if not exists comms_best_time     text,
  add column if not exists voice_notes_welcome boolean default true,
  add column if not exists push_workout_reminders boolean default true,
  add column if not exists push_daily_checkin_reminder boolean default true,
  add column if not exists check_in_cadence_pref text,
  add column if not exists weighin_cadence_pref text,
  add column if not exists measurements_cadence_pref text,
  add column if not exists photos_cadence_pref text,

  -- Consents (legal-adjacent; coaches asked these be explicit at intake)
  add column if not exists consent_18plus      boolean default false,
  add column if not exists consent_doctor_consulted boolean default false,
  add column if not exists consent_coaching_not_medical boolean default false,
  add column if not exists consent_data_use    boolean default false;
-- Helpful indexes for coach-side reads
create index if not exists idx_intake_responses_client_completed
  on coaching_intake_responses (client_id, completed_at desc)
  where client_id is not null;
-- Progress photos table. Storage integration deferred. URL field accepts
-- supabase storage public URLs OR base64 placeholder for week-1 photos.
create table if not exists coaching_intake_photos (
  id           uuid primary key default gen_random_uuid(),
  intake_id    uuid references coaching_intake_responses(id) on delete cascade,
  client_id    uuid references coaching_clients(id) on delete cascade,
  photo_url    text not null,
  angle        text not null check (angle in ('front','side','back','other')),
  taken_at     date,
  created_at   timestamptz not null default now()
);
create index if not exists idx_intake_photos_client_taken
  on coaching_intake_photos (client_id, taken_at desc nulls last);
-- The clients table mirrors a small baseline snapshot for fast read paths.
-- Extend it with goal_target_date so the Today card can show "wedding in
-- 12 weeks" countdown context without joining intake_responses every render.
alter table coaching_clients
  add column if not exists goal_target_date date;
comment on table coaching_intake_photos is 'Optional progress photos collected at intake (week 0). Coach prompts for week 1 + monthly check-ins. Storage backend TBD.';
comment on column coaching_intake_responses.coach_voice_preference is 'cheerleader | drill_sergeant | professor | friend, shapes coach voice-note tone';
comment on column coaching_intake_responses.pregnancy_status is 'none | pregnant | postpartum | breastfeeding, gates programming around constraints';
-- ===== source: 20260604000000_client_auth.sql =====
-- Client email + password auth. Built so test client #1 (Ethan dogfooding) can
-- install the PWA to home screen and sign back in after iOS WebKit nukes the
-- shared-storage context. Also unblocks real clients who want to use the app
-- from multiple devices without juggling client_token URLs.
--
-- Token-based sign-in (?ct=<token>) stays as-is for first-touch onboarding ,
-- the coach sends a link, the SPA stores the token, then prompts the client to
-- set a password so they can re-auth from any device.

alter table coaching_clients
  add column if not exists password_hash text,
  add column if not exists password_set_at timestamptz;
-- Case-insensitive unique on active client email so the login query is
-- deterministic. Soft-deleted / churned clients can keep their stale emails
-- without colliding with a new active client.
create unique index if not exists idx_clients_lower_email_unique
  on coaching_clients (lower(email))
  where status = 'active';
comment on column coaching_clients.password_hash is 'PBKDF2-SHA256, format: pbkdf2:<iter>:<salt_hex>:<derived_hex>';
comment on column coaching_clients.password_set_at is 'Null means client never set a password; SPA shows setup prompt';
-- ===== source: 20260604010000_daily_checkin_merge.sql =====
-- Collapse duplicate daily check-ins (2026-06-04).
--
-- The Today tab was rendering two cards both labeled "Daily check-in":
--   - DailyCheckinCard (canonical, posts to daily_checkins via /log)
--   - QuickVitalsCard (later add, posts to quick_vitals via /quick-vitals-log)
--
-- Merging water_oz + daily_steps from quick_vitals into coaching_daily_checkins so
-- one card captures everything. quick_vitals table + endpoint stay in place
-- so historical data isn't lost; just no longer written to from the SPA.

alter table coaching_daily_checkins
  add column if not exists water_oz smallint,
  add column if not exists daily_steps integer;
-- ===== source: 20260604020000_exercise_swaps.sql =====
-- ============================================================================
-- Panel Loop R1 P0 #9, client-initiated exercise swap requests.
--
-- When a client opens today's workout and taps "swap this exercise" we record
-- a row here so the coach can review the substitution trail in the deep dive,
-- spot programs that aren't landing, and adjust next week. Distinct from the
-- existing `exercise_swaps` dictionary table (which holds the global swap
-- catalogue: barbell row -> dumbbell row etc.). This one is per-client per
-- session.
-- ============================================================================

create table if not exists coaching_exercise_swap_requests (
  id            uuid primary key default gen_random_uuid(),
  client_id     uuid not null references coaching_clients(id) on delete cascade,
  session_id    uuid references coaching_workout_sessions(id) on delete set null,
  day           int,
  original_name text not null,
  new_name      text not null,
  created_at    timestamptz not null default now()
);
create index if not exists idx_exercise_swap_requests_client
  on coaching_exercise_swap_requests(client_id, created_at desc);
create index if not exists idx_exercise_swap_requests_session
  on coaching_exercise_swap_requests(session_id) where session_id is not null;
alter table coaching_exercise_swap_requests enable row level security;
-- Service-role only, same pattern as the rest of the app.

-- ===== source: 20260604030000_voice_notes_client_to_coach.sql =====
-- ============================================================================
-- Panel Loop R1 P0 #1, client → coach voice notes.
--
-- The original coach_voice_notes table was coach-only (broadcast to clients).
-- Panel feedback: clients should be able to send a 30-60s voice note back to
-- their assigned coach (e.g. "shoulder felt off in set 3, here's what I did").
-- Adds the columns the voice-note-send edge function now writes when the
-- request is authenticated with a client token instead of the coach passcode.
--
-- Naming:
--   from_client_id , set when the sender is a client (else null, coach sent)
--   to_coach_id    , set when the recipient is a coach (else null, broadcast)
--   to_client_id   , set when a coach addresses a single client 1:1
-- Existing coach broadcasts continue to use coach_id + audience + recipient_ids.
-- ============================================================================

alter table coaching_coach_voice_notes
  add column if not exists from_client_id uuid references coaching_clients(id) on delete cascade,
  add column if not exists to_coach_id    uuid references coaching_coaches(id) on delete cascade,
  add column if not exists to_client_id   uuid references coaching_clients(id) on delete cascade,
  -- Allow coach_id to be null on client-originated rows (was NOT NULL before).
  alter column coach_id drop not null;
create index if not exists idx_voice_notes_from_client
  on coaching_coach_voice_notes(from_client_id, created_at desc)
  where from_client_id is not null;
create index if not exists idx_voice_notes_to_coach
  on coaching_coach_voice_notes(to_coach_id, created_at desc)
  where to_coach_id is not null;
create index if not exists idx_voice_notes_to_client
  on coaching_coach_voice_notes(to_client_id, created_at desc)
  where to_client_id is not null;
-- ===== source: 20260604040000_meeting_notes_coach_viewed_at.sql =====
-- ============================================================================
-- Panel Loop R2 P0 #1, coach read-state on coaching_meeting_notes.
--
-- The SPA's MeetingNotesChip on Coach Today shows a "new" badge on notes the
-- coach hasn't opened yet. We need a per-coach "viewed_at" timestamp so that
-- badge can clear when the coach actually opens the note panel.
--
-- One note per booking already enforces "one coach can own this row" so a
-- single timestamptz column on the row is enough, no separate join table.
-- ============================================================================

alter table coaching_meeting_notes
  add column if not exists coach_viewed_at timestamptz;
-- Partial index for the unread-count read path the dashboard uses every load.
create index if not exists idx_meeting_notes_coach_unread
  on coaching_meeting_notes(coach_id, created_at desc)
  where coach_viewed_at is null;
-- ===== source: 20260604050000_voice_notes_reply_to.sql =====
-- ============================================================================
-- Panel Loop R2 P1, client voice notes can quote a coach voice note.
--
-- The SPA reply UI lets a client thread a voice note off the coach voice
-- note they're responding to. Server was silently dropping the field on
-- handleClientSend, so the reply threading was lost on the coach side.
-- Adds an optional self-FK so the coach surface can render the
-- "in reply to: <preview>" header above the inbound note.
-- ============================================================================

alter table coaching_coach_voice_notes
  add column if not exists reply_to_voice_note_id uuid references coaching_coach_voice_notes(id) on delete set null;
create index if not exists idx_voice_notes_reply_to
  on coaching_coach_voice_notes(reply_to_voice_note_id)
  where reply_to_voice_note_id is not null;
-- ===== source: 20260604060000_push_subscriptions_coach.sql =====
-- Panel Loop R3 P0: coaching_push_subscriptions.coach_id so coach push fan-out works.
--
-- voice-note-send/handleClientSend filters push_subscriptions by coach_id to
-- send a buzz to the coach when a client replies with a voice note. The
-- column didn't exist; the filter silently returned zero rows and the push
-- never fired (in-app notification still landed via notifications insert).
--
-- Adds coach_id + composite index for the fan-out query.

alter table coaching_push_subscriptions
  add column if not exists coach_id uuid references coaching_coaches(id) on delete cascade;
create index if not exists idx_push_subscriptions_coach_active
  on coaching_push_subscriptions (coach_id)
  where coach_id is not null and failed_at is null;
-- ===== source: 20260604070000_program_generation_schedule.sql =====
-- Program-generation schedule (3-hour delay).
--
-- intake-quiz used to call program-generate synchronously the moment the
-- client finished the quiz. That made the program drop instantly into the
-- app, which (a) felt cheap to the client ("oh, this is just a robot") and
-- (b) skipped the coach review window. We now stage the generation for
-- ~3 hours after intake completion and let a tick function pick it up.
--
-- New columns on coaching_clients:
--   program_generation_scheduled_at , when the tick should fire
--   program_generation_state        , none | scheduled | generating |
--                                       applied | failed
--
-- The partial index keeps the tick query cheap even as the clients table
-- grows: we only ever query rows in the 'scheduled' state with a due
-- timestamp, so the index covers just those.
--
-- Also adds coaching_intake_responses.requested_start_date so the SPA can let the
-- client pick the Monday their program should kick off. The tick function
-- applies it when creating the client_cycle (used as cycle start_date,
-- falling back to today if null or in the past).

alter table coaching_clients
  add column if not exists program_generation_scheduled_at timestamptz,
  add column if not exists program_generation_state text default 'none'
    check (program_generation_state in ('none', 'scheduled', 'generating', 'applied', 'failed'));
-- Partial index: only rows the tick will actually scan.
create index if not exists idx_clients_program_generation_due
  on coaching_clients (program_generation_scheduled_at, program_generation_state)
  where program_generation_state = 'scheduled';
-- requested_start_date on the intake row. Date type (not timestamptz) because
-- the SPA collects a calendar day; the tick rounds-to/snaps-to-Monday in app
-- code when building the cycle.
alter table coaching_intake_responses
  add column if not exists requested_start_date date;
comment on column coaching_clients.program_generation_scheduled_at is
  'Fix A: when program-generate-tick should fire program-generate for this client (set ~3h after intake completes).';
comment on column coaching_clients.program_generation_state is
  'Fix A: lifecycle of the scheduled program generation. none → scheduled → generating → applied|failed.';
comment on column coaching_intake_responses.requested_start_date is
  'Fix B: the date the client asked for their program to start. Applied by program-generate-tick when creating the client_cycle.';
create extension if not exists pg_net;
-- ===== source: 20260604090000_weekly_plans.sql =====
-- Weekly planning quiz (Fix C).
--
-- A short Sunday-night form where the client tells the coach what their
-- next week looks like, which days they can't train, which days have a
-- diet constraint (work travel / wedding / event), and any free-text notes.
-- The coach surface lights up an "incoming_weekly_plans" feed so they can
-- adjust programming before the week kicks off.
--
-- One row per (client_id, week_start). Upsert semantics so a client can
-- revise their plan during the week if something changes.

create table if not exists coaching_weekly_plans (
  id                         uuid primary key default gen_random_uuid(),
  client_id                  uuid not null references coaching_clients(id) on delete cascade,
  week_start                 date not null,
  -- JSON arrays of weekday names ('mon','tue',...) the client flagged.
  -- Keeping these as jsonb (not text[]) so the SPA can store richer shapes
  -- later, e.g. {day:'wed', reason:'travel'}, without a schema change.
  days_unavailable_training  jsonb not null default '[]'::jsonb,
  days_diet_constraint       jsonb not null default '[]'::jsonb,
  diet_notes                 text,
  week_notes                 text,
  created_at                 timestamptz not null default now(),
  updated_at                 timestamptz not null default now(),
  unique (client_id, week_start)
);
create index if not exists idx_weekly_plans_client_week
  on coaching_weekly_plans (client_id, week_start desc);
-- Touch updated_at on upsert so the coach surface can sort by most-recent.
create or replace function weekly_plans_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists trg_weekly_plans_touch on coaching_weekly_plans;
create trigger trg_weekly_plans_touch
  before update on coaching_weekly_plans
  for each row execute function weekly_plans_touch_updated_at();
alter table coaching_weekly_plans enable row level security;
-- Service-role writes/reads it. Clients hit it via the
-- weekly-plan-submit edge function (which uses service role under the hood
-- and the client token to authorize). No anon-role access by design, there
-- is no PostgREST surface for this table.
drop policy if exists weekly_plans_service_all on coaching_weekly_plans;
create policy weekly_plans_service_all
  on coaching_weekly_plans
  for all
  to service_role
  using (true)
  with check (true);
comment on table coaching_weekly_plans is
  'Fix C: client weekly planning quiz, days unavailable to train, days with diet constraints, free-text notes. One row per (client_id, week_start).';
-- ===== source: 20260604100000_intake_unavailable_days.sql =====
-- Default unavailable training days captured at intake. Per-week overrides
-- live in coaching_weekly_plans.days_unavailable_training. This is the baseline the
-- program-generate uses when laying out the 4-week cycle.

alter table coaching_intake_responses
  add column if not exists unavailable_training_days jsonb;
comment on column coaching_intake_responses.unavailable_training_days is 'Default weekday strings the client cannot train. ["mon","sun"] etc.';
-- ===== source: 20260604110000_coach_philosophy.sql =====
-- Coach philosophy ingestion pipeline.
--
-- coach_content_items: every IG/TikTok post ingested for a coach. Caption +
-- transcript + metadata. Sources can be ig, tiktok, youtube, podcast,
-- manual. external_id is the platform-native post id so we can de-dupe.
--
-- coach_philosophy_rules: extracted rules with weights. The extractor reads
-- all coach_content_items for a coach and produces weighted rules. Weight
-- comes from recurrence (the more they say it, the higher the weight) plus
-- a confidence score the extractor assigns. The rules feed program-generate
-- + nutrition-generate as the coach-specific system prompt block.

create table if not exists coaching_coach_content_items (
  id            uuid primary key default gen_random_uuid(),
  coach_id      uuid not null references coaching_coaches(id) on delete cascade,
  source        text not null check (source in ('ig','tiktok','youtube','podcast','manual','other')),
  external_id   text,
  post_url      text,
  posted_at     timestamptz,
  caption       text,
  transcript    text,
  duration_sec  integer,
  view_count    integer,
  like_count    integer,
  hashtags      jsonb,
  raw_metadata  jsonb,
  ingest_status text not null default 'transcribed' check (ingest_status in ('queued','transcribing','transcribed','extracted','failed')),
  ingest_error  text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (coach_id, source, external_id)
);
create index if not exists idx_coach_content_coach
  on coaching_coach_content_items (coach_id, posted_at desc nulls last);
create index if not exists idx_coach_content_status
  on coaching_coach_content_items (ingest_status) where ingest_status in ('queued','transcribing','failed');
create table if not exists coaching_coach_philosophy_rules (
  id            uuid primary key default gen_random_uuid(),
  coach_id      uuid not null references coaching_coaches(id) on delete cascade,
  category      text not null check (category in (
    'frequency','split','volume','intensity','exercise_pref',
    'exercise_avoid','tempo','progression','rest','warmup',
    'cardio','nutrition','recovery','psychology','voice','other'
  )),
  rule_text     text not null,
  weight        smallint not null default 1 check (weight between 1 and 10),
  source_count  smallint not null default 0,
  evidence_ids  uuid[],
  confidence    numeric(3,2) default 0.50,
  last_extracted_at timestamptz,
  active        boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists idx_coach_philosophy_active
  on coaching_coach_philosophy_rules (coach_id, weight desc) where active = true;
create index if not exists idx_coach_philosophy_category
  on coaching_coach_philosophy_rules (coach_id, category, weight desc) where active = true;
-- updated_at triggers
do $$ begin
  if not exists (select 1 from pg_proc where proname = 'set_updated_at') then
    create function set_updated_at() returns trigger as $fn$
      begin new.updated_at = now(); return new; end;
    $fn$ language plpgsql;
  end if;
end $$;
drop trigger if exists trg_coach_content_updated_at on coaching_coach_content_items;
create trigger trg_coach_content_updated_at
  before update on coaching_coach_content_items
  for each row execute function set_updated_at();
drop trigger if exists trg_coach_philosophy_updated_at on coaching_coach_philosophy_rules;
create trigger trg_coach_philosophy_updated_at
  before update on coaching_coach_philosophy_rules
  for each row execute function set_updated_at();
alter table coaching_coach_content_items enable row level security;
alter table coaching_coach_philosophy_rules enable row level security;
comment on table coaching_coach_content_items is 'Ingested IG/TikTok/etc posts per coach. Transcript + caption + metadata.';
comment on table coaching_coach_philosophy_rules is 'Weighted rules extracted from coaching_coach_content_items. Feeds program-generate system prompt.';
comment on column coaching_coach_philosophy_rules.weight is '1-10. 1=mentioned once, 10=core philosophy mentioned 50+ times.';
-- Index on lowercase name for fast substring search
create index if not exists idx_foods_name_lower on coaching_foods (lower(name));
create index if not exists idx_foods_brand_lower on coaching_foods (lower(brand)) where brand is not null;
-- 2) Unique constraint so ON CONFLICT works going forward.
create unique index if not exists uniq_foods_name_brand
  on coaching_foods (lower(name), coalesce(brand, ''));
-- ===== source: 20260605130000_food_search_smarter.sql =====
-- Improve food_search_tsv ranking so a query like "broccoli" surfaces the
-- bare "Broccoli" row above "Panera broccoli cheddar soup". The previous
-- ts_rank-only ordering buried staples behind branded prepared coaching_foods.
--
-- New ranking, in order:
--   1. exact (case-insensitive) name match
--   2. name STARTS WITH query (still case-insensitive)
--   3. tsvector relevance (English)
--   4. verified curated wins over user_submitted
--   5. shorter name wins (proxy for "simpler/bare form")
--   6. alphabetical for stable ordering

create or replace function public.food_search_tsv(p_query text, p_limit integer default 20)
returns setof coaching_foods
language sql
stable
as $$
  with q as (
    select trim(p_query) as raw,
           lower(trim(p_query)) as lower_raw
  ),
  matched as (
    select f.*,
      case when lower(f.name) = (select lower_raw from q) then 0 else 1 end as exact_rank,
      case when lower(f.name) like (select lower_raw from q) || '%' then 0 else 1 end as prefix_rank,
      ts_rank(
        to_tsvector('english', f.name || ' ' || coalesce(f.brand, '')),
        plainto_tsquery('english', (select raw from q))
      ) as tsv_rank
    from coaching_foods f
    where
      -- Match via tsvector OR direct ilike. ilike catches "Broccoli"
      -- when tsvector's stemming might not, and is cheap with the
      -- idx_foods_name_lower index.
      to_tsvector('english', f.name || ' ' || coalesce(f.brand, '')) @@ plainto_tsquery('english', (select raw from q))
      or lower(f.name) like '%' || (select lower_raw from q) || '%'
      or (f.brand is not null and lower(f.brand) like '%' || (select lower_raw from q) || '%')
  )
  select id, upc, name, brand, serving_size_g, serving_size_label,
         kcal_per_serving, protein_g, carbs_g, fat_g, fiber_g,
         source, verified, created_at
  from matched
  order by
    exact_rank asc,
    prefix_rank asc,
    tsv_rank desc,
    (case when verified then 0 else 1 end) asc,
    length(name) asc,
    name asc
  limit p_limit;
$$;
-- ===== source: 20260605140000_checkin_split_morning_nightly.sql =====
-- Split the daily check-in into Morning + Nightly. Same `daily_checkins`
-- row per (client_id, date); two timestamps mark which phase has been
-- submitted.
--
-- Rationale: rating sleep + your whole day in one form at one point in
-- the day is confusing. Morning captures waking state (sleep, mood,
-- energy on wake, soreness). Nightly captures the day's results
-- (workout, nutrition, stress, day-tags, water, steps, notes).
--
-- workout_completed was previously required by the log edge function but
-- is nullable at the DB level. After this migration the log function will
-- require it only on nightly submits.

alter table coaching_daily_checkins
  add column if not exists morning_completed_at timestamptz,
  add column if not exists nightly_completed_at timestamptz;
create index if not exists idx_daily_checkins_morning_completed
  on coaching_daily_checkins (client_id, morning_completed_at desc)
  where morning_completed_at is not null;
create index if not exists idx_daily_checkins_nightly_completed
  on coaching_daily_checkins (client_id, nightly_completed_at desc)
  where nightly_completed_at is not null;
-- ===== source: 20260605150000_pr_goals.sql =====
-- PR goals: client-set future targets that show on the calendar.
-- A goal is "I want to hit a 225 bench by July 4". Once the lift is logged
-- at or above the target, the goal flips to achieved_at and renders as a
-- celebration on that date.

create table if not exists coaching_pr_goals (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references coaching_clients(id) on delete cascade,
  exercise_name text not null,
  target_weight_lbs numeric(6,1),
  target_reps integer,
  -- Either weight, reps, or both define the goal. At least one must be set.
  target_date date not null,
  notes text,
  achieved_at timestamptz,
  achieved_weight_lbs numeric(6,1),
  achieved_reps integer,
  created_at timestamptz not null default now(),
  constraint pr_goals_target_check check (
    target_weight_lbs is not null or target_reps is not null
  )
);
create index if not exists idx_pr_goals_client_date on coaching_pr_goals (client_id, target_date);
create index if not exists idx_pr_goals_active on coaching_pr_goals (client_id, target_date)
  where achieved_at is null;
-- Comment for the next dev.
comment on table coaching_pr_goals is
  'Client-set PR targets surfaced on the Calendar overview. Flip to achieved when matched by a set_log row that meets or beats the target.';
-- ===== source: 20260605170000_program_generation_state_awaiting.sql =====
-- Add 'awaiting_first_call' to the program_generation_state enum-via-check.
-- This is the state a one_on_one client sits in between intake submit and
-- the coach hand-building the program on the discovery call. No tick will
-- pick it up. The coach triggers program-generate manually when the call
-- wraps (see coach-side action).

alter table coaching_clients
  drop constraint if exists clients_program_generation_state_check;
alter table coaching_clients
  add constraint clients_program_generation_state_check
  check (program_generation_state in (
    'none',
    'scheduled',
    'generating',
    'applied',
    'failed',
    'awaiting_first_call'
  ));
-- ===== source: 20260605200000_pivot_jacob_only_group_only.sql =====
-- 2026-06-05 PIVOT: licensing model, Jacob solo, Group tier only.
--
-- Friday call landed on a different deal shape than the equity / two-coach
-- partnership we'd been planning around. Now: Ethan owns + operates the
-- platform, Jacob (and his org) owns the coaching business, Ethan takes a
-- percentage of gross revenue. No one-on-one. No Nuno. Single Group tier.
--
-- This migration:
--   1. Backfills coaching_clients.tier='one_on_one' to 'group' (1 row, Ethan's
--      1-on-1 test account). Resets any awaiting_first_call program state
--      to 'none' so the new (free,group) check constraint accepts it.
--   2. Backfills coaching_leads.tier_interest='one_on_one' to 'group' so the
--      historical funnel data survives the constraint change.
--   3. Drops the one-on-one capacity / pricing / Cal.com columns from the
--      coaches table.
--   4. Alters check constraints on:
--        coaching_clients.tier                      -> ('free','group')
--        coaching_clients.program_generation_state  -> drops 'awaiting_first_call'
--        coaching_bookings.kind                     -> ('group_call') only
--   5. Deletes Nuno's coach row. Cascades to voice_calibration +
--      coach_philosophy_rules + any clients still attached to him.
--      Nuno's 67 active (332 total) philosophy rules were archived to
--      _archived/nuno_philosophy_rules_2026-06-05.json before this
--      migration ran. Schema stays multi-coach so future licensees can
--      plug in by inserting a new coaches row + ingesting their content.
--
-- Companion changes in this same commit:
--   - SPA defines BRAND_NAME and JACOB_COACH_ID constants
--   - Edge functions strip 1-on-1 routing + hand-built program branches
--   - Demo data + Friday meeting collateral archived to .old/
--   - welcome-nuno.vercel.app taken offline

begin;
-- 3. Drop coaches one-on-one columns
alter table coaching_coaches
  drop column if exists one_on_one_capacity,
  drop column if exists is_accepting_one_on_one,
  drop column if exists cal_com_one_on_one_url,
  drop column if exists cal_com_discovery_url,
  drop column if exists one_on_one_price_cents;
-- 4a. Tighten coaching_clients.tier check
alter table coaching_clients drop constraint if exists clients_tier_check;
alter table coaching_clients add constraint clients_tier_check
  check (tier in ('free','group'));
-- 4b. Drop awaiting_first_call from program_generation_state
alter table coaching_clients drop constraint if exists clients_program_generation_state_check;
alter table coaching_clients add constraint clients_program_generation_state_check
  check (program_generation_state in (
    'none','scheduled','generating','applied','failed'
  ));
-- 4c. Tighten coaching_bookings.kind to group_call only (table is currently empty
--     so no backfill needed; if a row had a one_on_one / discovery kind
--     this would error, intentional)
alter table coaching_bookings drop constraint if exists bookings_kind_check;
alter table coaching_bookings add constraint bookings_kind_check
  check (kind in ('group_call'));
commit;
-- ===== source: 20260605210000_coach_meta_post_pivot.sql =====
-- 2026-06-05 post-pivot: add coach meta columns the SettingsPanel writes.
-- BrandCard, GroupCallCard, ContactLinksCard need real columns to persist into.
-- Without these, set-coach-meta would have nothing to UPDATE and the SPA cards
-- would fake-save (the exact regression we just shipped a fix for).

alter table coaching_coaches
  add column if not exists brand_name text,
  add column if not exists cal_com_group_call_url text,
  add column if not exists manychat_link text,
  add column if not exists fireflies_webhook_url text;
comment on column coaching_coaches.brand_name is
  'Display brand name override. Falls back to the SPA BRAND_NAME constant when null.';
comment on column coaching_coaches.cal_com_group_call_url is
  'Cal.com URL for the weekly recurring group call. Replaces the dropped cal_com_discovery_url + cal_com_one_on_one_url.';
comment on column coaching_coaches.manychat_link is
  'Coach ManyChat instance URL or onboarding link. Surfaced in coach Settings only.';
comment on column coaching_coaches.fireflies_webhook_url is
  'Fireflies webhook URL for meeting-notes intake. Surfaced in coach Settings only.';
-- Sanity comment columns to reflect the new shared default.
comment on column coaching_coaches.brand_name is
  'Display brand name override. Default for the active pair is "Jacob and Nuno"; coaches can change it from the Settings panel.';
-- ===== source: 20260606140000_macro_stalled_refeed_decision.sql =====
-- 2026-06-06 R10 fix: extend coaching_macro_adjustments.decision CHECK to allow
-- the stalled_refeed value introduced by R9's macro-engine plateau response.
--
-- Without this, the engine flips changeKind to 'stalled_refeed' for a cutter
-- on a 3rd consecutive cut, but the audit row insert fails the CHECK silently
-- (insertAdjustmentRow returns null on error). Net effect: the refeed math
-- applies to client_macros but no macro_adjustments row is written, so the
-- next week's lastTwo lookup still sees two 'cut_macros' decisions and the
-- engine permanently re-triggers refeed instead of resuming the cut.

alter table coaching_macro_adjustments
  drop constraint if exists macro_adjustments_decision_check;
alter table coaching_macro_adjustments
  add constraint macro_adjustments_decision_check
  check (decision in (
    'cut_macros',
    'raise_macros',
    'hold',
    'insufficient_data',
    'low_adherence_flag_only',
    'stalled_refeed'
  ));
-- ===== source: 20260608120000_coach_stripe_checkout_url.sql =====
-- Move STRIPE_GROUP_CHECKOUT_URL out of the SPA bundle into a coach-editable column.
-- Today coaches need a developer redeploy to swap the Stripe URL; that is days of
-- conversion lost per paste. This column lets coaches paste a live Stripe Payment
-- Link from Settings without any code change.

alter table coaching_coaches
  add column if not exists stripe_group_checkout_url text;
comment on column coaching_coaches.stripe_group_checkout_url is
  'Live Stripe Payment Link for the Group Training tier. Coaches paste this from Settings. When NULL/empty, the SPA shows the StartCheckoutModal waitlist flow instead of routing to Stripe.';
-- Backfill: no-op. Column starts null for everyone, including Jacob and Nuno,
-- until they paste a live URL from their Stripe dashboard.

-- ===== source: 20260608225000_coach_program_constraints.sql =====
-- 2026-06-08: per-client coach-supplied program constraints
--
-- Lets a coach write durable instructions that program-generate respects on
-- every future auto-cycle. Example: "client doesn't have a squat rack, sub
-- to hex bar deadlift", "no overhead pressing until shoulder cleared",
-- "client prefers full-body 3x over upper/lower 4x".
--
-- Stored as a single text column on coaching_clients so it persists across program
-- cycles (per-program-row would die on the next regenerate). Coach edits via
-- the new ClientProgramEditor textarea; program-generate reads it from the
-- client snapshot and injects it into the system prompt as binding
-- coach-supplied constraints.

alter table public.coaching_clients
  add column if not exists coach_program_constraints text default null;
comment on column public.coaching_clients.coach_program_constraints is
  'Free-text coach-supplied constraints that program-generate must respect on every future auto-cycle (e.g., equipment limits, injuries, exercise preferences). Edited via the per-client ClientProgramEditor.';
-- ===== source: 20260609100000_multi_tier_schema.sql =====
-- Multi-tier launch: expand tier enum + per-client tier metadata + per-tier coach Stripe URLs.
-- This migration is PARKED. Apply only when the multi-tier launch ships per HOW_TO_SHIP.md.

-- ============================================================
-- 1. Expand coaching_clients.tier check constraint
-- ============================================================
-- Old: ('free', 'group')
-- New: ('free', 'app', 'app_calls', 'solo', 'solo_calls', 'group')
ALTER TABLE coaching_clients DROP CONSTRAINT IF EXISTS clients_tier_check;
ALTER TABLE coaching_clients ADD CONSTRAINT clients_tier_check
  CHECK (tier IN ('free', 'app', 'app_calls', 'solo', 'solo_calls', 'group'));
-- ============================================================
-- 2. New per-client tier metadata columns
-- ============================================================
ALTER TABLE coaching_clients
  ADD COLUMN IF NOT EXISTS archetype_id text,
  ADD COLUMN IF NOT EXISTS billing_cycle text NOT NULL DEFAULT 'monthly'
    CHECK (billing_cycle IN ('monthly', 'annual')),
  ADD COLUMN IF NOT EXISTS paused_until timestamptz,
  ADD COLUMN IF NOT EXISTS pause_resumes_at timestamptz,
  ADD COLUMN IF NOT EXISTS tier_changed_at timestamptz;
COMMENT ON COLUMN coaching_clients.archetype_id IS
  'Archetype slug (e.g. lean_build, desk_cut). Routes Group clients into the right starting template. NULL for non-Group tiers.';
COMMENT ON COLUMN coaching_clients.billing_cycle IS
  'monthly = standard billing. annual = paid yearly with 20 percent discount.';
COMMENT ON COLUMN coaching_clients.paused_until IS
  'If non-null, subscription is paused and the app surfaces a Resume CTA. Webhook from subscription-pause sets this.';
CREATE INDEX IF NOT EXISTS idx_clients_archetype ON coaching_clients(archetype_id) WHERE archetype_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_clients_paused ON coaching_clients(paused_until) WHERE paused_until IS NOT NULL;
-- ============================================================
-- 3. Per-tier Stripe Payment Link URLs on coaching_coaches
-- ============================================================
-- Each coach (or joint coach entity) stores 5 Payment Link URLs, one per paid tier.
-- coaching_coaches.stripe_group_checkout_url already exists from prior migration; kept for backward compat.
ALTER TABLE coaching_coaches
  ADD COLUMN IF NOT EXISTS stripe_app_url text,
  ADD COLUMN IF NOT EXISTS stripe_app_calls_url text,
  ADD COLUMN IF NOT EXISTS stripe_solo_url text,
  ADD COLUMN IF NOT EXISTS stripe_solo_calls_url text,
  ADD COLUMN IF NOT EXISTS stripe_group_url text;
COMMENT ON COLUMN coaching_coaches.stripe_app_url IS
  'Stripe Payment Link for the $25 App tier. Both monthly + annual price tiers configured inside the Payment Link.';
COMMENT ON COLUMN coaching_coaches.stripe_app_calls_url IS
  'Stripe Payment Link for the $50 App + Calls tier.';
COMMENT ON COLUMN coaching_coaches.stripe_solo_url IS
  'Stripe Payment Link for the $50 Solo Training tier.';
COMMENT ON COLUMN coaching_coaches.stripe_solo_calls_url IS
  'Stripe Payment Link for the $75 Solo + Calls tier.';
COMMENT ON COLUMN coaching_coaches.stripe_group_url IS
  'Stripe Payment Link for the $100 Group Training tier. Duplicate of stripe_group_checkout_url for the new tier surface; legacy column stays for backward compat.';
-- ===== source: 20260609100100_archetype_templates.sql =====
-- Archetype templates: 8 starting program shapes that Group clients are routed into.
-- Coaches author each template once, then per-client adaptation happens via program-generate.
-- This migration is PARKED. Apply only when the multi-tier launch ships per HOW_TO_SHIP.md.

CREATE TABLE IF NOT EXISTS coaching_archetype_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  coach_id uuid NOT NULL REFERENCES coaching_coaches(id) ON DELETE CASCADE,
  slug text NOT NULL,
  name text NOT NULL,
  profile_text text NOT NULL,
  typical_shape text NOT NULL,
  weeks jsonb NOT NULL DEFAULT '[]'::jsonb,
  default_days_per_week int,
  default_setting text CHECK (default_setting IN ('gym', 'home', 'minimal_equipment', 'mixed')),
  safety_overrides text[] DEFAULT ARRAY[]::text[],
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (coach_id, slug)
);
COMMENT ON TABLE coaching_archetype_templates IS
  'One template per archetype (lean_build, desk_cut, etc) per coach. The starting program block that the adaptive engine then personalizes per client.';
COMMENT ON COLUMN coaching_archetype_templates.slug IS
  'Stable identifier: lean_build, desk_cut, postpartum_return, mid_30s_reclaim, lower_body_focus, maintenance_lifter, back_friendly, athletic_crossover.';
COMMENT ON COLUMN coaching_archetype_templates.weeks IS
  'The program JSON in the same shape as coaching_clients.active_program.weeks. Adaptive engine takes this as the starting point.';
COMMENT ON COLUMN coaching_archetype_templates.safety_overrides IS
  'Keywords like postpartum, low_back, knee. Triggers safety-lint substitutions in program-generate when matched.';
CREATE INDEX IF NOT EXISTS idx_archetype_templates_coach ON coaching_archetype_templates(coach_id);
CREATE INDEX IF NOT EXISTS idx_archetype_templates_slug ON coaching_archetype_templates(slug);
CREATE INDEX IF NOT EXISTS idx_archetype_templates_active ON coaching_archetype_templates(coach_id, is_active) WHERE is_active = true;
-- ===== source: 20260609100200_program_drops.sql =====
-- Program drops: monthly programs that Solo Training subscribers can pick from.
-- Each month Jacob and Nuno publish 4-5 programs: personal blocks + curated archive picks.
-- This migration is PARKED. Apply only when the multi-tier launch ships per HOW_TO_SHIP.md.

CREATE TABLE IF NOT EXISTS coaching_program_drops (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  coach_id uuid NOT NULL REFERENCES coaching_coaches(id) ON DELETE CASCADE,
  drop_month date NOT NULL,  -- e.g. 2026-07-01 means "July 2026 drop"
  kind text NOT NULL CHECK (kind IN ('personal', 'curated')),
  name text NOT NULL,
  short_description text,
  archetype_tags text[] DEFAULT ARRAY[]::text[],
  weeks jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE coaching_program_drops IS
  'Monthly programs published for Solo Training subscribers. Personal blocks (what the coach is doing themselves this month) + curated archive picks.';
COMMENT ON COLUMN coaching_program_drops.drop_month IS
  'First day of the month this program drops in. Solo clients can pick from any month, latest by default.';
COMMENT ON COLUMN coaching_program_drops.kind IS
  'personal = coach is training this themselves this month. curated = archive pick selected for this month.';
COMMENT ON COLUMN coaching_program_drops.archetype_tags IS
  'Tags like lean_build, cut, postpartum. Lets Solo clients filter to programs that match their goals.';
CREATE INDEX IF NOT EXISTS idx_program_drops_coach ON coaching_program_drops(coach_id);
CREATE INDEX IF NOT EXISTS idx_program_drops_month ON coaching_program_drops(drop_month DESC);
CREATE INDEX IF NOT EXISTS idx_program_drops_active ON coaching_program_drops(coach_id, drop_month DESC) WHERE is_active = true;
-- Solo clients pick a program drop and it becomes their active_program.
-- We track which drop a client is running for "back-catalog" UI on Solo.
ALTER TABLE coaching_clients
  ADD COLUMN IF NOT EXISTS active_program_drop_id uuid REFERENCES coaching_program_drops(id) ON DELETE SET NULL;
COMMENT ON COLUMN coaching_clients.active_program_drop_id IS
  'For Solo tier: which program_drop the client picked. NULL for Group (custom-authored) and Free/App (no program).';
CREATE INDEX IF NOT EXISTS idx_clients_active_drop ON coaching_clients(active_program_drop_id) WHERE active_program_drop_id IS NOT NULL;
-- ===== source: 20260609100300_weekly_review_flags.sql =====
-- Weekly review flags: which Group clients need coach eyes this week.
-- Populated Sunday night by weekly-flag-engine cron. Drives the "Needs your eyes" section in WeeklyReviewQueue.
-- This migration is PARKED. Apply only when the multi-tier launch ships per HOW_TO_SHIP.md.

CREATE TABLE IF NOT EXISTS coaching_weekly_review_flags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES coaching_clients(id) ON DELETE CASCADE,
  week_start_date date NOT NULL,
  flag_kind text NOT NULL CHECK (flag_kind IN (
    'rpe_drift',          -- avg RPE crept up >1.5 over baseline last 2 weeks
    'adherence',          -- missed 2+ workouts last week
    'injury',             -- new injury reported in check-ins
    'equipment_change',   -- no gym this week, traveling, home only
    'plateau',            -- no load progression 2+ consecutive weeks
    'quiz_stale',         -- pre-week quiz: program is getting tedious / something off
    'quiz_quitting',      -- pre-week quiz: considering pausing or quitting
    'quiz_want_more',     -- pre-week quiz: want more from the coaches
    'manual_ask'          -- client clicked "ask the coaches about this week"
  )),
  flag_reason text,
  severity int NOT NULL DEFAULT 1 CHECK (severity BETWEEN 1 AND 3),  -- 1=soft, 2=normal, 3=urgent
  metadata jsonb DEFAULT '{}'::jsonb,
  resolved_at timestamptz,
  resolved_by_coach text,
  resolution_action text,  -- 'approved', 'edited', 're_programmed', 'voice_note_sent', 'dismissed'
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (client_id, week_start_date, flag_kind)
);
COMMENT ON TABLE coaching_weekly_review_flags IS
  'One row per (client, week, flag_kind). Unresolved rows surface in the coach Monday queue. Resolved rows persist for trend analysis.';
COMMENT ON COLUMN coaching_weekly_review_flags.flag_kind IS
  'Hard flag categories from the proposal: rpe_drift, adherence, injury, equipment_change, plateau, quiz_stale, quiz_quitting, quiz_want_more, manual_ask.';
COMMENT ON COLUMN coaching_weekly_review_flags.severity IS
  '1=soft (coach may skip). 2=normal (should review). 3=urgent (injury, quitting signal). Sort order in queue.';
CREATE INDEX IF NOT EXISTS idx_flags_unresolved ON coaching_weekly_review_flags(week_start_date DESC, severity DESC)
  WHERE resolved_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_flags_client ON coaching_weekly_review_flags(client_id, week_start_date DESC);
-- Track which weeks have completed flag engine processing
CREATE TABLE IF NOT EXISTS coaching_flag_engine_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  week_start_date date NOT NULL UNIQUE,
  clients_processed int NOT NULL DEFAULT 0,
  flags_created int NOT NULL DEFAULT 0,
  duration_ms int,
  errors jsonb DEFAULT '[]'::jsonb,
  ran_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE coaching_flag_engine_runs IS
  'Audit log for the weekly-flag-engine cron. One row per week run.';
-- ===== source: 20260609100400_subscription_pauses.sql =====
-- Subscription pauses: customers can pause 1, 2, or 3 months instead of canceling.
-- This migration is PARKED. Apply only when the multi-tier launch ships per HOW_TO_SHIP.md.

CREATE TABLE IF NOT EXISTS coaching_subscription_pauses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES coaching_clients(id) ON DELETE CASCADE,
  paused_at timestamptz NOT NULL DEFAULT now(),
  resumes_at timestamptz NOT NULL,
  months_paused int NOT NULL CHECK (months_paused BETWEEN 1 AND 3),
  reason text,
  resumed_early_at timestamptz,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'resumed', 'expired', 'canceled')),
  stripe_pause_collection_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE coaching_subscription_pauses IS
  'Pause-vs-cancel mechanic. Customer requests 1-3mo pause. Stripe pauses billing. App surfaces pause banner. Data + community + wins all preserved. On resumes_at, cron flips status to expired and bills resume.';
COMMENT ON COLUMN coaching_subscription_pauses.stripe_pause_collection_id IS
  'Stripe subscription pause_collection behavior reference. Set when Stripe API is called.';
COMMENT ON COLUMN coaching_subscription_pauses.resumed_early_at IS
  'If customer manually resumes before resumes_at, timestamp captured here.';
CREATE INDEX IF NOT EXISTS idx_pauses_client ON coaching_subscription_pauses(client_id, paused_at DESC);
CREATE INDEX IF NOT EXISTS idx_pauses_active ON coaching_subscription_pauses(resumes_at) WHERE status = 'active';
-- Audit log for pause cron (the daily job that flips expired pauses back to active billing)
CREATE TABLE IF NOT EXISTS coaching_pause_resume_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ran_at timestamptz NOT NULL DEFAULT now(),
  pauses_resumed int NOT NULL DEFAULT 0,
  errors jsonb DEFAULT '[]'::jsonb
);
-- ===== source: 20260609110000_tier_admin_schema.sql =====
-- Admin schema for the multi-tier launch:
--   tier_configs: per-coach editable tier definitions (name, prices, position)
--   tier_features: master catalog of feature keys + customer-facing labels
--   tier_feature_assignments: per-coach per-tier inclusion of features
--
-- Coaches own these rows and can edit through the admin UI.
-- TIER_DEFINITIONS in app/index.html is the FALLBACK; DB is the source of truth.
--
-- Apply only when multi-tier launch ships per HOW_TO_SHIP.md.

CREATE TABLE IF NOT EXISTS coaching_tier_configs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  coach_id uuid NOT NULL REFERENCES coaching_coaches(id) ON DELETE CASCADE,
  tier_slug text NOT NULL CHECK (tier_slug IN ('free','app','app_calls','solo','solo_calls','group')),
  label text NOT NULL,
  short_position text,
  price_monthly_cents integer NOT NULL DEFAULT 0 CHECK (price_monthly_cents >= 0),
  price_annual_cents integer NOT NULL DEFAULT 0 CHECK (price_annual_cents >= 0),
  is_visible boolean NOT NULL DEFAULT true,
  display_order integer NOT NULL DEFAULT 0,
  highlight boolean NOT NULL DEFAULT false,
  cta_text text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (coach_id, tier_slug)
);
COMMENT ON TABLE coaching_tier_configs IS
  'Per-coach editable tier definitions. Coach admin UI writes here, public pricing page reads from here.';
COMMENT ON COLUMN coaching_tier_configs.is_visible IS
  'If false, tier hidden from public pricing page but still honored for existing subscribers.';
COMMENT ON COLUMN coaching_tier_configs.highlight IS
  'If true, render this tier card with the gold/featured treatment. Typically the Group tier.';
CREATE INDEX IF NOT EXISTS idx_tier_configs_coach ON coaching_tier_configs(coach_id);
-- Master feature catalog. Adding a new feature = inserting a row here, then assigning to tiers.
CREATE TABLE IF NOT EXISTS coaching_tier_features (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  feature_key text NOT NULL UNIQUE,
  customer_label text NOT NULL,
  category text NOT NULL DEFAULT 'app',
  sort_order integer NOT NULL DEFAULT 0,
  is_core boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE coaching_tier_features IS
  'Master catalog of feature_keys. The customer_label is what appears on the public pricing page bullet list.';
COMMENT ON COLUMN coaching_tier_features.category IS
  'Grouping: app, programs, community, coaching. Used to organize the coach admin UI.';
COMMENT ON COLUMN coaching_tier_features.is_core IS
  'If true, feature should always be on for Group tier and admin UI shows a lock icon.';
-- Per-coach per-tier feature assignments. Junction table.
CREATE TABLE IF NOT EXISTS coaching_tier_feature_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  coach_id uuid NOT NULL REFERENCES coaching_coaches(id) ON DELETE CASCADE,
  tier_slug text NOT NULL CHECK (tier_slug IN ('free','app','app_calls','solo','solo_calls','group')),
  feature_key text NOT NULL REFERENCES coaching_tier_features(feature_key) ON DELETE CASCADE,
  included boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (coach_id, tier_slug, feature_key)
);
CREATE INDEX IF NOT EXISTS idx_tier_features_coach ON coaching_tier_feature_assignments(coach_id, tier_slug);
-- ===== source: 20260609110200_promo_codes.sql =====
-- Promo codes: discount codes + free grant codes. Coaches create through admin UI.
--
-- discount: percentage off the tier price for the first N months (or forever)
-- free_grant: grants the named tier for N days without payment
-- existing_grant: not stored here; uses manual grant flow in admin

CREATE TABLE IF NOT EXISTS coaching_promo_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  coach_id uuid NOT NULL REFERENCES coaching_coaches(id) ON DELETE CASCADE,
  code text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('discount', 'free_grant')),

  -- For kind=discount
  discount_pct integer CHECK (discount_pct BETWEEN 1 AND 100),
  discount_duration_months integer,  -- NULL = forever; integer = first N months
  applies_to_tier text CHECK (applies_to_tier IN ('any','app','app_calls','solo','solo_calls','group')),

  -- For kind=free_grant
  grant_tier text CHECK (grant_tier IN ('app','app_calls','solo','solo_calls','group')),
  grant_duration_days integer DEFAULT 30,

  -- Common
  max_uses integer,  -- NULL = unlimited
  used_count integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  expires_at timestamptz,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text,

  UNIQUE (coach_id, code)
);
COMMENT ON TABLE coaching_promo_codes IS
  'Coach-managed promo codes. discount = percent off Stripe price. free_grant = direct tier grant without payment.';
COMMENT ON COLUMN coaching_promo_codes.applies_to_tier IS
  'For discount codes: which tier the discount applies to. "any" means any paid tier.';
COMMENT ON COLUMN coaching_promo_codes.discount_duration_months IS
  'NULL = forever discount. Integer = applies only to first N billing cycles.';
COMMENT ON COLUMN coaching_promo_codes.grant_duration_days IS
  'For free_grant: how many days the granted tier lasts. Default 30. After expiry, client drops to free.';
CREATE INDEX IF NOT EXISTS idx_promo_codes_coach ON coaching_promo_codes(coach_id);
CREATE INDEX IF NOT EXISTS idx_promo_codes_active ON coaching_promo_codes(coach_id, active) WHERE active = true;
CREATE UNIQUE INDEX IF NOT EXISTS idx_promo_codes_lookup ON coaching_promo_codes(coach_id, lower(code));
CREATE TABLE IF NOT EXISTS coaching_promo_redemptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  promo_code_id uuid NOT NULL REFERENCES coaching_promo_codes(id) ON DELETE CASCADE,
  client_id uuid REFERENCES coaching_clients(id) ON DELETE SET NULL,
  client_email text,
  redeemed_at timestamptz NOT NULL DEFAULT now(),
  tier_at_redemption text,
  metadata jsonb DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_redemptions_code ON coaching_promo_redemptions(promo_code_id);
CREATE INDEX IF NOT EXISTS idx_redemptions_client ON coaching_promo_redemptions(client_id);
-- Track manual grants the coach gives to existing clients (separate from code redemptions).
-- e.g. "give Sarah free Group Training for a month"
CREATE TABLE IF NOT EXISTS coaching_manual_tier_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  coach_id uuid NOT NULL REFERENCES coaching_coaches(id) ON DELETE CASCADE,
  client_id uuid NOT NULL REFERENCES coaching_clients(id) ON DELETE CASCADE,
  granted_tier text NOT NULL CHECK (granted_tier IN ('free','app','app_calls','solo','solo_calls','group')),
  previous_tier text,
  duration_days integer DEFAULT 30,
  expires_at timestamptz,
  reason text,
  active boolean NOT NULL DEFAULT true,
  granted_at timestamptz NOT NULL DEFAULT now(),
  granted_by text
);
COMMENT ON TABLE coaching_manual_tier_grants IS
  'Coach-initiated tier grants for existing clients (e.g. comping a friend, fixing a billing issue, beta access). Separate from coaching_promo_codes.';
CREATE INDEX IF NOT EXISTS idx_grants_coach ON coaching_manual_tier_grants(coach_id);
CREATE INDEX IF NOT EXISTS idx_grants_active ON coaching_manual_tier_grants(client_id, active) WHERE active = true;
-- Mark fake-checkout test accounts so we can clean them up later
ALTER TABLE coaching_clients
  ADD COLUMN IF NOT EXISTS is_test boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS tier_granted_via text,   -- 'stripe', 'fake_checkout', 'promo_code', 'manual_grant'
  ADD COLUMN IF NOT EXISTS tier_grant_expires_at timestamptz;
COMMENT ON COLUMN coaching_clients.is_test IS
  'True for accounts created via fake-checkout for demo/QA. Can be bulk-deleted with DELETE FROM coaching_clients WHERE is_test = true.';
COMMENT ON COLUMN coaching_clients.tier_granted_via IS
  'How this client landed on their current tier. Used for analytics + audit.';
COMMENT ON COLUMN coaching_clients.tier_grant_expires_at IS
  'For promo_grant and manual_grant: when the grant expires and client drops to free. NULL = permanent (Stripe-backed).';
CREATE INDEX IF NOT EXISTS idx_clients_test ON coaching_clients(is_test) WHERE is_test = true;
CREATE INDEX IF NOT EXISTS idx_clients_grant_expires ON coaching_clients(tier_grant_expires_at) WHERE tier_grant_expires_at IS NOT NULL;
-- ============================================================
-- 2. Narrow coaching_clients.tier check constraint to (free, group)
-- ============================================================
ALTER TABLE coaching_clients DROP CONSTRAINT IF EXISTS clients_tier_check;
ALTER TABLE coaching_clients ADD CONSTRAINT clients_tier_check
  CHECK (tier IN ('free', 'group'));
-- ============================================================
-- 6. Drop unused intermediate-tier Stripe URL columns on coaching_coaches
-- ============================================================
ALTER TABLE coaching_coaches
  DROP COLUMN IF EXISTS stripe_app_url,
  DROP COLUMN IF EXISTS stripe_app_calls_url,
  DROP COLUMN IF EXISTS stripe_solo_url,
  DROP COLUMN IF EXISTS stripe_solo_calls_url;
-- ===== source: 20260611230000_macro_mode_dm_index.sql =====
-- R3 panel fixes (applied to prod via Management API 2026-06-11):
-- 1. coaching_coaches.macro_auto_apply: approval-first macro mode. When false, the
--    Sunday engine stages adjustments as pending_coach_approval=true and
--    nothing reaches the client until the coach approves.
-- 2. dm_thread_index(): true DB-side DM thread aggregate (one row per
--    client conversation with unread count), replacing the 1000-row
--    window me-cohort used to build the inbox from.

alter table coaching_coaches add column if not exists macro_auto_apply boolean not null default true;
create or replace function dm_thread_index(p_coach uuid)
returns table(client_id uuid, last_body text, last_at timestamptz, last_from_client boolean, unread bigint)
language sql stable as $fn$
  select distinct on (coalesce(m.from_client_id, m.to_client_id))
    coalesce(m.from_client_id, m.to_client_id) as client_id,
    m.body as last_body,
    m.created_at as last_at,
    (m.from_client_id is not null) as last_from_client,
    (select count(*) from coaching_messages u
      where u.from_client_id = coalesce(m.from_client_id, m.to_client_id)
        and u.to_coach_id = p_coach
        and u.read_at is null) as unread
  from coaching_messages m
  where m.from_coach_id = p_coach or m.to_coach_id = p_coach
  order by coalesce(m.from_client_id, m.to_client_id), m.created_at desc
$fn$;
-- ===== source: 20260612010000_r4_security_client_events.sql =====
-- R4 panel security fixes (applied to prod via Management API 2026-06-12):
-- 1. client_events: referenced by fake-checkout, flag engine, and audit
--    writes since the R30 era but the table never existed in prod, so
--    every insert silently failed. Created with RLS on (service role only).
-- 2. RLS enabled on coaching_weekly_review_flags + flag_engine_runs: client pain
--    and quitting language must not be readable with the public anon key.

create table if not exists coaching_client_events (
  id uuid primary key default gen_random_uuid(),
  client_id uuid references coaching_clients(id) on delete cascade,
  kind text not null,
  payload jsonb default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists idx_client_events_client on coaching_client_events(client_id, created_at desc);
alter table coaching_client_events enable row level security;
alter table coaching_weekly_review_flags enable row level security;
alter table coaching_flag_engine_runs enable row level security;
-- ===== source: 20260614120000_r5_coach_identity.sql =====
-- R5 P0-1: config-driven N-coach identity.
--
-- Until now a coach's identity was a hardcoded jacob|nuno|demo union in
-- _shared/auth.ts, so a third coach could not exist without a code edit and
-- every write path silently attributed to coach #1. This makes coach identity
-- a DATA row: a new coach = a coaches row with a passcode_hash (and their own
-- from_email for outbound mail), no code change.
--
-- passcode_hash = SHA-256 hex of the raw coach passcode the SPA sends in the
-- X-Coach-Passcode header. The env passcodes (JACOB_PASSCODE / NUNO_COACH_
-- PASSCODE / DEMO_PASSCODE / COACH_PASSCODE) keep working unchanged; this is
-- purely additive so the live deployment is undisturbed.

alter table coaching_coaches add column if not exists passcode_hash text;
alter table coaching_coaches add column if not exists from_email text;
-- One coach per passcode. Partial so the many existing rows with NULL hashes
-- do not collide.
create unique index if not exists idx_coaches_passcode_hash
  on coaching_coaches(passcode_hash)
  where passcode_hash is not null;
comment on column coaching_coaches.passcode_hash is
  'SHA-256 hex of the coach''s X-Coach-Passcode. Set this (plus active=true) to onboard a coach by data instead of a code edit. NULL = env-passcode coach.';
comment on column coaching_coaches.from_email is
  'Outbound mail sender for this coach (e.g. "Jane Coaching <hi@janefit.com>"). Falls back to RESEND_FROM env then a generic default when NULL.';
-- ===== source: 20260615120000_meal_library.sql =====
-- Meal recommendation system.
--
-- meal_templates: the shared library of recommended meals (suggestions, not
-- prescriptions). coach_id null = global/shared across coaching_coaches. Service-role
-- only (read via the meal-recommend edge function, never anon PostgREST).
--
-- nutrition_targets gets a per-meal split (meal_plan) and meals_per_day so the
-- daily macro target can be shown and recommended against meal by meal.

create table if not exists coaching_meal_templates (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid references coaching_coaches(id) on delete cascade,
  meal_slot text not null check (meal_slot in ('breakfast','lunch','dinner','snack')),
  name text not null,
  description text,
  kcal int not null,
  protein_g int not null,
  carbs_g int not null,
  fat_g int not null,
  fiber_g int,
  prep_minutes int,
  ingredients jsonb not null default '[]'::jsonb,
  recipe text,
  tags text[] not null default '{}',
  size text,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists idx_meal_templates_slot on coaching_meal_templates(meal_slot) where is_active;
alter table coaching_meal_templates enable row level security;
-- No permissive policies: service role only. The meal-recommend function reads it.

comment on table coaching_meal_templates is
  'Recommended-meal library (suggestions, not medical advice). coach_id null = global. Read via the meal-recommend edge function.';
alter table coaching_nutrition_targets add column if not exists meal_plan jsonb;
alter table coaching_nutrition_targets add column if not exists meals_per_day int;
comment on column coaching_nutrition_targets.meal_plan is
  'Per-meal macro split: { meals_per_day, slots: [{ slot, kcal, protein_g, carbs_g, fat_g }] }. Computed from the daily target; coach-overridable.';
-- ===== source: 20260615150000_nutrition_timing_intake.sql =====
-- Deeper nutrition + meal-timing intake fields.
--
-- These let the meal recommender match a client's real life: how many meals
-- actually work for them, when they can eat (work constraints), and when they
-- train, so carbohydrate timing can be placed around the workout window.

alter table coaching_intake_responses add column if not exists meals_per_day_pref int;
alter table coaching_intake_responses add column if not exists workout_time_of_day text;
-- early_morning | morning | midday | afternoon | evening | varies
alter table coaching_intake_responses add column if not exists earliest_meal_time text;
-- e.g. 07:00, or a band
alter table coaching_intake_responses add column if not exists latest_meal_time text;
alter table coaching_intake_responses add column if not exists eating_constraints text;
-- free notes: work limits, fasting window, etc

comment on column coaching_intake_responses.workout_time_of_day is
  'When the client usually trains. Drives peri-workout carb timing in meal-recommend.';
comment on column coaching_intake_responses.meals_per_day_pref is
  'How many meals realistically work for this client (2-5). Drives the per-meal split.';
-- ===== source: 20260615180000_program_progression.sql =====
-- Auto-progression + swap-to-change + weekly exercise feedback.
--
-- program_change_suggestions: a unified queue of proposed program changes that
-- a coach approves or rejects. Two kinds for now:
--   'progression' : double-progression nudges computed from logged performance
--   'swap'        : a repeated client swap promoted to a program change
-- payload holds the proposed adjusted weeks (apply on accept) plus a change list.

create table if not exists coaching_program_change_suggestions (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references coaching_clients(id) on delete cascade,
  coach_id uuid references coaching_coaches(id) on delete set null,
  program_id uuid references coaching_programs(id) on delete cascade,
  kind text not null check (kind in ('progression','swap')),
  dedupe_key text,                       -- one pending row per (client, kind, key)
  summary text not null,                 -- coach-facing one-liner list of changes
  changes jsonb not null default '[]'::jsonb,  -- [{exercise, from, to, reason}]
  payload jsonb,                         -- { weeks } adjusted program to apply on accept
  status text not null default 'pending' check (status in ('pending','accepted','rejected')),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by_coach_id uuid references coaching_coaches(id) on delete set null
);
create index if not exists idx_pcs_pending on coaching_program_change_suggestions(client_id) where status = 'pending';
create unique index if not exists idx_pcs_dedupe on coaching_program_change_suggestions(client_id, kind, dedupe_key) where status = 'pending';
alter table coaching_program_change_suggestions enable row level security;
-- service role only; surfaced to coaches via me-cohort, decided via admin actions.

comment on table coaching_program_change_suggestions is
  'Proposed program changes (auto-progression + repeated-swap) staged for coach approve/reject. Apply payload.weeks to the client program on accept.';
-- Optional end-of-week exercise feedback (what they are loving / hating).
alter table coaching_weekly_check_ins add column if not exists loved_training text;
alter table coaching_weekly_check_ins add column if not exists disliked_training text;
-- ===== source: 20260615210000_scale_indexes.sql =====
-- Scale indexes for 500+ member load.
--
-- Added after a real-volume pressure test (500 synthetic clients, 300k
-- workout_logs, 30k daily_checkins seeded into prod, EXPLAIN ANALYZE'd, then
-- removed). Measured before/after at that volume:
--   - single-client progression query (program-progress cron): 117ms -> 0.65ms
--   - coach dashboard roster query (me-cohort):                 525ms -> 19ms
--   - roster last-activity query (me-cohort):                    79ms -> 19ms
--
-- These were applied to prod directly via CREATE INDEX ; this file
-- records them so the schema history matches the live database. IF NOT EXISTS
-- makes re-running a no-op.

-- 1. The biggest gap. workout_logs is the largest table; 5 hot read paths filter
--    client_id + a created_at range with completed=true (program-progress,
--    weekly-flag-engine, me-cohort, me-client, pr-check). No prior index served it.
create index  if not exists idx_workout_logs_client_created
  on public.coaching_workout_logs (client_id, created_at)
  where completed = true;
-- 2. me-cohort "last activity" sorts the whole roster's check-ins by submitted_at.
create index  if not exists idx_daily_checkins_submitted
  on public.coaching_daily_checkins (submitted_at desc)
  where submitted_at is not null;
-- 3. The Monday coach queue reads pending program-change suggestions newest-first.
create index  if not exists idx_pcs_status_created
  on public.coaching_program_change_suggestions (status, created_at desc)
  where status = 'pending';
-- 4. The cohort-wins panel reads recent non-hidden posts by type.
create index  if not exists idx_posts_type_created
  on public.coaching_community_posts (post_type, created_at desc)
  where hidden = false;
-- ===== source: 20260615230000_legal_documents.sql =====
-- Legal document store + versioned client consent ledger support.
--
-- The app had four plain consent booleans on the intake row but nothing in
-- client_consents (the audit ledger was empty) and no PAR-Q or versioned
-- document acceptance. This adds the document store; the consent rows are
-- written to the existing public.coaching_client_consents (client_id, consent_type,
-- rule_version, value, consented_at) at intake and signup.

create table if not exists public.coaching_legal_documents (
  id uuid primary key default gen_random_uuid(),
  slug text not null,
  title text not null,
  version text not null default '1.0',
  effective_date date,
  body text not null,
  required_at_signup boolean not null default false,
  required_at_intake boolean not null default false,
  sort_order int not null default 0,
  is_current boolean not null default true,
  created_at timestamptz not null default now()
);
-- Exactly one current row per slug.
create unique index if not exists uq_legal_docs_current
  on public.coaching_legal_documents (slug) where is_current;
create unique index if not exists uq_legal_docs_slug_version
  on public.coaching_legal_documents (slug, version);
-- Fast "did this client accept doc X" lookups for the coach audit view.
create index if not exists idx_client_consents_client_type
  on public.coaching_client_consents (client_id, consent_type);
-- ===== source: 20260615240000_rls_lockdown.sql =====
-- SECURITY lockdown (launch blocker found by the panel + a deeper view leak found
-- while fixing it). The app's model: edge functions use the service-role key (which
-- BYPASSES RLS and grants); the SPA only talks to edge functions plus a few RLS-denied
-- reads. So we can lock the public schema down hard with zero app impact.
--
-- Three holes closed:
-- (1) 14 tables shipped with RLS OFF + anon GRANT ALL, so anyone with the public anon
--     key could read business config and self-mint+redeem a free Group promo via
--     PostgREST. Proven live by the panel.
-- (2) anon/authenticated held write grants (INSERT/UPDATE/DELETE/...) on ~87 more
--     tables, leaving data protection resting on RLS alone with no grant-layer backstop.
-- (3) Several reporting VIEWS (client_adherence, weight_trend, client_prs, habit_streaks,
--     client_recovery, cohort_week_stats, ...) were owned by postgres WITHOUT
--     security_invoker, so they ran as the owner and BYPASSED RLS: anon could read live
--     client adherence / weight / PR / recovery data straight through them. Found and
--     fixed here by forcing security_invoker so views respect the caller's RLS.
--
-- Applied to prod directly; this file records it. Idempotent + forward-proof (operates
-- on the current catalog, so a future table/view that forgets to lock down is caught on
-- the next run).

-- Tables: enable + force RLS, and revoke EVERYTHING from anon/authenticated on any
-- table still RLS-off (the original 14). service_role is unaffected.
do $$
declare t text;
begin
  for t in
    select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and relrowsecurity = false
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;
-- Every table: revoke WRITE privileges from anon/authenticated (they never write
-- directly; all writes go through service-role edge functions). SELECT is left intact
-- so intentional public-read tables (foods, published testimonials, etc.) keep working
-- under their RLS policies.
do $$
declare t text;
begin
  for t in
    select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
  loop
    execute format('revoke insert, update, delete, truncate, references, trigger on public.%I from anon, authenticated', t);
  end loop;
end $$;
-- Views: force security_invoker (so a view respects the CALLER's RLS instead of running
-- as its postgres owner and bypassing RLS) and revoke write privileges.
do $$
declare v text;
begin
  for v in
    select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'v'
  loop
    execute format('alter view public.%I set (security_invoker = on)', v);
    execute format('revoke insert, update, delete, truncate, references, trigger on public.%I from anon, authenticated', v);
  end loop;
end $$;
-- ===== source: 20260615260000_intake_snacks_per_day.sql =====
-- Intake form change (Ethan): replace the "eating pattern" question with a
-- "how many snacks a day?" question. Add the column the new question writes to.
-- eating_pattern stays on the table (no destructive drop) but is no longer
-- collected at intake.
alter table public.coaching_intake_responses add column if not exists snacks_per_day integer;
-- ===== source: 20260616190000_notification_prefs.sql =====
-- Per-user notification preferences for BOTH clients and coaching_coaches.
-- Replaces the dormant, client-only `notification_preferences` table with a
-- design that covers coaches too and supports muting individual notification
-- categories on top of the master push / email channel toggles.
--
-- The in-app bell always shows everything; these toggles only gate the push +
-- email delivery channels (per the product decision).
create table if not exists coaching_notification_prefs (
  owner_type        text not null check (owner_type in ('client','coach')),
  owner_id          uuid not null,
  push_enabled      boolean not null default true,
  email_enabled     boolean not null default true,
  -- category keys the user has muted (see _shared/notify_prefs.ts CATEGORIES)
  muted_categories  text[] not null default '{}',
  updated_at        timestamptz not null default now(),
  primary key (owner_type, owner_id)
);
alter table coaching_notification_prefs enable row level security;
-- Service-role only, like the rest of the platform.

-- ===== source: 20260616230000_password_reset_at.sql =====
-- Password reset support.
--
-- client-request-reset stamps password_reset_at when it emails a reset link.
-- client-set-password allows setting a NEW password without the current one
-- while that stamp is recent (60 min), then clears it. This makes "forgot
-- password" actually work for accounts that already have a password, and lets a
-- post-purchase buyer whose email already had a password get in. Normal in-app
-- password rotation (no recent reset stamp) still requires the current password.

ALTER TABLE coaching_clients
  ADD COLUMN IF NOT EXISTS password_reset_at timestamptz;
COMMENT ON COLUMN coaching_clients.password_reset_at IS
  'Set when a password reset link is emailed. While recent (60 min), client-set-password skips the current-password requirement. Cleared on a successful set.';
-- ===== source: 20260617001000_reconcile_tier_schema_drift.sql =====
-- Reconcile migration drift ("set for life" fix).
--
-- Prod has coaching_clients.intended_tier + a 6-tier clients_tier_check that were applied
-- out-of-band, but NO migration codified them, and the latest tier migration
-- (20260610120000_pivot_coach_lab_solo_jacob.sql) NARROWED the check back to
-- (free,group). So a fresh-env / DR / CI rebuild from /supabase/migrations would
-- silently break ALL paid provisioning: free-signup's paid_intent INSERT 500s on
-- the missing column, and stripe-webhook's grant of app/solo/etc violates the
-- (free,group) CHECK. This migration makes the files reproduce live prod.
--
-- Idempotent + a no-op against current prod (column already exists, constraint
-- already allows all 6). Safe to run anywhere.

ALTER TABLE coaching_clients ADD COLUMN IF NOT EXISTS intended_tier text;
ALTER TABLE coaching_clients DROP CONSTRAINT IF EXISTS clients_tier_check;
ALTER TABLE coaching_clients ADD CONSTRAINT clients_tier_check
  CHECK (tier = ANY (ARRAY['free','app','app_calls','solo','solo_calls','group']));
-- 2. Backstop. At most one active non-template program per client. Created
--    AFTER the cleanup above (same transaction) so it cannot fail on the
--    pre-existing dup rows. A concurrent double-apply now errors on insert
--    rather than silently stacking a second active program.
create unique index if not exists idx_programs_one_active_per_client
  on coaching_programs (client_id)
  where is_template = false and status = 'active';
-- ===== source: 20260617120000_p1_grind_schema.sql =====
-- P1 grind schema changes.
--
-- 1. P1-24: persist the App / App+Calls self-built program server-side so it
--    survives a device switch / PWA reinstall / storage clear. Was localStorage
--    only, which IS the product for those tiers. log "self-program-save" writes
--    this; me-client returns it; the SPA keeps localStorage as a cache.
alter table coaching_clients add column if not exists self_program jsonb;
create unique index if not exists idx_one_active_program_per_client
  on coaching_programs (client_id)
  where is_template = false and status = 'active';
-- ===== source: 20260618120000_cardio_logs.sql =====
-- Manual cardio logging.
--
-- Clients log cardio they actually did (a run, a bike ride, a row, a walk,
-- etc), independent of any program-prescribed cardio. This is the missing
-- write path: the Cardio tab could only ever SHOW prescribed cardio, never
-- record what the client actually performed.
--
-- Written via the `log` edge function (cardio-log / cardio-delete actions,
-- service role). Read back in me-client as `cardio_logs`. RLS on with no anon
-- policies: service role only, same posture as the rest of the client data.

create table if not exists coaching_cardio_logs (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references coaching_clients(id) on delete cascade,
  date date not null default current_date,
  modality text not null,          -- run, walk, bike, row, elliptical, swim, hike, jump_rope, hiit, other
  duration_min int,                -- minutes (optional but usually present)
  distance numeric(7,2),           -- optional, paired with distance_unit
  distance_unit text,              -- 'mi' or 'km'
  intensity text,                  -- easy / moderate / hard / zone 2 etc (free-ish, capped)
  avg_hr smallint,                 -- optional average heart rate
  calories int,                    -- optional
  notes text,
  created_at timestamptz not null default now()
);
create index if not exists idx_cardio_logs_client_date
  on coaching_cardio_logs(client_id, date desc);
alter table coaching_cardio_logs enable row level security;
-- No permissive policies: service role only (log + me-client edge functions).

comment on table coaching_cardio_logs is
  'Client-logged cardio sessions (manual). Separate from program-prescribed cardio. Written/read via the log + me-client edge functions (service role).';
-- ===== source: 20260619040000_training_days.sql =====
-- Weekday-anchored scheduling. The intake now asks which specific days the
-- client can train (not just how many). We store the positive weekday list so
-- the program lays its sessions onto those exact weekdays across Today +
-- Calendar, instead of running on a sequential cycle-day model.
--
-- Slugs: 'mon','tue','wed','thu','fri','sat','sun'. sessions_per_week is still
-- derived = array_length(training_days). unavailable_training_days stays the
-- complement (diet + weekly-plan logic already reads it).

alter table coaching_clients add column if not exists training_days text[] default '{}'::text[];
alter table coaching_intake_responses add column if not exists training_days text[] default '{}'::text[];
comment on column coaching_clients.training_days is
  'Weekday slugs (mon..sun) the client trains on. Drives weekday-anchored program scheduling on Today + Calendar. Empty = fall back to sequential cycle-day scheduling.';
comment on column coaching_intake_responses.training_days is
  'Weekday slugs (mon..sun) the client said they can train, captured at intake.';
-- ===== source: 20260619060000_intake_weight_effect.sql =====
-- Intake: capture what the client's current daily intake has been doing to
-- their weight, and (if gaining or losing) the rate. Lets nutrition-generate
-- anchor the starting calorie target off the client's real maintenance instead
-- of a generic estimate. meals_per_day_pref already exists and now also accepts 1 (OMAD).

alter table coaching_intake_responses add column if not exists daily_intake_weight_effect text;
-- 'gain' | 'lose' | 'maintain'
alter table coaching_intake_responses add column if not exists weight_change_rate_lbs_per_week numeric;
-- only when gain/lose

comment on column coaching_intake_responses.daily_intake_weight_effect is
  'What eating around estimated_daily_calories has been doing to the client''s weight: gain | lose | maintain.';
comment on column coaching_intake_responses.weight_change_rate_lbs_per_week is
  'Approx lbs/week the client has been gaining or losing at their current intake (set only when daily_intake_weight_effect is gain/lose).';
-- ===== source: 20260619070000_scale_hardening_infra.sql =====
-- 500-user hardening, infra layer (from the prod-readiness audit).

-- P1: funnel scan index (me-cohort lead_events scan sorts the full event set).
create index if not exists idx_lead_events_created on coaching_lead_events(created_at desc);
-- P1: RLS parity for tables created after the point-in-time lockdown migration.
-- Both already have RLS enabled in their own files; force it + revoke the anon
-- and authenticated grants so a future direct-PostgREST path can't read PII.
-- All access is via service-role edge functions, so this is invisible to the app.
alter table coaching_notification_prefs force row level security;
revoke all on coaching_notification_prefs from anon, authenticated;
alter table coaching_cardio_logs force row level security;
revoke all on coaching_cardio_logs from anon, authenticated;
-- P1: program-generate-tick stranding fix needs a claim timestamp so a sweep can
-- revert clients stuck in 'generating' (claimed but the tick died mid-AI-call).
alter table coaching_clients add column if not exists program_generation_claimed_at timestamptz;
-- ===== source: 20260619090000_promo_claim_atomic.sql =====
-- QA P1: promo used_count increment was read-then-write (TOCTOU) so max_uses
-- could be exceeded under concurrency (comp codes redeemed twice). This does an
-- atomic conditional increment: it claims a use only if the code is still active
-- and under max_uses, returning the new count (NULL if it could not be claimed).
-- redeem-promo-code calls this BEFORE granting anything.
create or replace function claim_promo_use(p_id uuid) returns integer
language sql as $$
  update coaching_promo_codes
     set used_count = coalesce(used_count, 0) + 1
   where id = p_id
     and active = true
     and (max_uses is null or coalesce(used_count, 0) < max_uses)
  returning used_count;
$$;

-- ── FitFo identity links (nullable, populated later) ──
alter table public.coaching_coaches add column if not exists profile_id uuid;
alter table public.coaching_coaches add column if not exists creator_id uuid;
alter table public.coaching_clients add column if not exists profile_id uuid;
