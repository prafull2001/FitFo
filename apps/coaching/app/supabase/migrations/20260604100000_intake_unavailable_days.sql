-- Default unavailable training days captured at intake. Per-week overrides
-- live in weekly_plans.days_unavailable_training. This is the baseline the
-- program-generate uses when laying out the 4-week cycle.

alter table intake_responses
  add column if not exists unavailable_training_days jsonb;

comment on column intake_responses.unavailable_training_days is 'Default weekday strings the client cannot train. ["mon","sun"] etc.';
