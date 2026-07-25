-- Track when a coach edits a native chat message (content updates only).
-- Safe to re-run.

alter table public.coaching_chat_messages
  add column if not exists edited_at timestamptz;

comment on column public.coaching_chat_messages.edited_at is
  'When the coach last edited this message body (null if never edited).';
