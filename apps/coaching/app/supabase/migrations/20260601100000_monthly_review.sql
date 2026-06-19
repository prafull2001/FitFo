-- Loop R3: monthly client review (Mike, Domain expert).
--
-- The premium pricing on 1-on-1 falls apart by month 6 if there isn't a
-- deeper monthly review on top of weekly voice notes. This column lets
-- the coach mark when they last did one for each client; the Cohort row
-- surfaces "Due" at 28 days and "Overdue" at 35 days.

alter table clients
  add column if not exists last_monthly_review_at timestamptz;

-- Index makes the cohort scan + ORDER BY cheap when filtering for due.
create index if not exists clients_last_monthly_review_idx on clients(last_monthly_review_at);
