create extension if not exists pgcrypto;

create table if not exists public.friend_challenges (
  id uuid primary key default gen_random_uuid(),
  challenger_user_id uuid not null references public.profiles (id) on delete cascade,
  challenged_user_id uuid not null references public.profiles (id) on delete cascade,
  challenge_type text not null,
  status text not null default 'pending',
  exercise_name text,
  target_weight_lbs numeric(8, 2),
  target_percent_increase numeric(6, 2),
  challenger_baseline_weight_lbs numeric(8, 2),
  challenged_baseline_weight_lbs numeric(8, 2),
  challenger_progress jsonb not null default '{}'::jsonb,
  challenged_progress jsonb not null default '{}'::jsonb,
  winner_user_id uuid references public.profiles (id) on delete set null,
  message text,
  starts_at timestamptz,
  ends_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint friend_challenges_users_distinct check (
    challenger_user_id <> challenged_user_id
  ),
  constraint friend_challenges_type_check check (
    challenge_type in ('workout_count_week', 'exercise_pr_percent', 'exercise_weight')
  ),
  constraint friend_challenges_status_check check (
    status in ('pending', 'active', 'completed', 'declined', 'expired', 'cancelled')
  )
);

create index if not exists friend_challenges_challenger_idx
  on public.friend_challenges (challenger_user_id, created_at desc);

create index if not exists friend_challenges_challenged_idx
  on public.friend_challenges (challenged_user_id, created_at desc);

create index if not exists friend_challenges_active_idx
  on public.friend_challenges (status, ends_at)
  where status = 'active';

create or replace function public.set_friend_challenges_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = timezone('utc', now());
  return new;
end;
$$;

drop trigger if exists friend_challenges_set_updated_at on public.friend_challenges;

create trigger friend_challenges_set_updated_at
before update on public.friend_challenges
for each row
execute function public.set_friend_challenges_updated_at();

alter table public.friend_challenges enable row level security;
