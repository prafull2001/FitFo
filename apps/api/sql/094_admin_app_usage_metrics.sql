-- Weekly active users for the admin business dashboard.
-- Counts distinct users with real app activity in rolling 7-day windows
-- (workouts, saves, schedules, live sessions, set logs). Not PostHog — SDK
-- coverage is incomplete for most installs.

create or replace function public.admin_app_usage_metrics()
returns table (
  weekly_active_users bigint,
  prior_weekly_active_users bigint,
  total_users bigint
)
language sql
stable
as $$
  with activity as (
    select user_id, occurred_at
    from (
      select
        cw.user_id,
        greatest(
          coalesce(cw.completed_at, cw.created_at),
          coalesce(cw.updated_at, cw.created_at)
        ) as occurred_at
      from public.completed_workouts cw

      union all

      select
        sw.user_id,
        greatest(
          coalesce(sw.saved_at, sw.created_at),
          coalesce(sw.updated_at, sw.created_at)
        ) as occurred_at
      from public.saved_workouts sw

      union all

      select
        sch.user_id,
        greatest(sch.created_at, sch.updated_at) as occurred_at
      from public.scheduled_workouts sch

      union all

      select aws.user_id, aws.last_seen_at as occurred_at
      from public.active_workout_sessions aws

      union all

      select lsl.user_id, lsl.recorded_at as occurred_at
      from public.lift_set_logs lsl
    ) events
    where occurred_at >= now() - interval '14 days'
  )
  select
    count(distinct user_id) filter (
      where occurred_at >= now() - interval '7 days'
    )::bigint as weekly_active_users,
    count(distinct user_id) filter (
      where occurred_at >= now() - interval '14 days'
        and occurred_at < now() - interval '7 days'
    )::bigint as prior_weekly_active_users,
    (select count(*)::bigint from public.profiles) as total_users
  from activity;
$$;

grant execute on function public.admin_app_usage_metrics()
  to service_role;
