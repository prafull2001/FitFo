-- Track browser guests on public webinar/lives and index open attendance rows
-- so we can stamp left_at when a viewer leaves (not only when the host ends).

alter table public.coaching_live_attendees
  add column if not exists guest_id text;

comment on column public.coaching_live_attendees.guest_id is
  'Browser guest UUID for public live joins without a FitFo profile. Mutually exclusive with user_id for audience rows.';

create index if not exists coaching_live_attendees_guest_idx
  on public.coaching_live_attendees (session_id, guest_id)
  where guest_id is not null;

create index if not exists coaching_live_attendees_open_idx
  on public.coaching_live_attendees (session_id, left_at)
  where left_at is null;
