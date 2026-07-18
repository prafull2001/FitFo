-- Free-community chat moderation: reports + soft-delete audit fields.
-- Depends on 176_community_chat.sql. Safe to re-run.

alter table public.community_chat_messages
  add column if not exists removed_by uuid,
  add column if not exists removed_at timestamptz,
  add column if not exists removed_reason text;

create table if not exists public.community_chat_reports (
  id                uuid primary key default gen_random_uuid(),
  message_id        uuid not null references public.community_chat_messages(id) on delete cascade,
  reporter_profile_id uuid not null,
  reason            text not null default 'other'
                      check (reason in ('spam','harassment','hate','nsfw','other')),
  note              text,
  status            text not null default 'open'
                      check (status in ('open','reviewed','dismissed','actioned')),
  created_at        timestamptz not null default now(),
  unique (message_id, reporter_profile_id)
);

create index if not exists community_chat_reports_open_idx
  on public.community_chat_reports (status, created_at desc);

alter table public.community_chat_reports enable row level security;
alter table public.community_chat_reports force row level security;
revoke all on public.community_chat_reports from anon, authenticated;

comment on table public.community_chat_reports is
  'Member reports against free-community chat messages. Service-role API only.';
