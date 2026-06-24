-- Automated coaching plans: a submitted intake becomes a durable background
-- job. The job waits for its promised 24–48 hour delivery window, then creates
-- the 10-week training block, schedules every workout, and stores the diet plan.

create table if not exists public.coaching_plan_jobs (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.coaching_clients(id) on delete cascade,
  coach_id uuid not null references public.coaching_coaches(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  intake_id uuid references public.coaching_intake_responses(id) on delete set null,
  revision_of_job_id uuid references public.coaching_plan_jobs(id) on delete set null,
  kind text not null default 'initial' check (kind in ('initial', 'revision')),
  status text not null default 'queued'
    check (status in ('queued', 'generating', 'ready', 'failed')),
  deliver_at timestamptz not null,
  started_at timestamptz,
  delivered_at timestamptz,
  input_snapshot jsonb not null default '{}'::jsonb,
  program_id uuid references public.coaching_programs(id) on delete set null,
  nutrition_plan jsonb,
  nutrition_markdown text,
  change_request text,
  error_message text,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_coaching_plan_jobs_due
  on public.coaching_plan_jobs(deliver_at)
  where status = 'queued';

create index if not exists idx_coaching_plan_jobs_client
  on public.coaching_plan_jobs(client_id, created_at desc);

alter table public.coaching_plan_jobs enable row level security;
revoke all on public.coaching_plan_jobs from anon, authenticated;

alter table public.scheduled_workouts
  add column if not exists coaching_plan_job_id uuid
  references public.coaching_plan_jobs(id) on delete set null;

create index if not exists idx_scheduled_workouts_coaching_plan_job
  on public.scheduled_workouts(coaching_plan_job_id)
  where coaching_plan_job_id is not null;

create or replace function public.set_coaching_plan_jobs_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = timezone('utc', now());
  return new;
end;
$$;

drop trigger if exists coaching_plan_jobs_set_updated_at on public.coaching_plan_jobs;
create trigger coaching_plan_jobs_set_updated_at
before update on public.coaching_plan_jobs
for each row
execute function public.set_coaching_plan_jobs_updated_at();
