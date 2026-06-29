-- Allow multiple check-ins per coach cadence window (e.g. several in one week)
-- while the API enforces at most one submission per client per calendar day.

drop index if exists coaching_checkins_client_week_uidx;

create index if not exists coaching_checkins_client_submitted_idx
  on public.coaching_checkins (client_id, submitted_at desc);

create index if not exists coaching_checkins_client_period_idx
  on public.coaching_checkins (client_id, week_start_date desc);
