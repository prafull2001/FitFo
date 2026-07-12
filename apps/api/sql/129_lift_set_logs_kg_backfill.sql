-- Backfill lift_set_logs where kg values were stored as if they were lbs
-- (e.g. 50 kg logged → weight_lbs 50 → displayed as ~22.7 kg after lbs→kg).
-- Migration 091 fixed the insert trigger going forward; this repairs history.

create or replace function public.completed_workouts_propagate_lift_set_logs()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  exercise_elem jsonb;
  set_elem jsonb;
  raw_name text;
  exercise_display text;
  exercise_key text;
  set_ord integer;
  is_timed boolean;
  weight_txt text;
  weight_val numeric;
  weight_unit text;
  reps_txt text;
  reps_val integer;
begin
  for exercise_elem in select jsonb_array_elements(coalesce(new.exercises, '[]'::jsonb))
  loop
    raw_name := trim(coalesce(exercise_elem->>'name', ''));
    if length(raw_name) = 0 then
      continue;
    end if;

    exercise_display := raw_name;
    exercise_key := lower(regexp_replace(raw_name, '\s+', ' ', 'g'));

    set_ord := 0;
    for set_elem in select jsonb_array_elements(coalesce(exercise_elem->'sets', '[]'::jsonb))
    loop
      set_ord := set_ord + 1;

      if not coalesce((set_elem->>'completed')::boolean, false) then
        continue;
      end if;

      weight_unit := lower(trim(coalesce(
        set_elem->>'weightUnit',
        set_elem->>'weight_unit',
        'lb'
      )));

      is_timed := (set_elem->'targetDurationSec') is not null
        and jsonb_typeof(set_elem->'targetDurationSec') <> 'null';

      if is_timed then
        reps_txt := trim(coalesce(set_elem->>'loggedReps', ''));
        if reps_txt is null or reps_txt !~ '^[0-9]+$' then
          continue;
        end if;
        reps_val := reps_txt::integer;
        if reps_val < 0 then
          continue;
        end if;

        weight_txt := trim(coalesce(set_elem->>'loggedWeight', ''));
        if weight_txt ~ '^[0-9]+\.?[0-9]*$' then
          weight_val := weight_txt::numeric;
          if weight_val <= 0 then
            weight_val := null;
          elsif weight_unit = 'kg' then
            weight_val := round((weight_val * 2.2046226218)::numeric, 2);
          end if;
        else
          weight_val := null;
        end if;

        insert into public.lift_set_logs (
          user_id,
          completed_workout_id,
          exercise_name,
          exercise_key,
          set_position,
          weight_lbs,
          reps,
          duration_sec,
          recorded_at
        ) values (
          new.user_id,
          new.id,
          exercise_display,
          exercise_key,
          set_ord,
          weight_val,
          null,
          reps_val,
          new.completed_at
        );
      else
        weight_txt := trim(coalesce(set_elem->>'loggedWeight', ''));
        if weight_txt is null or weight_txt !~ '^[0-9]+\.?[0-9]*$' then
          continue;
        end if;
        weight_val := weight_txt::numeric;
        if weight_val <= 0 then
          continue;
        end if;
        if weight_unit = 'kg' then
          weight_val := round((weight_val * 2.2046226218)::numeric, 2);
        end if;

        reps_txt := trim(coalesce(set_elem->>'loggedReps', ''));
        reps_val := null;
        if reps_txt is not null and reps_txt <> '' and reps_txt ~ '^[0-9]+$' then
          reps_val := reps_txt::integer;
        end if;

        insert into public.lift_set_logs (
          user_id,
          completed_workout_id,
          exercise_name,
          exercise_key,
          set_position,
          weight_lbs,
          reps,
          duration_sec,
          recorded_at
        ) values (
          new.user_id,
          new.id,
          exercise_display,
          exercise_key,
          set_ord,
          weight_val,
          reps_val,
          null,
          new.completed_at
        );
      end if;
    end loop;
  end loop;

  return new;
end;
$$;

with workout_set_rows as (
  select
    l.id as log_id,
    l.weight_lbs as stored_weight_lbs,
    trim(coalesce(set_elem->>'loggedWeight', '')) as weight_txt,
    lower(trim(coalesce(
      set_elem->>'weightUnit',
      set_elem->>'weight_unit',
      ''
    ))) as weight_unit
  from public.lift_set_logs l
  inner join public.completed_workouts cw on cw.id = l.completed_workout_id
  cross join lateral jsonb_array_elements(coalesce(cw.exercises, '[]'::jsonb)) as exercise_elem
  cross join lateral jsonb_array_elements(coalesce(exercise_elem->'sets', '[]'::jsonb))
    with ordinality as set_rows(set_elem, set_ord)
  where lower(regexp_replace(trim(coalesce(exercise_elem->>'name', '')), '\s+', ' ', 'g')) = l.exercise_key
    and set_ord::integer = l.set_position
    and coalesce((set_elem->>'completed')::boolean, false)
    and trim(coalesce(set_elem->>'loggedWeight', '')) ~ '^[0-9]+\.?[0-9]*$'
    and l.weight_lbs is not null
    and l.weight_lbs > 0
),
user_unit_signal as (
  select
    cw.user_id,
    count(*) filter (where ws.weight_unit = 'kg') as kg_sets,
    count(*) filter (where ws.weight_unit in ('lb', 'lbs')) as lb_sets
  from public.completed_workouts cw
  cross join lateral jsonb_array_elements(coalesce(cw.exercises, '[]'::jsonb)) as exercise_elem
  cross join lateral jsonb_array_elements(coalesce(exercise_elem->'sets', '[]'::jsonb)) as set_elem
  cross join lateral (
    select lower(trim(coalesce(
      set_elem->>'weightUnit',
      set_elem->>'weight_unit',
      ''
    ))) as weight_unit
  ) ws
  where coalesce((set_elem->>'completed')::boolean, false)
    and trim(coalesce(set_elem->>'loggedWeight', '')) ~ '^[0-9]+\.?[0-9]*$'
  group by cw.user_id
),
metric_users as (
  select user_id
  from user_unit_signal
  where kg_sets > 0
    and kg_sets >= lb_sets
),
fixes as (
  select
    ws.log_id,
    round((ws.weight_txt::numeric * 2.2046226218)::numeric, 2) as corrected_weight_lbs
  from workout_set_rows ws
  inner join public.lift_set_logs l on l.id = ws.log_id
  inner join public.completed_workouts cw on cw.id = l.completed_workout_id
  where ws.stored_weight_lbs = ws.weight_txt::numeric
    -- Junk-data guard: skip corrections that would violate
    -- lift_set_logs_weight_lbs_check (> 0 and <= 15000). Absurd logged values
    -- (e.g. "7425") stay as-is rather than aborting the whole backfill.
    and round((ws.weight_txt::numeric * 2.2046226218)::numeric, 2) <= 15000
    and (
      ws.weight_unit = 'kg'
      or (
        ws.weight_unit = ''
        and exists (
          select 1
          from metric_users mu
          where mu.user_id = cw.user_id
        )
      )
    )
)
update public.lift_set_logs l
set weight_lbs = fixes.corrected_weight_lbs
from fixes
where l.id = fixes.log_id
  and fixes.corrected_weight_lbs is distinct from l.weight_lbs;
