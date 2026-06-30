-- Per-profile mute toggles for coaching chat channels.
create table if not exists coaching_chat_mutes (
  profile_id uuid not null,
  coach_id   text not null,
  chat_kind  text not null check (chat_kind in ('announcement', 'general', 'ask', 'direct')),
  muted      boolean not null default true,
  updated_at timestamptz not null default now(),
  primary key (profile_id, coach_id, chat_kind)
);

alter table coaching_chat_mutes enable row level security;
alter table coaching_chat_mutes force row level security;
revoke all on coaching_chat_mutes from anon, authenticated;
