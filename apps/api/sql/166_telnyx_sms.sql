-- Telnyx SMS marketing infrastructure.
--
-- Three tables backing the Telnyx number (+1-914-340-7889, messaging profile
-- "FitFo"):
--   * sms_opt_outs         — global suppression list (STOP keyword, manual).
--                            Source of truth for every marketing send; checked
--                            before any blast regardless of audience.
--   * sms_send_log         — one row per (batch_key, phone). Idempotency for
--                            blasts (re-running a batch never double-texts) +
--                            delivery receipt tracking from message.finalized
--                            webhooks. Mirrors the notification_log pattern.
--   * sms_inbound_messages — raw log of every inbound text hitting
--                            /webhooks/telnyx.
--
-- Writes only happen from the API service role (RLS on, no policies).

create extension if not exists pgcrypto;

create table if not exists public.sms_opt_outs (
  phone text primary key,
  opted_out_at timestamptz not null default now(),
  -- sms_stop (STOP reply) | manual (admin) | carrier
  source text not null default 'sms_stop',
  -- The inbound message that triggered the opt-out, for audits.
  last_message text
);

alter table public.sms_opt_outs enable row level security;

create table if not exists public.sms_send_log (
  id uuid primary key default gen_random_uuid(),
  batch_key text not null,
  phone text not null,
  -- profiles.id when the recipient is a known user; null for raw leads.
  user_id uuid,
  body text not null,
  -- queued | sent | delivered | failed | skipped
  status text not null default 'queued',
  telnyx_message_id text,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (batch_key, phone)
);

create index if not exists idx_sms_send_log_batch on public.sms_send_log (batch_key);
create index if not exists idx_sms_send_log_telnyx_id
  on public.sms_send_log (telnyx_message_id)
  where telnyx_message_id is not null;

alter table public.sms_send_log enable row level security;

create table if not exists public.sms_inbound_messages (
  id uuid primary key default gen_random_uuid(),
  phone text not null,
  to_number text,
  body text,
  telnyx_message_id text,
  -- stop | start | help | null (plain reply)
  keyword text,
  received_at timestamptz not null default now()
);

create index if not exists idx_sms_inbound_phone
  on public.sms_inbound_messages (phone, received_at desc);

alter table public.sms_inbound_messages enable row level security;
