-- Alternate login handles for athlete accounts. Lets support assign a backup
-- @username (or several) that resolve to the same profile for password login.
--
-- Safe to re-run.

create extension if not exists pgcrypto;

create table if not exists public.profile_username_aliases (
  id          uuid primary key default gen_random_uuid(),
  profile_id  uuid not null references public.profiles(id) on delete cascade,
  alias       text not null,
  created_at  timestamptz not null default now(),
  constraint profile_username_aliases_alias_format_chk
    check (alias ~ '^[a-z0-9]([a-z0-9_]{1,18}[a-z0-9])$')
);

create unique index if not exists profile_username_aliases_alias_key
  on public.profile_username_aliases (lower(alias));

create index if not exists profile_username_aliases_profile_idx
  on public.profile_username_aliases (profile_id, created_at desc);

comment on table public.profile_username_aliases is
  'Extra @handles that resolve to one athlete profile for username+password login.';
