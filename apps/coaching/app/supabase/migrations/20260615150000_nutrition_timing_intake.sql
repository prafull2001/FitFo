-- Deeper nutrition + meal-timing intake fields.
--
-- These let the meal recommender match a client's real life: how many meals
-- actually work for them, when they can eat (work constraints), and when they
-- train, so carbohydrate timing can be placed around the workout window.

alter table intake_responses add column if not exists meals_per_day_pref int;
alter table intake_responses add column if not exists workout_time_of_day text;   -- early_morning | morning | midday | afternoon | evening | varies
alter table intake_responses add column if not exists earliest_meal_time text;    -- e.g. 07:00, or a band
alter table intake_responses add column if not exists latest_meal_time text;
alter table intake_responses add column if not exists eating_constraints text;     -- free notes: work limits, fasting window, etc

comment on column intake_responses.workout_time_of_day is
  'When the client usually trains. Drives peri-workout carb timing in meal-recommend.';
comment on column intake_responses.meals_per_day_pref is
  'How many meals realistically work for this client (2-5). Drives the per-meal split.';
