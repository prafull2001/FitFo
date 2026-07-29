-- Ops: Annastasia Dell (@annastasiadell)
-- user_id: 3024d45c-ee11-4750-b31c-e384d046a0d6
-- Issues: (1) Upper B / Lower B show incomplete (2) Back squat PR at 10090 lb
-- Later inverse ticket (week-2 A/B swap): see fix_annastasia_dell_week2_ab_swap.sql
-- Run in Supabase SQL editor. Inspect first, then apply updates.

-- ── 1. Inspect recent history ───────────────────────────────────────────────
select id, title, completed_at, started_at
from public.completed_workouts
where user_id = '3024d45c-ee11-4750-b31c-e384d046a0d6'
  and completed_at > now() - interval '14 days'
order by completed_at desc;

-- Absurd / concat weights (expect ~10090 on back squat)
select
  l.id,
  l.exercise_name,
  l.weight_lbs,
  l.reps,
  l.recorded_at,
  l.completed_workout_id,
  w.title as workout_title
from public.lift_set_logs l
left join public.completed_workouts w on w.id = l.completed_workout_id
where l.user_id = '3024d45c-ee11-4750-b31c-e384d046a0d6'
  and l.weight_lbs is not null
  and l.weight_lbs >= 1000
order by l.weight_lbs desc, l.recorded_at desc;

-- Calendar rows still "scheduled"?
select id, title, scheduled_for, status, badge_label, meta_right
from public.scheduled_workouts
where user_id = '3024d45c-ee11-4750-b31c-e384d046a0d6'
  and (
    title ilike '%Upper B%'
    or title ilike '%Lower B%'
    or badge_label = 'Coaching'
  )
  and scheduled_for > now() - interval '14 days'
order by scheduled_for desc;

-- Coaching client + recent sessions (plan Done lives here)
select c.id as client_id, c.status, c.profile_id
from public.coaching_clients c
where c.profile_id = '3024d45c-ee11-4750-b31c-e384d046a0d6';

select
  s.id,
  s.day,
  s.completed_at,
  s.notes
from public.coaching_workout_sessions s
join public.coaching_clients c on c.id = s.client_id
where c.profile_id = '3024d45c-ee11-4750-b31c-e384d046a0d6'
order by s.completed_at desc nulls last
limit 40;

-- ── 2. Fix 10090 → 100 (back squat) ───────────────────────────────────────
-- Prefer exact match; adjust if inspect shows a different absurd value.
-- Also patch the JSON on completed_workouts so re-propagation / history UI match.

-- lift_set_logs
update public.lift_set_logs
set weight_lbs = 100
where user_id = '3024d45c-ee11-4750-b31c-e384d046a0d6'
  and weight_lbs = 10090
  and lower(exercise_name) like '%squat%';

-- completed_workouts.exercises JSON: replace loggedWeight "10090" → "100"
with target as (
  select id, exercises
  from public.completed_workouts
  where user_id = '3024d45c-ee11-4750-b31c-e384d046a0d6'
    and exercises::text like '%10090%'
),
rewritten as (
  select
    t.id,
    (
      select jsonb_agg(
        case
          when jsonb_typeof(ex->'sets') = 'array' then
            jsonb_set(
              ex,
              '{sets}',
              (
                select coalesce(jsonb_agg(
                  case
                    when set_elem->>'loggedWeight' = '10090'
                      then set_elem || jsonb_build_object('loggedWeight', '100')
                    else set_elem
                  end
                ), '[]'::jsonb)
                from jsonb_array_elements(ex->'sets') as set_elem
              )
            )
          else ex
        end
        order by ordinality
      )
      from jsonb_array_elements(coalesce(t.exercises, '[]'::jsonb))
        with ordinality as arr(ex, ordinality)
    ) as exercises
  from target t
)
update public.completed_workouts w
set exercises = r.exercises
from rewritten r
where w.id = r.id;

-- Verify PR snapshot will drop 10090 (view is derived from lift_set_logs)
select
  exercise_name,
  max(weight_lbs) as max_weight_lbs
from public.lift_set_logs
where user_id = '3024d45c-ee11-4750-b31c-e384d046a0d6'
  and lower(exercise_name) like '%squat%'
group by exercise_name;

-- ── 3. Mark Upper B / Lower B complete on coaching plan (if history exists) ─
-- After inspect: if completed_workouts has Upper B / Lower B but
-- coaching_workout_sessions is missing those days, either:
--   a) Ask her to open the app on a build with 7-day heal (auto), or
--   b) Manually insert via coach dashboard "Mark done", or
--   c) Call POST /coaching/client/workout-complete with her token, or
--   d) Insert coaching_workout_sessions rows with correct week/day/name notes
--      (needs her current program week from coaching_clients / program state).
-- Do not guess week/day — pull from inspect + her current program plan.
