-- Unified SMS + email campaigns.
--
-- Generalises the Telnyx-only blast tables from 166_telnyx_sms.sql so one
-- admin surface can target any audience over either channel:
--   * email_opt_outs      — email suppression list, the email twin of
--                           sms_opt_outs. Marketing email had no suppression
--                           list at all before this; every audience query and
--                           every send now filters through it.
--   * campaign_send_log   — one row per (batch_key, channel, recipient).
--                           Idempotency lock for a send + per-recipient
--                           delivery state. Same contract as sms_send_log but
--                           channel-aware ("recipient" is a phone or an email).
--   * campaigns           — campaign metadata so the dashboard can show a
--                           history with its audience and copy intact, rather
--                           than reverse-engineering it from log rows.
--
-- sms_send_log / sms_opt_outs stay as-is: the older /admin/sms page still
-- writes them, and SMS opt-outs remain the single source of truth for phone
-- suppression (this file does not duplicate them).
--
-- Writes only happen from the API service role (RLS on, no policies).

create extension if not exists pgcrypto;

create table if not exists public.email_opt_outs (
  email text primary key,
  opted_out_at timestamptz not null default now(),
  -- unsubscribe (link/reply) | manual (admin) | bounce | complaint
  source text not null default 'manual',
  -- Free-text note: the bounce reason, or which campaign prompted it.
  last_reason text
);

alter table public.email_opt_outs enable row level security;

create table if not exists public.campaigns (
  batch_key text primary key,
  name text,
  -- sms | email
  channel text not null,
  -- Audience spec as sent by the dashboard (segment + coach/community/manual).
  audience jsonb not null default '{}'::jsonb,
  -- Human-readable rendering of the audience, for the history list.
  audience_label text,
  subject text,
  body text not null,
  -- draft | sending | sent | failed
  status text not null default 'sending',
  recipient_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_campaigns_created
  on public.campaigns (created_at desc);

alter table public.campaigns enable row level security;

create table if not exists public.campaign_send_log (
  id uuid primary key default gen_random_uuid(),
  batch_key text not null,
  -- sms | email
  channel text not null,
  -- Phone in E.164 for sms, lowercased address for email.
  recipient text not null,
  -- profiles.id when the recipient is a known user; null for raw leads.
  user_id uuid,
  subject text,
  body text not null,
  -- queued | sent | delivered | failed | skipped
  status text not null default 'queued',
  -- Telnyx message id or Resend message id.
  provider_message_id text,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (batch_key, channel, recipient)
);

create index if not exists idx_campaign_send_log_batch
  on public.campaign_send_log (batch_key);

create index if not exists idx_campaign_send_log_provider_id
  on public.campaign_send_log (provider_message_id)
  where provider_message_id is not null;

alter table public.campaign_send_log enable row level security;
