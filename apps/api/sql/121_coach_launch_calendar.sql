-- Coach launch calendar task completions.
-- Tracks which posts from a coach's launch playbook they've marked done
-- (e.g. Jesse's July 10–18 pilot campaign). Reminders stop once every
-- required task is completed or the campaign window ends.

create table if not exists public.coaching_coach_launch_tasks (
  coach_id     uuid not null references public.coaching_coaches(id) on delete cascade,
  task_id      text not null,
  completed_at timestamptz not null default now(),
  primary key (coach_id, task_id)
);

comment on table public.coaching_coach_launch_tasks is
  'Per-coach completion stamps for launch-calendar posts (announcement, VSL, launch day, etc.).';

create index if not exists idx_coach_launch_tasks_coach
  on public.coaching_coach_launch_tasks(coach_id);

alter table public.coaching_coach_launch_tasks enable row level security;
