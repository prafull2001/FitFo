-- Intake: capture what the client's current daily intake has been doing to
-- their weight, and (if gaining or losing) the rate. Lets nutrition-generate
-- anchor the starting calorie target off the client's real maintenance instead
-- of a generic estimate. meals_per_day_pref already exists and now also accepts 1 (OMAD).

alter table intake_responses add column if not exists daily_intake_weight_effect text;       -- 'gain' | 'lose' | 'maintain'
alter table intake_responses add column if not exists weight_change_rate_lbs_per_week numeric; -- only when gain/lose

comment on column intake_responses.daily_intake_weight_effect is
  'What eating around estimated_daily_calories has been doing to the client''s weight: gain | lose | maintain.';
comment on column intake_responses.weight_change_rate_lbs_per_week is
  'Approx lbs/week the client has been gaining or losing at their current intake (set only when daily_intake_weight_effect is gain/lose).';
