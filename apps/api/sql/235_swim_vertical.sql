-- Swim vertical (Nirv Swim School) — additive only.
--
-- Swim is a new sport engine on the existing coaching OS: same billing,
-- entitlements, hub, week lock/reveal, calendar and check-ins; its own intake,
-- session schema, renderer and logger. Nothing here changes the lift shape of
-- `coaching_programs.weeks`, and every column is nullable so existing rows keep
-- deserializing unchanged.
--
-- NOTE: `coaching_programs.program_type` is NOT the vertical discriminator — it
-- already holds the goal taxonomy ('strength_recomp', 'fat_loss', …) seeded by
-- 060_coaching_starter_templates.sql. The vertical lives in `sport`.
--
-- Safe to re-run.

-- ---------------------------------------------------------------------------
-- 1. Vertical discriminator. NULL means 'lift' everywhere in code.
-- ---------------------------------------------------------------------------
alter table public.coaching_coaches
  add column if not exists sport text;

alter table public.coaching_coaches
  drop constraint if exists coaching_coaches_sport_allowed;
alter table public.coaching_coaches
  add constraint coaching_coaches_sport_allowed
  check (sport is null or sport in ('lift', 'swim'));

comment on column public.coaching_coaches.sport is
  'Coaching vertical this coach sells. NULL/absent = lift (the default path). '
  'Gates swim intake and swim UI before any program exists.';

alter table public.coaching_programs
  add column if not exists sport text;

alter table public.coaching_programs
  drop constraint if exists coaching_programs_sport_allowed;
alter table public.coaching_programs
  add constraint coaching_programs_sport_allowed
  check (sport is null or sport in ('lift', 'swim'));

comment on column public.coaching_programs.sport is
  'Vertical of this program. NULL/absent = lift. When ''swim'', weeks[].workouts[] '
  'carry kind="swim" + a swim{} payload and an always-empty exercises[] array.';

-- ---------------------------------------------------------------------------
-- 2. Swim intake — structured, editable, one row per client.
-- ---------------------------------------------------------------------------
create table if not exists public.coaching_swim_intake (
  id             uuid primary key default gen_random_uuid(),
  client_id      uuid not null references public.coaching_clients(id) on delete cascade,
  -- Full tap-driven intake answers (units, times, weakness, goal/race, strokes,
  -- availability, pool/OW, equipment). Shape versioned by payload->>'version'.
  payload        jsonb not null default '{}'::jsonb,
  completed_at   timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (client_id)
);

create index if not exists coaching_swim_intake_client_idx
  on public.coaching_swim_intake (client_id);

comment on table public.coaching_swim_intake is
  'Swim onboarding answers. Separate from coaching_clients.baseline so the lift '
  'intake shape is untouched. Editable after submission.';

-- ---------------------------------------------------------------------------
-- 3. Swim session logs — post-session recommended-vs-actual RPE + notes.
-- ---------------------------------------------------------------------------
create table if not exists public.coaching_swim_session_logs (
  id                uuid primary key default gen_random_uuid(),
  client_id         uuid not null references public.coaching_clients(id) on delete cascade,
  program_id        uuid references public.coaching_programs(id) on delete set null,
  week              int not null,
  day               int not null,
  session_name      text,
  recommended_rpe   numeric(3,1) check (recommended_rpe is null or recommended_rpe between 1 and 10),
  actual_rpe        numeric(3,1) check (actual_rpe is null or actual_rpe between 1 and 10),
  -- Completed volume in the session's own unit ('yd' | 'm'), both optional.
  completed_distance numeric,
  distance_unit     text check (distance_unit is null or distance_unit in ('yd', 'm')),
  notes             text,
  completed_at      timestamptz not null default now(),
  created_at        timestamptz not null default now(),
  unique (client_id, program_id, week, day)
);

create index if not exists coaching_swim_session_logs_client_idx
  on public.coaching_swim_session_logs (client_id, completed_at desc);

comment on table public.coaching_swim_session_logs is
  'One row per completed swim session. Feeds the end-of-week batched rebuild. '
  'Kept out of coaching_workout_logs because swim has no set/rep/weight rows.';

-- ---------------------------------------------------------------------------
-- 4. Nirv Swim School — coach + offers.
--    $50 / month, or $135 every 3 months prepaid.
--    Checkout builds Stripe price_data inline, so no stripe_price_id is needed.
--    _resolve_coaching_amount() defaults to the CHEAPEST priced offer, which
--    keeps the $50 monthly plan as the no-offer_id default.
-- ---------------------------------------------------------------------------
insert into public.coaching_coaches (handle, name, email, active, sport)
values ('nirv', 'Nirv Swim School', 'nirv@fitfo.app', true, 'swim')
on conflict (email) do update
  set handle = excluded.handle,
      name   = excluded.name,
      active = true,
      sport  = 'swim';

insert into public.coaching_offers (
  coach_id, slug, name, description, offer_type,
  amount_cents, currency, billing_interval, active, sort_order, metadata
)
select
  coach.id, v.slug, v.name, v.description, 'subscription',
  v.amount_cents, 'usd', 'month', true, v.sort_order,
  jsonb_build_object('billing_interval_count', v.interval_count, 'sport', 'swim')
from public.coaching_coaches coach
cross join (values
  ('swim-monthly',  'Swim Coaching',           'Personalized swim programming, rebuilt every week.',  5000, 1, 0),
  ('swim-3month',   'Swim Coaching (3 months)', 'Three months prepaid — $45/month.',                 13500, 3, 1)
) as v(slug, name, description, amount_cents, interval_count, sort_order)
where lower(coach.handle) = 'nirv'
on conflict (coach_id, slug) do update
  set name             = excluded.name,
      description      = excluded.description,
      offer_type       = excluded.offer_type,
      amount_cents     = excluded.amount_cents,
      billing_interval = excluded.billing_interval,
      active           = true,
      sort_order       = excluded.sort_order,
      metadata         = excluded.metadata,
      updated_at       = now();
