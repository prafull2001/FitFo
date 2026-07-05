-- Exercise suggestions (public /exercise-suggestion form on apps/web).
--
-- One row per submission. Only the exercise name is required; everything else
-- mirrors the public.exercises catalog columns so an approved suggestion can be
-- promoted into the catalog with minimal re-typing. The public form writes
-- through the backend service role, so RLS is deny-all (same pattern as
-- cancellation_feedback).

create extension if not exists pgcrypto;

create table if not exists public.exercise_suggestions (
  id uuid primary key default gen_random_uuid(),
  -- The only required field on the form.
  name text not null,
  -- Coarse groups the exercise hits (chest/back/shoulders/arms/legs/core/...).
  muscle_groups text[] not null default '{}',
  equipment text[] not null default '{}',
  movement text,               -- compound | isolation | cardio | mobility | stability
  unilateral boolean,          -- one side at a time?
  default_sets int,
  default_reps int,
  default_rest_sec int,
  step_instructions text,      -- how to do it
  benefits text,               -- why it's great
  common_mistakes text,
  about text,                  -- anything else
  media_url text,              -- link to an image/video of the exercise
  submitter_email text,        -- optional, for credit / follow-up
  status text not null default 'new'
    check (status in ('new', 'reviewed', 'added', 'rejected')),
  user_agent text,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists exercise_suggestions_created_idx
  on public.exercise_suggestions (created_at desc);
create index if not exists exercise_suggestions_status_idx
  on public.exercise_suggestions (status, created_at desc);

-- Deny-all: anon/authenticated have no access; the backend service role
-- bypasses RLS so every write flows through the API (POST
-- /feedback/exercise-suggestion) and every admin read through
-- GET /admin/users/exercise-suggestions.
alter table if exists public.exercise_suggestions enable row level security;
drop policy if exists exercise_suggestions_public_insert
  on public.exercise_suggestions;
drop function if exists public.admin_list_exercise_suggestions(text, int, int);
