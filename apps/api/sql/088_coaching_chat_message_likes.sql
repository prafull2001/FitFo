-- Likes on native coaching chat messages (shared rooms + direct threads).

create table if not exists public.coaching_chat_message_likes (
  message_id  uuid not null references public.coaching_chat_messages(id) on delete cascade,
  profile_id  uuid,
  coach_id    uuid references public.coaching_coaches(id) on delete cascade,
  created_at  timestamptz not null default now(),
  constraint coaching_chat_message_likes_one_liker
    check (
      (profile_id is not null and coach_id is null)
      or (profile_id is null and coach_id is not null)
    )
);

create unique index if not exists ux_coaching_chat_message_likes_profile
  on public.coaching_chat_message_likes (message_id, profile_id)
  where profile_id is not null;

create unique index if not exists ux_coaching_chat_message_likes_coach
  on public.coaching_chat_message_likes (message_id, coach_id)
  where coach_id is not null;

create index if not exists idx_coaching_chat_message_likes_message
  on public.coaching_chat_message_likes (message_id);

alter table public.coaching_chat_message_likes enable row level security;
alter table public.coaching_chat_message_likes force row level security;
revoke all on public.coaching_chat_message_likes from anon, authenticated;

comment on table public.coaching_chat_message_likes is
  'Per-message likes from members (profile_id) or coaches (coach_id).';
