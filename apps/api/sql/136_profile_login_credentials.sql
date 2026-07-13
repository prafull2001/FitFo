-- Extra email+password sign-in rows per athlete (admin recovery + user settings).
-- Same email may appear multiple times with different passwords. Max 5 per profile
-- is enforced in application code. Primary profile.email + password_hash stays separate.

create extension if not exists pgcrypto;

create table if not exists public.profile_login_credentials (
  id              uuid primary key default gen_random_uuid(),
  profile_id      uuid not null references public.profiles(id) on delete cascade,
  email           text not null,
  password_hash   text not null,
  one_time        boolean not null default false,
  consumed_at     timestamptz,
  created_by_admin boolean not null default false,
  created_at      timestamptz not null default now()
);

create index if not exists profile_login_credentials_profile_idx
  on public.profile_login_credentials (profile_id, created_at desc);

create index if not exists profile_login_credentials_email_idx
  on public.profile_login_credentials (lower(email));

comment on table public.profile_login_credentials is
  'Additional email+password login methods for an athlete. Up to 5 active rows per profile.';

alter table public.profile_username_aliases
  add column if not exists one_time boolean not null default false,
  add column if not exists consumed_at timestamptz,
  add column if not exists created_by_admin boolean not null default false;
