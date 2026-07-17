-- Structured metadata for coaching chat messages.
--
-- Enables interactive messages (e.g. webinar follow-up DMs with response
-- buttons) without parsing message text. Interactive clients identify these
-- messages by `metadata->>'type'`, never by their content. Nullable + additive,
-- so all existing rows/history keep rendering unchanged.
--
-- Safe to re-run.

alter table public.coaching_chat_messages
  add column if not exists metadata jsonb;

comment on column public.coaching_chat_messages.metadata is
  'Structured, non-text message payload (e.g. webinar_followup interactive state). Null for plain messages.';
