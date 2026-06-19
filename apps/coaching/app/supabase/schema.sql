-- Fitness Coaching App, Supabase schema
-- Safe to re-run: every statement is idempotent.

create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------------------
-- Coaches (one per influencer-coach using the app)
-- ---------------------------------------------------------------------------
create table if not exists coaches (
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
create table if not exists clients (
  id                       uuid primary key default gen_random_uuid(),
  coach_id                 uuid references coaches(id) on delete cascade,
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

create index if not exists idx_clients_coach_status on clients(coach_id, status);

-- ---------------------------------------------------------------------------
-- Client cycles (one per 30-day cycle per client)
-- ---------------------------------------------------------------------------
create table if not exists client_cycles (
  id                       uuid primary key default gen_random_uuid(),
  client_id                uuid references clients(id) on delete cascade,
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

create index if not exists idx_client_cycles_dates on client_cycles(start_date, end_date);
create index if not exists idx_client_cycles_unevaluated
  on client_cycles(end_date)
  where evaluated_at is null;

-- ---------------------------------------------------------------------------
-- Programs (one row per coach's program; can have multiple versions)
-- ---------------------------------------------------------------------------
create table if not exists programs (
  id                  uuid primary key default gen_random_uuid(),
  coach_id            uuid references coaches(id) on delete cascade,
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
alter table client_cycles
  add column if not exists program_id uuid references programs(id);

-- ---------------------------------------------------------------------------
-- Daily check-ins (one per (client, date))
-- ---------------------------------------------------------------------------
create table if not exists daily_checkins (
  id                  uuid primary key default gen_random_uuid(),
  client_id           uuid references clients(id) on delete cascade,
  cycle_id            uuid references client_cycles(id) on delete cascade,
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

create index if not exists idx_daily_checkins_cycle on daily_checkins(cycle_id);

-- ---------------------------------------------------------------------------
-- Reviews (one per (client, cycle))
-- ---------------------------------------------------------------------------
create table if not exists reviews (
  id                   uuid primary key default gen_random_uuid(),
  client_id            uuid references clients(id) on delete cascade,
  cycle_id             uuid references client_cycles(id) on delete cascade,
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

create index if not exists idx_reviews_status on reviews(status);

-- ---------------------------------------------------------------------------
-- Testimonials (output of testimonial-cut, one per published review)
-- ---------------------------------------------------------------------------
create table if not exists testimonials (
  id              uuid primary key default gen_random_uuid(),
  review_id       uuid references reviews(id) on delete cascade unique,
  client_id       uuid references clients(id) on delete cascade,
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
create table if not exists credits (
  id                       uuid primary key default gen_random_uuid(),
  client_id                uuid references clients(id) on delete cascade,
  cycle_id                 uuid references client_cycles(id) on delete cascade,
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

create index if not exists idx_credits_unapplied on credits(applied_at) where applied_at is null;

-- ---------------------------------------------------------------------------
-- Client consents (acknowledgment records from intake)
-- ---------------------------------------------------------------------------
create table if not exists client_consents (
  id            uuid primary key default gen_random_uuid(),
  client_id     uuid references clients(id) on delete cascade,
  consent_type  text not null
                  check (consent_type in
                    ('adherence_rule','free_month_rule','data_use','check_in_channel','testimonial_publish')),
  rule_version  text,
  value         text,                           -- the exact text shown to the client
  consented_at  timestamptz not null default now()
);

create index if not exists idx_consents_client on client_consents(client_id, consent_type);

-- ---------------------------------------------------------------------------
-- Adherence evaluations (audit log, every nightly run)
-- ---------------------------------------------------------------------------
create table if not exists adherence_evaluations (
  id                     uuid primary key default gen_random_uuid(),
  cycle_id               uuid references client_cycles(id) on delete cascade,
  days_checked_in        int,
  workout_adherence_pct  numeric,
  review_submitted       boolean,
  earned_free_month      boolean,
  reason                 text,
  rule_version           text,
  evaluated_at           timestamptz not null default now()
);

create index if not exists idx_eval_cycle on adherence_evaluations(cycle_id, evaluated_at);

-- ---------------------------------------------------------------------------
-- Rolling adherence view
-- ---------------------------------------------------------------------------
create or replace view client_adherence as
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
    select 1 from reviews r
    where r.cycle_id = cc.id
      and r.submitted_at <= (cc.end_date + interval '1 day' - interval '1 second')
  )                           as review_submitted,
  cc.earned_free_month
from clients c
join client_cycles cc on cc.client_id = c.id
left join daily_checkins d
  on d.client_id = c.id and d.date between cc.start_date and cc.end_date
group by c.id, cc.id;

-- Public-safe view: only published, with consented testimonials.
-- Depends on client_adherence above.
create or replace view published_testimonials as
select
  t.id,
  t.caption_ig,
  c.preferred_name as client_first_name,
  ca.workout_adherence_pct,
  ca.days_checked_in,
  t.published_at
from testimonials t
join reviews r       on r.id = t.review_id
join clients c       on c.id = t.client_id
join client_adherence ca on ca.cycle_id = r.cycle_id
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

alter table coaches              enable row level security;
alter table clients              enable row level security;
alter table client_cycles        enable row level security;
alter table daily_checkins       enable row level security;
alter table reviews              enable row level security;
alter table testimonials         enable row level security;
alter table credits              enable row level security;
alter table client_consents      enable row level security;
alter table adherence_evaluations enable row level security;
alter table programs             enable row level security;

-- Drop any prior loose policy (idempotent re-runs).
drop policy if exists anon_read_published on testimonials;

-- Anon role: ONLY published testimonials, and only the public-safe columns.
-- Sensitive columns (private_notes, client_id) stay hidden via the view.
create policy anon_read_published on testimonials
  for select
  to anon
  using (published_at is not null);

-- Force the published_testimonials view to enforce row-level checks too.
alter view published_testimonials set (security_invoker = on);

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

create table if not exists rate_limits (
  id           bigserial primary key,
  key          text not null,
  window_start timestamptz not null default now(),
  count        int not null default 1,
  last_seen    timestamptz not null default now(),
  unique (key, window_start)
);

create index if not exists idx_rate_limits_key_window on rate_limits(key, window_start desc);
create index if not exists idx_rate_limits_cleanup on rate_limits(last_seen);

alter table rate_limits enable row level security;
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

  insert into rate_limits (key, window_start, count, last_seen)
  values (p_key, v_bucket_start, 1, now())
  on conflict (key, window_start)
  do update set count = rate_limits.count + 1, last_seen = now()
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
  delete from rate_limits
    where last_seen < now() - (p_retain_days || ' days')::interval;
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;
