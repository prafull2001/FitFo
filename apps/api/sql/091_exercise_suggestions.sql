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

alter table if exists public.exercise_suggestions enable row level security;

-- The public form on apps/web (Vercel) writes with the anon key — no service
-- key or env vars available there. Insert-only: there is deliberately NO
-- select/update/delete policy for anon, so the public key can never read the
-- queue, and submitters can't set a status other than 'new'.
drop policy if exists exercise_suggestions_public_insert
  on public.exercise_suggestions;
create policy exercise_suggestions_public_insert
  on public.exercise_suggestions
  for insert to anon
  with check (status = 'new');

-- Admin dashboard reads through this SECURITY DEFINER function. The shared
-- secret must match ADMIN_RPC_SECRET in apps/web/src/lib/supabaseSuggestions.ts.
create or replace function public.admin_list_exercise_suggestions(
  p_secret text,
  p_limit int default 200,
  p_offset int default 0
)
returns setof public.exercise_suggestions
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_secret is distinct from '4d0bf57cb8554915bbff02515fc6a27c331ca4e529f49198' then
    raise exception 'forbidden';
  end if;
  return query
    select *
    from public.exercise_suggestions
    order by created_at desc
    limit least(greatest(coalesce(p_limit, 200), 1), 1000)
    offset greatest(coalesce(p_offset, 0), 0);
end;
$$;

revoke all on function public.admin_list_exercise_suggestions(text, int, int) from public;
grant execute on function public.admin_list_exercise_suggestions(text, int, int) to anon;
