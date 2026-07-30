-- 227: Creator challenges run on 1-week windows (was 30 days).
-- Retitles the five welcome-creator shelf challenges and snaps active
-- official public challenges to a 7-day end_at from their current start.

begin;

update public.challenges
set
  title = 'One Million Pound Week',
  description = 'Stack total volume with everyone in the challenge until we move a million pounds together. Every logged set counts.',
  end_at = date_trunc('day', coalesce(start_at, now())) + interval '7 days',
  target_value = 1000000
where seed_key = 'public_million_pound_month';

update public.challenges
set
  description = 'The lifting 5k. Log 100 total bench press reps this week — any weight, any set.',
  end_at = date_trunc('day', coalesce(start_at, now())) + interval '7 days'
where seed_key = 'public_100_bench_reps';

update public.challenges
set
  title = '5 Sessions This Week',
  description = 'Show up five times this week. Consistency challenge — every completed workout moves you up.',
  target_value = 5,
  end_at = date_trunc('day', coalesce(start_at, now())) + interval '7 days'
where seed_key = 'public_20_sessions';

update public.challenges
set
  description = 'Get a 225 lb bench press on the board this week. Race everyone else to the plate milestone.',
  end_at = date_trunc('day', coalesce(start_at, now())) + interval '7 days'
where seed_key = 'public_225_bench_club';

update public.challenges
set
  description = 'Half a million pounds of squats and leg work this week, together. For people who do not skip it.',
  end_at = date_trunc('day', coalesce(start_at, now())) + interval '7 days'
where seed_key = 'public_leg_day_grinders';

-- Any other official public seeds still on a long window → 7 days.
update public.challenges
set end_at = date_trunc('day', coalesce(start_at, now())) + interval '7 days'
where scope = 'macro_public'
  and is_official = true
  and seed_key is not null
  and end_at is not null
  and end_at > date_trunc('day', coalesce(start_at, now())) + interval '8 days';

commit;
