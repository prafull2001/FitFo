-- ============================================================================
-- fitness-coaching-app, feature expansion migration
-- Adds: workouts (logging), nutrition, water/steps, weight, measurements,
--       progress photos, community, sessions/calls, messages.
-- Generated: 2026-05-27.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Coach passcode (interim auth)
-- ---------------------------------------------------------------------------
alter table coaches
  add column if not exists passcode_hash text,
  add column if not exists timezone      text not null default 'America/Los_Angeles';

-- ============================================================================
-- WORKOUTS, granular session + per-set logging
-- ============================================================================

create table if not exists workout_sessions (
  id              uuid primary key default gen_random_uuid(),
  client_id       uuid not null references clients(id) on delete cascade,
  cycle_id        uuid references client_cycles(id) on delete cascade,
  day             int  not null,                          -- cycle day (1-30)
  scheduled_for   date,
  started_at      timestamptz,
  completed_at    timestamptz,
  duration_min    int,
  rating          int check (rating is null or rating between 1 and 5),
  notes           text,
  created_at      timestamptz not null default now()
);
create index if not exists idx_workout_sessions_client_day on workout_sessions(client_id, day);
create index if not exists idx_workout_sessions_completed on workout_sessions(client_id, completed_at desc);

create table if not exists workout_logs (
  id              uuid primary key default gen_random_uuid(),
  session_id      uuid not null references workout_sessions(id) on delete cascade,
  client_id       uuid not null references clients(id) on delete cascade, -- denormalized for fast cohort views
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
create index if not exists idx_workout_logs_session  on workout_logs(session_id, set_number);
create index if not exists idx_workout_logs_pr_lookup on workout_logs(client_id, exercise_name, weight_lbs desc);

create table if not exists exercise_library (
  id              uuid primary key default gen_random_uuid(),
  coach_id        uuid references coaches(id) on delete cascade,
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
create index if not exists idx_exercise_library_coach on exercise_library(coach_id);
create index if not exists idx_exercise_library_global on exercise_library(is_global) where is_global = true;

-- View: each client's all-time PR per exercise
create or replace view client_prs as
select
  client_id,
  exercise_name,
  max(weight_lbs)                              as top_weight_lbs,
  max(reps) filter (where weight_lbs is null) as top_bodyweight_reps,
  max(created_at)                              as last_lifted_at
from workout_logs
where completed = true and (weight_lbs > 0 or reps > 0)
group by client_id, exercise_name;

-- ============================================================================
-- NUTRITION, targets, daily logs, water
-- ============================================================================

create table if not exists nutrition_targets (
  client_id     uuid primary key references clients(id) on delete cascade,
  protein_g     int not null default 150,
  carbs_g       int,
  fat_g         int,
  calories      int,
  water_oz      int not null default 64,
  steps         int not null default 8000,
  approach      text, -- free-text coach notes
  updated_at    timestamptz not null default now()
);

create table if not exists nutrition_logs (
  id          uuid primary key default gen_random_uuid(),
  client_id   uuid not null references clients(id) on delete cascade,
  date        date not null,
  meal_name   text,
  protein_g   int,
  carbs_g     int,
  fat_g       int,
  calories    int,
  notes       text,
  logged_at   timestamptz not null default now()
);
create index if not exists idx_nutrition_logs_client_date on nutrition_logs(client_id, date desc);

-- Daily totals view (joined with target for adherence math)
create or replace view nutrition_daily as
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
from nutrition_logs l
left join nutrition_targets nt on nt.client_id = l.client_id
group by l.client_id, l.date, nt.protein_g, nt.calories;

create table if not exists water_logs (
  client_id   uuid not null references clients(id) on delete cascade,
  date        date not null,
  glasses     int  not null default 0,                    -- 8oz glasses
  updated_at  timestamptz not null default now(),
  primary key (client_id, date)
);

create table if not exists steps_logs (
  client_id   uuid not null references clients(id) on delete cascade,
  date        date not null,
  steps       int  not null default 0,
  source      text not null default 'manual',             -- manual / apple_health / google_fit
  updated_at  timestamptz not null default now(),
  primary key (client_id, date)
);

-- ============================================================================
-- BODY, weight, measurements, progress photos
-- ============================================================================

create table if not exists weight_logs (
  id          uuid primary key default gen_random_uuid(),
  client_id   uuid not null references clients(id) on delete cascade,
  date        date not null,
  weight_lbs  numeric(5,1) not null,
  notes       text,
  created_at  timestamptz not null default now(),
  unique (client_id, date)
);
create index if not exists idx_weight_client_date on weight_logs(client_id, date desc);

-- Rolling 7-day weight average per client (smooths daily fluctuation noise)
create or replace view weight_trend as
select
  client_id,
  date,
  weight_lbs,
  avg(weight_lbs) over (
    partition by client_id
    order by date
    rows between 6 preceding and current row
  ) as rolling_7day_lbs
from weight_logs;

create table if not exists body_measurements (
  id              uuid primary key default gen_random_uuid(),
  client_id       uuid not null references clients(id) on delete cascade,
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
create index if not exists idx_measurements_client_date on body_measurements(client_id, date desc);

create table if not exists progress_photos (
  id              uuid primary key default gen_random_uuid(),
  client_id       uuid not null references clients(id) on delete cascade,
  taken_at        timestamptz not null default now(),
  storage_path    text not null,                          -- path in 'progress-photos' bucket
  angle           text check (angle in ('front', 'side_left', 'side_right', 'back', 'other')),
  shareable       boolean not null default false,         -- opt-in to share with coach
  notes           text,
  created_at      timestamptz not null default now()
);
create index if not exists idx_photos_client_date on progress_photos(client_id, taken_at desc);

-- ============================================================================
-- COMMUNITY, posts, comments, reactions
-- ============================================================================

create table if not exists community_posts (
  id              uuid primary key default gen_random_uuid(),
  client_id       uuid references clients(id) on delete cascade,
  coach_id        uuid references coaches(id) on delete cascade,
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
create index if not exists idx_posts_created on community_posts(created_at desc) where hidden = false;
create index if not exists idx_posts_pinned  on community_posts(created_at desc) where pinned = true and hidden = false;

create table if not exists community_comments (
  id              uuid primary key default gen_random_uuid(),
  post_id         uuid not null references community_posts(id) on delete cascade,
  client_id       uuid references clients(id) on delete cascade,
  coach_id        uuid references coaches(id) on delete cascade,
  body            text not null,
  hidden          boolean not null default false,
  created_at      timestamptz not null default now(),
  check ((client_id is not null)::int + (coach_id is not null)::int = 1)
);
create index if not exists idx_comments_post on community_comments(post_id, created_at);

create table if not exists community_reactions (
  id              uuid primary key default gen_random_uuid(),
  post_id         uuid not null references community_posts(id) on delete cascade,
  client_id       uuid references clients(id) on delete cascade,
  coach_id        uuid references coaches(id) on delete cascade,
  emoji           text not null,
  created_at      timestamptz not null default now(),
  check ((client_id is not null)::int + (coach_id is not null)::int = 1)
);
create unique index if not exists ux_reactions_client on community_reactions(post_id, client_id, emoji) where client_id is not null;
create unique index if not exists ux_reactions_coach  on community_reactions(post_id, coach_id, emoji)  where coach_id  is not null;
create index if not exists idx_reactions_post on community_reactions(post_id);

-- ============================================================================
-- SESSIONS / CALLS
-- ============================================================================

create table if not exists sessions (
  id              uuid primary key default gen_random_uuid(),
  coach_id        uuid not null references coaches(id) on delete cascade,
  client_id       uuid references clients(id) on delete cascade,  -- non-null for 1-on-1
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
create index if not exists idx_sessions_scheduled on sessions(scheduled_for desc);
create index if not exists idx_sessions_coach on sessions(coach_id, scheduled_for);

create table if not exists session_attendees (
  session_id      uuid not null references sessions(id) on delete cascade,
  client_id       uuid not null references clients(id) on delete cascade,
  rsvp            text check (rsvp in ('yes','no','maybe')),
  attended        boolean,
  responded_at    timestamptz default now(),
  primary key (session_id, client_id)
);

-- View: hydrated upcoming sessions for a client (with their RSVP if any)
create or replace view sessions_upcoming as
select
  s.id, s.coach_id, s.type, s.title, s.description, s.scheduled_for,
  s.duration_min, s.join_url, s.client_id as one_on_one_with,
  sa.rsvp, sa.attended,
  sa.client_id as attendee_client_id
from sessions s
left join session_attendees sa on sa.session_id = s.id
where s.cancelled = false
  and s.scheduled_for >= now() - interval '1 hour';

-- ============================================================================
-- MESSAGES (DM)
-- ============================================================================

create table if not exists messages (
  id              uuid primary key default gen_random_uuid(),
  from_client_id  uuid references clients(id) on delete cascade,
  from_coach_id   uuid references coaches(id) on delete cascade,
  to_client_id    uuid references clients(id) on delete cascade,
  to_coach_id     uuid references coaches(id) on delete cascade,
  body            text not null,
  read_at         timestamptz,
  created_at      timestamptz not null default now(),
  -- exactly one sender + exactly one recipient
  check ((from_client_id is not null)::int + (from_coach_id is not null)::int = 1),
  check ((to_client_id   is not null)::int + (to_coach_id   is not null)::int = 1)
);
create index if not exists idx_messages_from_client on messages(from_client_id, created_at desc);
create index if not exists idx_messages_from_coach  on messages(from_coach_id,  created_at desc);
create index if not exists idx_messages_to_client   on messages(to_client_id,   created_at desc);
create index if not exists idx_messages_to_coach    on messages(to_coach_id,    created_at desc);

-- ============================================================================
-- Row-level security, everything new
-- ============================================================================

alter table workout_sessions   enable row level security;
alter table workout_logs       enable row level security;
alter table exercise_library   enable row level security;
alter table nutrition_targets  enable row level security;
alter table nutrition_logs     enable row level security;
alter table water_logs         enable row level security;
alter table steps_logs         enable row level security;
alter table weight_logs        enable row level security;
alter table body_measurements  enable row level security;
alter table progress_photos    enable row level security;
alter table community_posts    enable row level security;
alter table community_comments enable row level security;
alter table community_reactions enable row level security;
alter table sessions           enable row level security;
alter table session_attendees  enable row level security;
alter table messages           enable row level security;

-- All access goes through edge functions running with service-role.
-- No anon policies = no anon access. Matches the existing posture.

-- ============================================================================
-- Storage bucket for progress photos (private, signed-URL access)
-- ============================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'progress-photos',
  'progress-photos',
  false,
  20 * 1024 * 1024, -- 20 MB
  array['image/jpeg', 'image/png', 'image/webp', 'image/heic']
)
on conflict (id) do nothing;

-- ============================================================================
-- Audit log for sensitive coach actions
-- ============================================================================
create table if not exists coach_actions (
  id          uuid primary key default gen_random_uuid(),
  coach_id    uuid references coaches(id) on delete cascade,
  action      text not null,                                -- e.g. 'hide_post', 'edit_program', 'send_broadcast'
  target_id   uuid,                                         -- post id, client id, etc.
  metadata    jsonb default '{}'::jsonb,
  created_at  timestamptz not null default now()
);
create index if not exists idx_coach_actions_recent on coach_actions(coach_id, created_at desc);

alter table coach_actions enable row level security;
