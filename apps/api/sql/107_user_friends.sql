-- Friends added from the leaderboard; one-directional like a follow.

create table if not exists public.user_friends (
  user_id uuid not null references public.profiles (id) on delete cascade,
  friend_user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default timezone('utc', now()),
  primary key (user_id, friend_user_id),
  constraint user_friends_no_self check (user_id <> friend_user_id)
);

create index if not exists user_friends_friend_user_id_idx
  on public.user_friends (friend_user_id);

alter table public.user_friends enable row level security;

comment on table public.user_friends is
  'One-directional friend links: user_id added friend_user_id (e.g. from the leaderboard user sheet).';
