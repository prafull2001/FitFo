-- Weekday-anchored scheduling. The intake now asks which specific days the
-- client can train (not just how many). We store the positive weekday list so
-- the program lays its sessions onto those exact weekdays across Today +
-- Calendar, instead of running on a sequential cycle-day model.
--
-- Slugs: 'mon','tue','wed','thu','fri','sat','sun'. sessions_per_week is still
-- derived = array_length(training_days). unavailable_training_days stays the
-- complement (diet + weekly-plan logic already reads it).

alter table clients add column if not exists training_days text[] default '{}'::text[];
alter table intake_responses add column if not exists training_days text[] default '{}'::text[];

comment on column clients.training_days is
  'Weekday slugs (mon..sun) the client trains on. Drives weekday-anchored program scheduling on Today + Calendar. Empty = fall back to sequential cycle-day scheduling.';
comment on column intake_responses.training_days is
  'Weekday slugs (mon..sun) the client said they can train, captured at intake.';
