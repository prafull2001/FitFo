-- Coach-issued timed mutes for participants in a coach's live stream chat.
-- A muted participant can still watch and listen but cannot post in live chat.
-- Keyed on the session host's coach_id so duo co-hosts share one mute list.
-- muted_until null = muted forever (until a coach unmutes).

create table if not exists public.coaching_live_chat_mutes (
  coach_id    uuid not null references public.coaching_coaches(id) on delete cascade,
  user_id     uuid not null,
  muted_until timestamptz,
  muted_by    uuid,
  reason      text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  primary key (coach_id, user_id)
);

create index if not exists coaching_live_chat_mutes_coach_idx
  on public.coaching_live_chat_mutes (coach_id);

alter table public.coaching_live_chat_mutes enable row level security;
alter table public.coaching_live_chat_mutes force row level security;
revoke all on public.coaching_live_chat_mutes from anon, authenticated;

comment on table public.coaching_live_chat_mutes is
  'Coach moderation: timed chat mutes for participants in live stream chat. Keyed on host coach_id (shared by duo co-hosts). muted_until null = indefinite.';
