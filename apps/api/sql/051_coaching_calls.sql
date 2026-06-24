-- Coach calls setup.
--
-- The simplest "calls" model: a coach pastes their own booking link (Calendly,
-- Cal.com, Zoom, Google Meet, etc.) plus a short cadence note ("Weekly 30-min
-- check-in call"). We store it on the coach row so it can be surfaced to clients
-- later. No native scheduling yet — just the coach-configured link + note.

alter table public.coaching_coaches
  add column if not exists calls_enabled boolean not null default false,
  add column if not exists calls_booking_url text,
  add column if not exists calls_note text;

comment on column public.coaching_coaches.calls_enabled is
  'When true, the coach offers calls and the booking link/note should be shown to clients.';
comment on column public.coaching_coaches.calls_booking_url is
  'Coach-provided booking/meeting link for calls (Calendly, Cal.com, Zoom, Google Meet, etc.).';
comment on column public.coaching_coaches.calls_note is
  'Short cadence/description of the calls offered, e.g. "Weekly 30-min check-in call".';
