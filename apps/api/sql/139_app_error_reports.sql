-- Mobile / client error reports (TestFlight crash screen, etc.).
-- Public writes via API service role; status page reads hourly aggregates.

create extension if not exists pgcrypto;

create table if not exists public.app_error_reports (
  id uuid primary key default gen_random_uuid(),
  error_type text not null,
  error_message text,
  error_stack text,
  app_version text,
  platform text,
  device_model text,
  device_os_version text,
  approximate_area text,
  user_id uuid,
  user_agent text,
  support_notified boolean not null default false,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists app_error_reports_created_idx
  on public.app_error_reports (created_at desc);
create index if not exists app_error_reports_type_created_idx
  on public.app_error_reports (error_type, created_at desc);
create index if not exists app_error_reports_user_created_idx
  on public.app_error_reports (user_id, created_at desc)
  where user_id is not null;

alter table if exists public.app_error_reports enable row level security;
