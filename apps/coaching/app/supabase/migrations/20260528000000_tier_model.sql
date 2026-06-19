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
alter table coaches add column if not exists bio text;
alter table coaches add column if not exists photo_url text;
alter table coaches add column if not exists one_on_one_capacity int not null default 10;
alter table coaches add column if not exists one_on_one_price_cents int not null default 50000;  -- $500
alter table coaches add column if not exists cal_com_discovery_url text;     -- 15-min discovery call
alter table coaches add column if not exists cal_com_one_on_one_url text;    -- weekly 1-on-1
alter table coaches add column if not exists is_accepting_one_on_one boolean not null default true;

-- ----------------------------------------------------------------------------
-- 2. Extend clients with tier + assigned coach
-- ----------------------------------------------------------------------------
alter table clients add column if not exists tier text not null default 'free'
  check (tier in ('free', 'group', 'one_on_one'));
alter table clients add column if not exists assigned_coach_id uuid references coaches(id);
alter table clients add column if not exists tier_started_at timestamptz;
alter table clients add column if not exists intake_completed_at timestamptz;
alter table clients add column if not exists stripe_price_id text;

create index if not exists idx_clients_tier on clients(tier, status);
create index if not exists idx_clients_assigned_coach on clients(assigned_coach_id) where assigned_coach_id is not null;

-- ----------------------------------------------------------------------------
-- 3. Community channels, tier-gated read + post
-- ----------------------------------------------------------------------------
create table if not exists community_channels (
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
create index if not exists idx_channels_sort on community_channels(sort_order) where archived = false;

-- Add channel_id to existing community_posts (nullable for backfill, defaults to free-lobby after seed)
alter table community_posts add column if not exists channel_id uuid references community_channels(id) on delete set null;
create index if not exists idx_posts_channel on community_posts(channel_id, created_at desc) where hidden = false;

-- ----------------------------------------------------------------------------
-- 4. Voice calibration, coaches paste samples + style notes for LLM
--    (internal table; never surfaced to clients)
-- ----------------------------------------------------------------------------
create table if not exists voice_calibration (
  coach_id            uuid primary key references coaches(id) on delete cascade,
  style_notes         text,                                    -- "Direct, no fluff. Uses 'let's' a lot. Short sentences."
  writing_samples     text[],                                  -- array of pasted samples
  banned_phrases      text[] default '{}',                     -- phrases the coach hates
  preferred_phrases   text[] default '{}',                     -- signature openers
  updated_at          timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- 5. Leads, sales pipeline
-- ----------------------------------------------------------------------------
create table if not exists leads (
  id                  uuid primary key default gen_random_uuid(),
  email               text,
  phone               text,
  name                text,
  source              text,                                    -- 'instagram','tiktok','direct','referral','organic'
  source_url          text,
  utm                 jsonb default '{}'::jsonb,
  tier_interest       text check (tier_interest in ('free','group','one_on_one')),
  coach_preference    uuid references coaches(id),             -- if they specifically want Jacob or Nuno
  status              text not null default 'new'
                        check (status in ('new','contacted','qualified','booked','closed_won','closed_lost','cold')),
  qualification_score int,                                     -- 0-100 from lead-qualify chat
  qualification_notes text,
  notes               text,                                    -- coach notes
  assigned_coach_id   uuid references coaches(id),             -- routed coach for 1-on-1 inquiries
  converted_client_id uuid references clients(id) on delete set null,
  last_contacted_at   timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create index if not exists idx_leads_status on leads(status, created_at desc);
create index if not exists idx_leads_assigned on leads(assigned_coach_id, status) where assigned_coach_id is not null;
create index if not exists idx_leads_email on leads(lower(email));

create table if not exists lead_events (
  id                  uuid primary key default gen_random_uuid(),
  lead_id             uuid not null references leads(id) on delete cascade,
  kind                text not null,                           -- 'created','contacted','qualifier_started','qualifier_completed','booked','reminded','attended','no_show','purchased','dropped'
  meta                jsonb default '{}'::jsonb,
  created_at          timestamptz not null default now()
);
create index if not exists idx_lead_events_lead on lead_events(lead_id, created_at desc);

-- ----------------------------------------------------------------------------
-- 6. Bookings, discovery + weekly 1-on-1 + onboarding (Cal.com mirror)
-- ----------------------------------------------------------------------------
create table if not exists bookings (
  id                  uuid primary key default gen_random_uuid(),
  lead_id             uuid references leads(id) on delete cascade,
  client_id           uuid references clients(id) on delete cascade,
  coach_id            uuid not null references coaches(id),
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
create index if not exists idx_bookings_coach_when on bookings(coach_id, scheduled_for);
create index if not exists idx_bookings_lead on bookings(lead_id, scheduled_for) where lead_id is not null;
create index if not exists idx_bookings_client on bookings(client_id, scheduled_for) where client_id is not null;

-- ----------------------------------------------------------------------------
-- 7. Automations, coach-voice cron/event triggers (drip + nudges)
-- ----------------------------------------------------------------------------
create table if not exists automations (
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

create table if not exists automation_runs (
  id                  uuid primary key default gen_random_uuid(),
  automation_id       uuid not null references automations(id) on delete cascade,
  lead_id             uuid references leads(id) on delete cascade,
  client_id           uuid references clients(id) on delete cascade,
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
create index if not exists idx_automation_runs_due on automation_runs(scheduled_for) where status = 'pending';
create index if not exists idx_automation_runs_lead on automation_runs(lead_id, scheduled_for) where lead_id is not null;
create index if not exists idx_automation_runs_client on automation_runs(client_id, scheduled_for) where client_id is not null;

-- ----------------------------------------------------------------------------
-- 8. Program + nutrition generations, INTERNAL history (never user-facing)
--    The UI labels the output "your coaches' programming" / "Jacob + Nuno
--    updated your week." These tables exist only for coach review + rollback.
-- ----------------------------------------------------------------------------
create table if not exists program_generations (
  id                  uuid primary key default gen_random_uuid(),
  client_id           uuid not null references clients(id) on delete cascade,
  cycle_id            uuid references client_cycles(id) on delete set null,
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
  applied_by_coach_id uuid references coaches(id),
  created_at          timestamptz not null default now()
);
create index if not exists idx_program_gen_client on program_generations(client_id, created_at desc);
create index if not exists idx_program_gen_pending on program_generations(status, created_at) where status = 'pending_review';

create table if not exists nutrition_generations (
  id                  uuid primary key default gen_random_uuid(),
  client_id           uuid not null references clients(id) on delete cascade,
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
  applied_by_coach_id uuid references coaches(id),
  created_at          timestamptz not null default now()
);
create index if not exists idx_nutrition_gen_client on nutrition_generations(client_id, created_at desc);

-- ----------------------------------------------------------------------------
-- 9. Intake quiz responses
-- ----------------------------------------------------------------------------
create table if not exists intake_responses (
  id                  uuid primary key default gen_random_uuid(),
  client_id           uuid references clients(id) on delete cascade,
  lead_id             uuid references leads(id) on delete cascade,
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
create index if not exists idx_intake_client on intake_responses(client_id, completed_at desc) where client_id is not null;
create index if not exists idx_intake_lead on intake_responses(lead_id, completed_at desc) where lead_id is not null;

-- ----------------------------------------------------------------------------
-- 10. Lead qualifier conversations (the AI chat, internal table)
-- ----------------------------------------------------------------------------
create table if not exists qualifier_messages (
  id                  uuid primary key default gen_random_uuid(),
  lead_id             uuid not null references leads(id) on delete cascade,
  role                text not null check (role in ('user','assistant','system')),
  body                text not null,
  meta                jsonb default '{}'::jsonb,
  created_at          timestamptz not null default now()
);
create index if not exists idx_qualifier_lead on qualifier_messages(lead_id, created_at);

-- ----------------------------------------------------------------------------
-- 11. Helper view: which channels can a given tier see + post in
-- ----------------------------------------------------------------------------
create or replace view channels_for_tier as
select
  c.id, c.slug, c.name, c.description, c.min_tier, c.can_post_min_tier,
  c.is_default, c.sort_order,
  tier_levels.tier as viewer_tier,
  (tier_levels.rank >= min_rank.rank) as can_view,
  case
    when c.can_post_min_tier = 'coach_only' then false
    else (tier_levels.rank >= post_rank.rank)
  end as can_post
from community_channels c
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
alter table community_channels    enable row level security;
alter table voice_calibration     enable row level security;
alter table leads                 enable row level security;
alter table lead_events           enable row level security;
alter table bookings              enable row level security;
alter table automations           enable row level security;
alter table automation_runs       enable row level security;
alter table program_generations   enable row level security;
alter table nutrition_generations enable row level security;
alter table intake_responses      enable row level security;
alter table qualifier_messages    enable row level security;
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

drop trigger if exists trg_leads_updated on leads;
create trigger trg_leads_updated before update on leads
  for each row execute function set_updated_at();

drop trigger if exists trg_bookings_updated on bookings;
create trigger trg_bookings_updated before update on bookings
  for each row execute function set_updated_at();

drop trigger if exists trg_automations_updated on automations;
create trigger trg_automations_updated before update on automations
  for each row execute function set_updated_at();
