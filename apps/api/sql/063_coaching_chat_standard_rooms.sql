-- Standard coaching chat channels: announcements, general, ask (+ existing private).
-- Safe to re-run.

alter table public.coaching_chat_rooms
  drop constraint if exists coaching_chat_rooms_room_type_check;

alter table public.coaching_chat_rooms
  add constraint coaching_chat_rooms_room_type_check
  check (room_type in (
    'group',
    'community',
    'announcement',
    'general',
    'ask',
    'private'
  ));

-- One shared room per coach per type (announcements / general / ask).
create unique index if not exists coaching_chat_rooms_coach_shared_type_uidx
  on public.coaching_chat_rooms (coach_id, room_type)
  where client_id is null
    and archived_at is null
    and room_type in ('announcement', 'general', 'ask', 'community');
