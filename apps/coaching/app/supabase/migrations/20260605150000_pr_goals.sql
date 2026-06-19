-- PR goals: client-set future targets that show on the calendar.
-- A goal is "I want to hit a 225 bench by July 4". Once the lift is logged
-- at or above the target, the goal flips to achieved_at and renders as a
-- celebration on that date.

create table if not exists pr_goals (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references clients(id) on delete cascade,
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

create index if not exists idx_pr_goals_client_date on pr_goals (client_id, target_date);
create index if not exists idx_pr_goals_active on pr_goals (client_id, target_date)
  where achieved_at is null;

-- Comment for the next dev.
comment on table pr_goals is
  'Client-set PR targets surfaced on the Calendar overview. Flip to achieved when matched by a set_log row that meets or beats the target.';
