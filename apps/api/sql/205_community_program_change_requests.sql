-- Member-submitted change requests for the $30 community program.
-- Requests are persisted before email delivery and limited to one per rolling
-- 24-hour period at the database layer.

create extension if not exists pgcrypto;

create table if not exists public.community_program_change_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  user_program_id uuid not null
    references public.community_user_programs (id) on delete cascade,
  message text not null check (
    char_length(message) between 10 and 2000
  ),
  photo_urls jsonb not null default '[]'::jsonb
    check (
      jsonb_typeof(photo_urls) = 'array'
      and jsonb_array_length(photo_urls) <= 4
    ),
  program_snapshot jsonb not null default '{}'::jsonb
    check (jsonb_typeof(program_snapshot) = 'object'),
  email_status text not null default 'pending'
    check (email_status in ('pending', 'sent', 'failed')),
  email_error text null,
  emailed_at timestamptz null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists community_change_requests_user_created_idx
  on public.community_program_change_requests (user_id, created_at desc);

create or replace function public.enforce_community_change_request_cooldown()
returns trigger
language plpgsql
as $$
begin
  -- Serialize submissions for one member so concurrent requests cannot bypass
  -- the rolling cooldown.
  perform pg_advisory_xact_lock(hashtextextended(new.user_id::text, 0));
  if exists (
    select 1
    from public.community_program_change_requests existing
    where existing.user_id = new.user_id
      and existing.created_at > new.created_at - interval '24 hours'
  ) then
    raise exception 'community_change_request_daily_limit';
  end if;
  return new;
end;
$$;

drop trigger if exists community_change_request_cooldown
  on public.community_program_change_requests;
create trigger community_change_request_cooldown
before insert on public.community_program_change_requests
for each row execute function public.enforce_community_change_request_cooldown();

drop trigger if exists community_program_change_requests_updated_at
  on public.community_program_change_requests;
create trigger community_program_change_requests_updated_at
before update on public.community_program_change_requests
for each row execute function public.set_community_programming_updated_at();

alter table public.community_program_change_requests enable row level security;
revoke all on table public.community_program_change_requests
  from anon, authenticated;
