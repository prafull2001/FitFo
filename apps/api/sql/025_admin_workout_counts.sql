-- Batch function to count completed workouts per user for the admin dashboard.
-- Accepts an array of user UUIDs so we can fetch counts in a single round-trip.

create or replace function public.admin_workout_counts(user_ids uuid[])
returns table(user_id uuid, count bigint)
language sql
stable
as $$
  select cw.user_id, count(*)::bigint
  from public.completed_workouts cw
  where cw.user_id = any(user_ids)
  group by cw.user_id;
$$;
