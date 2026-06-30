-- Coach plan review gate: generated plans wait in 'pending_review' until a
-- coach approves them. Adds the new status value plus review audit columns.

alter table public.coaching_plan_jobs
  drop constraint if exists coaching_plan_jobs_status_check;

alter table public.coaching_plan_jobs
  add constraint coaching_plan_jobs_status_check
  check (status in ('queued', 'generating', 'pending_review', 'ready', 'failed'));

alter table public.coaching_plan_jobs
  add column if not exists reviewed_at timestamptz;

alter table public.coaching_plan_jobs
  add column if not exists approved_by uuid
  references public.coaching_coaches(id) on delete set null;

create index if not exists idx_coaching_plan_jobs_pending_review
  on public.coaching_plan_jobs(coach_id, created_at desc)
  where status = 'pending_review';
