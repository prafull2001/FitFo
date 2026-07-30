-- Coach application questions — extends public.coach_partner_applications
-- (created in 109_coach_partner_applications.sql) to back a NEW public form
-- at /coaching/applications on apps/web. The new form asks a different,
-- shorter set of questions than the original /coaching/apply form, so this
-- migration adds columns for the new answers and relaxes NOT NULL on the
-- legacy columns the new form does not collect. Both forms keep writing to
-- the same table; apps/api/app/routers/feedback.py handles the shape
-- difference (POST /feedback/coach-partner-application vs the new
-- POST /feedback/coach-application).
--
-- Safe to re-run.

alter table public.coach_partner_applications
  add column if not exists handle text;
alter table public.coach_partner_applications
  add column if not exists other_handles text;
alter table public.coach_partner_applications
  add column if not exists combined_following text;
alter table public.coach_partner_applications
  add column if not exists interest_level text;
alter table public.coach_partner_applications
  add column if not exists monthly_estimate text;
alter table public.coach_partner_applications
  add column if not exists plans_offered text;
alter table public.coach_partner_applications
  add column if not exists unique_value text;
alter table public.coach_partner_applications
  add column if not exists source text;

-- The new form does not collect these legacy-required fields. Dropping NOT
-- NULL on a column that is already nullable is a documented Postgres no-op
-- (no error), so these are plain, idempotent statements — no guard needed.
alter table public.coach_partner_applications
  alter column niche drop not null;
alter table public.coach_partner_applications
  alter column community_size drop not null;
alter table public.coach_partner_applications
  alter column why_fitfo drop not null;
alter table public.coach_partner_applications
  alter column community_plan drop not null;

create index if not exists coach_partner_applications_handle_idx
  on public.coach_partner_applications (lower(handle));
