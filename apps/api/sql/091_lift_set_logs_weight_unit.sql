-- Respect weightUnit/weight_unit on completed workout sets when mirroring into
-- lift_set_logs. Previously logged kg values were stored as if they were lbs
-- (e.g. 70 kg → weight_lbs 70 instead of ~154), breaking "last time" hints.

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
