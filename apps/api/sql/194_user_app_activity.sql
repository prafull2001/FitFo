-- Track each user's latest native app version from authenticated API traffic.
-- Used for admin adoption (newest version ÷ active users in last N days).

create table if not exists public.user_app_activity (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  app_version text not null,
  platform text,
  last_seen_at timestamptz not null default timezone('utc', now()),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint user_app_activity_version_len check (char_length(app_version) between 1 and 40),
  constraint user_app_activity_platform_check check (
    platform is null or platform in ('ios', 'android', 'web', 'unknown')
  )
);

create index if not exists user_app_activity_last_seen_at_idx
  on public.user_app_activity (last_seen_at desc);

create index if not exists user_app_activity_version_seen_idx
  on public.user_app_activity (app_version, last_seen_at desc);

comment on table public.user_app_activity is
  'Latest app version/platform seen on authenticated mobile API requests.';

-- Per-version active users in a rolling window (default 30 days).
create or replace function public.admin_app_version_breakdown(p_days int default 30)
returns table (
  app_version text,
  platform text,
  users bigint
)
language sql
stable
as $$
  select
    a.app_version,
    coalesce(nullif(trim(a.platform), ''), 'unknown') as platform,
    count(*)::bigint as users
  from public.user_app_activity a
  where a.last_seen_at >= timezone('utc', now()) - make_interval(days => greatest(1, least(coalesce(p_days, 30), 365)))
  group by a.app_version, coalesce(nullif(trim(a.platform), ''), 'unknown')
  order by users desc, a.app_version desc;
$$;

grant execute on function public.admin_app_version_breakdown(int)
  to service_role;

grant select, insert, update on public.user_app_activity to service_role;
