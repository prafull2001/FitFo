-- Cached public Instagram profile snapshots + per-profile lookup status.
-- ``instagram_status`` means "lookup result at save time", not ownership proof.

create table if not exists public.instagram_profiles (
  id uuid primary key default gen_random_uuid(),
  username text unique not null,
  display_name text,
  profile_picture_url text,
  followers_count integer,
  following_count integer,
  posts_count integer,
  bio text,
  is_private boolean,
  is_verified_on_instagram boolean,
  raw_data jsonb,
  last_checked_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists instagram_profiles_username_lower_idx
  on public.instagram_profiles (lower(username));

alter table public.profiles
  add column if not exists instagram_status text not null default 'none';

alter table public.profiles
  drop constraint if exists profiles_instagram_status_check;

alter table public.profiles
  add constraint profiles_instagram_status_check
  check (instagram_status in ('none', 'valid', 'invalid', 'unavailable'));
