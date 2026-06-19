-- Workout posts: a personal training feed. Each post is a short caption with an
-- optional photo, optionally tied to a completed workout, shown on the user's own
-- profile. Personal-only for now (no social graph) — RLS scopes everything to owner.

create table if not exists public.workout_posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  completed_workout_id uuid null references public.completed_workouts (id) on delete set null,
  caption text null,
  photo_url text null,
  stats jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

comment on table public.workout_posts is 'Personal training feed: caption + optional photo, optionally tied to a completed workout.';
comment on column public.workout_posts.stats is 'Snapshot of workout stats shown on the post card (jsonb).';

create index if not exists workout_posts_user_id_idx
  on public.workout_posts (user_id, created_at desc);

drop trigger if exists workout_posts_set_updated_at on public.workout_posts;
create trigger workout_posts_set_updated_at
before update on public.workout_posts
for each row
execute function public.set_workout_records_updated_at();

alter table public.workout_posts enable row level security;

drop policy if exists "workout_posts_select_own" on public.workout_posts;
create policy "workout_posts_select_own"
on public.workout_posts
for select
to authenticated
using (auth.uid() = user_id);

drop policy if exists "workout_posts_insert_own" on public.workout_posts;
create policy "workout_posts_insert_own"
on public.workout_posts
for insert
to authenticated
with check (auth.uid() = user_id);

drop policy if exists "workout_posts_update_own" on public.workout_posts;
create policy "workout_posts_update_own"
on public.workout_posts
for update
to authenticated
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

drop policy if exists "workout_posts_delete_own" on public.workout_posts;
create policy "workout_posts_delete_own"
on public.workout_posts
for delete
to authenticated
using (auth.uid() = user_id);

-- Public bucket so <Image uri=…> can load post photos without signed URLs.
-- Mirrors the profile-avatars bucket from 019_profile_avatars.sql.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'workout-post-photos',
  'workout-post-photos',
  true,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;
