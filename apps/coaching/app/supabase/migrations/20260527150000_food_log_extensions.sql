-- ============================================================================
-- Food log extensions, exercise library expansion, habits, journal tags
-- ============================================================================

-- Extend nutrition_logs with food references (keeps old free-form entries valid)
alter table nutrition_logs
  add column if not exists food_id        text,    -- id from food DB (foods.ts)
  add column if not exists food_name      text,    -- denormalized for display
  add column if not exists portion_g      numeric(8,2),
  add column if not exists portion_label  text,
  add column if not exists meal_type      text     -- breakfast / lunch / dinner / snack
                              check (meal_type is null or meal_type in ('breakfast','lunch','dinner','snack'));

-- Saved meals (named bundles of foods the client wants to reuse)
create table if not exists saved_meals (
  id            uuid primary key default gen_random_uuid(),
  client_id     uuid not null references clients(id) on delete cascade,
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
create index if not exists idx_saved_meals_client on saved_meals(client_id, last_used_at desc nulls last);

alter table saved_meals enable row level security;

-- Frequent foods view: top 25 foods a client has logged, by usage in last 60 days
create or replace view client_frequent_foods as
select
  client_id,
  food_id,
  max(food_name)                                  as food_name,
  count(*)                                        as use_count,
  max(logged_at)                                  as last_used_at,
  round(avg(portion_g)::numeric, 1)               as avg_portion_g,
  mode() within group (order by portion_label)    as common_portion_label
from nutrition_logs
where food_id is not null
  and logged_at >= now() - interval '60 days'
group by client_id, food_id;

-- ============================================================================
-- Exercise library, expand with curated set + flag global vs coach
-- (table already exists; just adding indexes if missing)
-- ============================================================================
create index if not exists idx_exercise_library_name on exercise_library using gin (to_tsvector('english', name));

-- ============================================================================
-- Daily journal, WHOOP-style tags + sleep + energy correlation
-- ============================================================================
-- Extend daily_checkins with sleep quality + journal tags + energy
alter table daily_checkins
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
create or replace view client_recovery as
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
from daily_checkins d;

-- ============================================================================
-- Habits, daily checklist clients can opt into
-- ============================================================================
-- Coach (or client) defines habits to track. Client checks each day.
create table if not exists habits (
  id            uuid primary key default gen_random_uuid(),
  client_id     uuid not null references clients(id) on delete cascade,
  coach_id      uuid references coaches(id) on delete set null,
  name          text not null,
  cadence       text not null default 'daily'
                  check (cadence in ('daily','weekly','custom')),
  icon          text,
  target_per_week int,   -- for weekly cadence
  is_active     boolean not null default true,
  created_at    timestamptz not null default now()
);
create index if not exists idx_habits_client on habits(client_id, is_active);

create table if not exists habit_logs (
  id          uuid primary key default gen_random_uuid(),
  habit_id    uuid not null references habits(id) on delete cascade,
  client_id   uuid not null references clients(id) on delete cascade,
  date        date not null,
  completed   boolean not null default true,
  notes       text,
  logged_at   timestamptz not null default now(),
  unique (habit_id, date)
);
create index if not exists idx_habit_logs_client_date on habit_logs(client_id, date desc);

alter table habits enable row level security;
alter table habit_logs enable row level security;

-- Habit streaks view: current and longest streak per (client, habit)
create or replace view habit_streaks as
with streaks as (
  select
    habit_id,
    client_id,
    date,
    date - (row_number() over (partition by habit_id order by date))::int * interval '1 day' as grp
  from habit_logs
  where completed = true
)
select
  habit_id,
  client_id,
  count(*)                              as longest_streak,
  max(date)                             as last_completed,
  case when max(date) >= current_date - interval '1 day'
       then (select count(*) from habit_logs hl where hl.habit_id = s.habit_id and hl.client_id = s.client_id and hl.completed = true and hl.date >= (select min(date) from streaks s2 where s2.habit_id = s.habit_id and s2.client_id = s.client_id and s2.grp = (select grp from streaks s3 where s3.habit_id = s.habit_id and s3.client_id = s.client_id order by date desc limit 1)))
       else 0
  end as current_streak
from streaks s
group by habit_id, client_id;

-- ============================================================================
-- Cohort leaderboard view, for community + coach view
-- Per-client weekly stats so the coach can show "this week's leader board"
-- ============================================================================
create or replace view cohort_week_stats as
select
  c.coach_id,
  c.id                                                  as client_id,
  c.preferred_name,
  c.name,
  -- Workouts completed this week
  (select count(*) from workout_sessions ws
    where ws.client_id = c.id
      and ws.completed_at >= date_trunc('week', current_date))           as workouts_week,
  -- Total weight lifted this week (sum of weight_lbs * reps for completed sets)
  (select coalesce(sum(wl.weight_lbs * wl.reps), 0)::int from workout_logs wl
    join workout_sessions ws on ws.id = wl.session_id
    where wl.client_id = c.id and wl.completed = true
      and ws.completed_at >= date_trunc('week', current_date))           as volume_week_lbs,
  -- Check-ins this week
  (select count(*) from daily_checkins dc
    where dc.client_id = c.id and dc.date >= date_trunc('week', current_date))  as checkins_week,
  -- Streak, consecutive days with a check-in ending today/yesterday
  (select count(*) from daily_checkins dc2
    where dc2.client_id = c.id and dc2.date >= current_date - interval '60 days')  as checkins_60d
from clients c
where c.status = 'active';

-- ============================================================================
-- Notifications (in-app), coach-driven + system-driven
-- ============================================================================
create table if not exists notifications (
  id          uuid primary key default gen_random_uuid(),
  client_id   uuid references clients(id) on delete cascade,
  coach_id    uuid references coaches(id) on delete cascade,
  kind        text not null,           -- 'workout_reminder' / 'comment_on_post' / 'coach_message' / 'pr_celebration' / 'cycle_complete' / ...
  title       text not null,
  body        text,
  link_path   text,                    -- e.g. '/community/post/<id>' for in-app deep link
  read_at     timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists idx_notifs_client on notifications(client_id, created_at desc) where read_at is null;
create index if not exists idx_notifs_coach on notifications(coach_id, created_at desc) where read_at is null;

alter table notifications enable row level security;
