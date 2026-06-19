-- Intake form change (Ethan): replace the "eating pattern" question with a
-- "how many snacks a day?" question. Add the column the new question writes to.
-- eating_pattern stays on the table (no destructive drop) but is no longer
-- collected at intake.
alter table public.intake_responses add column if not exists snacks_per_day integer;
