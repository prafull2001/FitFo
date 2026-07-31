-- Pre-call reminders for scheduled 1:1s.
--
-- The reminder job runs on an interval, so it needs a durable marker to know
-- a row has already been nudged. Without this a restart mid-window would
-- re-notify everyone whose call is still approaching.
--
-- Nullable and unset for existing rows: anything already booked simply gets
-- its reminder the first time the job sees it inside the window.
--
-- Safe to re-run.

alter table public.coaching_scheduled_calls
  add column if not exists reminder_sent_at timestamptz;

comment on column public.coaching_scheduled_calls.reminder_sent_at is
  'When the pre-call reminder push went out. Null means not yet reminded. '
  'Cleared on reschedule so the new time gets its own reminder.';

-- The job asks "confirmed, starting soon, not yet reminded" every few minutes,
-- so keep that lookup off a sequential scan as the table grows.
create index if not exists coaching_scheduled_calls_reminder_due_idx
  on public.coaching_scheduled_calls (scheduled_start_at)
  where status = 'confirmed' and reminder_sent_at is null;
