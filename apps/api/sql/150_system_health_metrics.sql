-- Lightweight hourly counters used by the public FitFo health score.
-- API processes batch increments in memory, so this does not write once per request.

create table if not exists public.system_health_hourly (
  hour_start timestamptz primary key,
  api_requests bigint not null default 0,
  api_server_errors bigint not null default 0,
  successful_logins bigint not null default 0,
  updated_at timestamptz not null default timezone('utc', now())
);

alter table public.system_health_hourly enable row level security;

create or replace function public.increment_system_health_hour(
  p_hour_start timestamptz,
  p_api_requests bigint,
  p_api_server_errors bigint,
  p_successful_logins bigint
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.system_health_hourly (
    hour_start,
    api_requests,
    api_server_errors,
    successful_logins
  )
  values (
    date_trunc('hour', p_hour_start),
    greatest(p_api_requests, 0),
    greatest(p_api_server_errors, 0),
    greatest(p_successful_logins, 0)
  )
  on conflict (hour_start) do update set
    api_requests = system_health_hourly.api_requests + excluded.api_requests,
    api_server_errors = system_health_hourly.api_server_errors + excluded.api_server_errors,
    successful_logins = system_health_hourly.successful_logins + excluded.successful_logins,
    updated_at = timezone('utc', now());
end;
$$;

revoke all on function public.increment_system_health_hour(timestamptz, bigint, bigint, bigint)
  from public, anon, authenticated;
grant execute on function public.increment_system_health_hour(timestamptz, bigint, bigint, bigint)
  to service_role;
