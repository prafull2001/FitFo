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

alter table programs add column if not exists is_template boolean not null default false;
alter table programs add column if not exists client_id uuid references clients(id) on delete cascade;
alter table programs add column if not exists parent_program_id uuid references programs(id) on delete set null;
alter table programs add column if not exists assigned_at timestamptz;
alter table programs add column if not exists start_date date;
alter table programs add column if not exists status text default 'active' check (status in ('draft','active','paused','archived'));
alter table programs add column if not exists description text;
alter table programs add column if not exists tags text[] default '{}';
alter table programs add column if not exists est_weeks int;

create index if not exists idx_programs_template on programs(coach_id, is_template) where is_template = true;
create index if not exists idx_programs_assignment on programs(client_id, status) where client_id is not null;
create index if not exists idx_programs_parent on programs(parent_program_id) where parent_program_id is not null;

-- =============================================================================
-- 2. CLIENT MACROS (current target + weekly weight goal)
-- =============================================================================
-- One active row per client at a time. Auto-adjust engine writes new rows
-- (rather than mutate) so we have full history. is_current=true on the latest.

create table if not exists client_macros (
  id                          uuid primary key default gen_random_uuid(),
  client_id                   uuid not null references clients(id) on delete cascade,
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
  approved_by_coach_id        uuid references coaches(id) on delete set null,
  notes                       text,
  created_at                  timestamptz not null default now()
);
create unique index if not exists idx_client_macros_current on client_macros(client_id) where is_current = true;
create index if not exists idx_client_macros_pending on client_macros(client_id, pending_coach_approval) where pending_coach_approval = true;

-- =============================================================================
-- 3. MACRO ADJUSTMENTS (audit log of every auto-adjust + the inputs that fired it)
-- =============================================================================
-- One row per Sunday-night engine run. Even if no change happens (e.g.
-- adherence too low), we log the no-op for the coach's "why didn't it adjust?"
-- question.

create table if not exists macro_adjustments (
  id                       uuid primary key default gen_random_uuid(),
  client_id                uuid not null references clients(id) on delete cascade,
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
  new_macros_id            uuid references client_macros(id) on delete set null,
  notes                    text,
  coach_notified_at        timestamptz
);
create index if not exists idx_macro_adj_client on macro_adjustments(client_id, ran_at desc);
create index if not exists idx_macro_adj_pending on macro_adjustments(client_id) where coach_notified_at is null;

-- =============================================================================
-- 4. WEEKLY CHECK-INS (Saturday recap, distinct from daily_checkins)
-- =============================================================================
-- daily_checkins is per-day adherence. weekly_check_ins is the Saturday-evening
-- recap form: rate the week, what worked, what didn't, photo upload, weight.
-- This is the artifact the macro engine + coach review pull from.

create table if not exists weekly_check_ins (
  id                       uuid primary key default gen_random_uuid(),
  client_id                uuid not null references clients(id) on delete cascade,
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
  coach_replied_by         uuid references coaches(id) on delete set null,
  created_at               timestamptz not null default now(),
  unique (client_id, week_start)
);
create index if not exists idx_weekly_checkins_client on weekly_check_ins(client_id, week_start desc);
create index if not exists idx_weekly_checkins_unread on weekly_check_ins(coach_replied_at, submitted_at) where coach_replied_at is null and submitted_at is not null;

-- =============================================================================
-- 5. FOODS (global database; UPC barcode + name + macros)
-- =============================================================================
-- Separate from custom_foods (per-coach private). This is the public reference
-- database. Seeds from OpenFoodFacts + a small curated common-foods set.

create table if not exists foods (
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
create index if not exists idx_foods_name_search on foods using gin (to_tsvector('english', name || ' ' || coalesce(brand, '')));
create index if not exists idx_foods_upc on foods(upc) where upc is not null;

-- =============================================================================
-- 6. FOOD LOGS (daily entries)
-- =============================================================================
-- One row per food a client logged on a given day. Sums up to compute daily
-- macros for adherence vs target_kcal/protein/etc.

create table if not exists food_logs (
  id                  uuid primary key default gen_random_uuid(),
  client_id           uuid not null references clients(id) on delete cascade,
  date                date not null default current_date,
  meal_slot           text check (meal_slot in ('breakfast','lunch','dinner','snack','other')),
  food_id             uuid references foods(id) on delete set null,
  custom_food_id      uuid references custom_foods(id) on delete set null,
  food_name           text not null,                  -- denormalized so deleting food/custom_food keeps log intact
  servings            numeric(6,2) not null default 1.0,
  kcal                numeric(7,1),
  protein_g           numeric(6,2),
  carbs_g             numeric(6,2),
  fat_g               numeric(6,2),
  logged_at           timestamptz not null default now(),
  created_at          timestamptz not null default now()
);
create index if not exists idx_food_logs_client_date on food_logs(client_id, date desc);

-- =============================================================================
-- 7. STREAKS (per client log-streak counter)
-- =============================================================================
-- Updated when client submits a daily checkin or food log or workout.
-- "Logged today" = any of: daily_checkin, food_log entry, workout_log entry.

create table if not exists streaks (
  client_id             uuid primary key references clients(id) on delete cascade,
  current_streak_days   int not null default 0,
  longest_streak_days   int not null default 0,
  last_logged_date      date,
  updated_at            timestamptz not null default now()
);

-- =============================================================================
-- 8. ACHIEVEMENTS (earned milestone badges)
-- =============================================================================
-- Keyed by achievement_key so we can ship new badge types without schema changes.

create table if not exists achievements (
  id                  uuid primary key default gen_random_uuid(),
  client_id           uuid not null references clients(id) on delete cascade,
  achievement_key     text not null,                  -- 'first_pr', 'first_4wk_streak', 'first_month_complete', 'photo_streak_4wk', etc.
  meta                jsonb default '{}'::jsonb,      -- optional payload: {pr_lift:"squat", pr_lbs:225}
  earned_at           timestamptz not null default now(),
  shared_to_cohort    boolean not null default false,
  unique (client_id, achievement_key)
);
create index if not exists idx_achievements_client on achievements(client_id, earned_at desc);

-- =============================================================================
-- 9. COHORT WINS FEED (group tier opt-in)
-- =============================================================================
-- Public PR/milestone feed for the group cohort. Opt-in via clients.share_cohort_wins.

alter table clients add column if not exists share_cohort_wins boolean not null default false;

create table if not exists cohort_wins (
  id                  uuid primary key default gen_random_uuid(),
  client_id           uuid not null references clients(id) on delete cascade,
  coach_id            uuid references coaches(id) on delete set null,
  win_kind            text not null check (win_kind in ('pr','streak','milestone','transformation','check_in_highlight')),
  title               text not null,
  detail              text,
  achievement_id      uuid references achievements(id) on delete set null,
  posted_at           timestamptz not null default now(),
  archived            boolean not null default false
);
create index if not exists idx_cohort_wins_recent on cohort_wins(posted_at desc) where archived = false;

-- =============================================================================
-- 10. PRICING TERMS (Friday-editable duration discount infrastructure)
-- =============================================================================
-- Each row is one purchasable term for one tier. SPA reads this table to
-- render the term selector. Coaches edit discount_pct + perks after Friday.
--
-- IMPORTANT: discount_pct is nullable. When null, the term is "coming soon"
-- and the SPA hides it. This lets us ship the infrastructure today without
-- committing to numbers.

create table if not exists pricing_terms (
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

-- Seed the structure with discount_pct=null (Friday will fill in).
insert into pricing_terms (term_key, tier, duration_months, discount_pct, free_months, rate_lock_eligible, perks, customer_label, sort_order)
values
  ('monthly',     'group',      1,  0,    0, false, '[]'::jsonb,                                                'Monthly',                                  1),
  ('quarterly',   'group',      3,  null, 1, false, '[]'::jsonb,                                                'Quarterly · month 3 free',                 2),
  ('semi_annual', 'group',      6,  null, 2, false, '[]'::jsonb,                                                'Semi-annual · 2 months free',              3),
  ('annual',      'group',     12,  null, 3, true,  '["rate locked for life"]'::jsonb,                          'Annual · 3 months free + rate locked',     4),
  ('monthly',     'one_on_one', 1,  0,    0, false, '[]'::jsonb,                                                'Monthly',                                  1),
  ('quarterly',   'one_on_one', 3,  null, 1, false, '[]'::jsonb,                                                'Quarterly · month 3 free',                 2),
  ('semi_annual', 'one_on_one', 6,  null, 2, false, '[]'::jsonb,                                                'Semi-annual · 2 months free',              3),
  ('annual',      'one_on_one',12,  null, 3, true,  '["rate locked for life","quarterly form-review credit"]'::jsonb, 'Annual · 3 months free + rate locked + form-review credits', 4)
on conflict (term_key, tier) do nothing;

-- Launch discount perks table (separate axis from duration).
create table if not exists launch_perks (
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

insert into launch_perks (perk_key, label, description, is_active, max_redemptions)
values
  ('founders_rate_lock', 'Founding member', 'First 20 members lock their starting rate as long as they stay subscribed.', true, 20),
  ('bring_a_friend',     'Bring a friend',  'You and a friend each get an extra month when they sign up using your link.', true, null),
  ('testimonial_perk',   'Testimonial swap','Trade an honest testimonial after month 3 for one month free.', true, null)
on conflict (perk_key) do nothing;

-- =============================================================================
-- 11. FREE-TIER COMMUNITY ACCESS (helpers + columns)
-- =============================================================================
-- Free tier already exists in the tier enum. Adding helpers so the SPA can
-- distinguish "follower-converted-to-free-account" from "paid client".

alter table clients add column if not exists became_free_at timestamptz;
alter table clients add column if not exists ig_source_handle text;      -- the IG handle that brought them in (for funnel attribution)
alter table clients add column if not exists invite_to_discovery_sent_at timestamptz;   -- coach-pushed invite
create index if not exists idx_clients_free_tier on clients(tier, became_free_at) where tier = 'free';

-- =============================================================================
-- 12. RLS, enable on every new table
-- =============================================================================
-- Edge functions use service_role and bypass RLS. These policies are guardrails
-- for any direct PostgREST access from the SPA (we keep most access edge-mediated).

alter table client_macros        enable row level security;
alter table macro_adjustments    enable row level security;
alter table weekly_check_ins     enable row level security;
alter table foods                enable row level security;
alter table food_logs            enable row level security;
alter table streaks              enable row level security;
alter table achievements         enable row level security;
alter table cohort_wins          enable row level security;
alter table pricing_terms        enable row level security;
alter table launch_perks         enable row level security;

-- Anon read on foods (public lookup table)
drop policy if exists foods_anon_read on foods;
create policy foods_anon_read on foods for select using (true);

-- Anon read on pricing_terms (SPA displays terms to anon visitors)
drop policy if exists pricing_terms_anon_read on pricing_terms;
create policy pricing_terms_anon_read on pricing_terms for select using (is_active = true);

-- Anon read on launch_perks (SPA displays active launch perks)
drop policy if exists launch_perks_anon_read on launch_perks;
create policy launch_perks_anon_read on launch_perks for select using (is_active = true);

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

drop trigger if exists trg_pricing_terms_updated on pricing_terms;
create trigger trg_pricing_terms_updated
  before update on pricing_terms
  for each row execute function set_updated_at();
