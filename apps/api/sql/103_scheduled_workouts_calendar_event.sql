-- Device calendar event backing a scheduled workout (expo-calendar event ID),
-- set client-side after the app mirrors the schedule into the user's calendar
-- so reschedules/cancellations can update or remove the right event.

alter table public.scheduled_workouts
  add column if not exists calendar_event_id text;
