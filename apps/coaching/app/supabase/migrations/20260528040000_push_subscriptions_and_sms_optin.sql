-- ============================================================================
-- Push subscriptions + SMS opt-in tracking
--
-- Two channels we want to use for retargeting beyond email:
--   1. Web push (works today, no carrier approval needed)
--   2. SMS (gated by A2P 10DLC carrier registration; this migration just
--      prepares the consent + opt-out columns so the moment 10DLC approves,
--      sending works without further schema changes)
--
-- TCPA compliance: SMS marketing requires explicit opt-in with a clear
-- disclosure. We track the timestamp + the disclosure text shown.
--
-- Idempotent. Safe to re-run.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. push_subscriptions: one row per (client_id, endpoint).
--    A single client may have multiple devices/browsers subscribed.
-- ---------------------------------------------------------------------------
create table if not exists push_subscriptions (
  id              uuid primary key default gen_random_uuid(),
  client_id       uuid references clients(id) on delete cascade,
  lead_id         uuid references leads(id) on delete cascade,
  endpoint        text not null,                          -- the push service URL (Apple/Google/Mozilla)
  p256dh          text not null,                          -- ECDH public key (base64url)
  auth            text not null,                          -- auth secret (base64url)
  user_agent      text,                                   -- for debugging which device this is
  platform        text,                                   -- 'web', 'ios_pwa', 'android' (best-effort)
  created_at      timestamptz not null default now(),
  last_seen_at    timestamptz not null default now(),
  last_used_at    timestamptz,                            -- updated each successful send
  failed_at       timestamptz,                            -- set when push returns 404/410 (gone)
  failure_reason  text,
  -- At least one of client_id / lead_id must be present (lead can subscribe pre-conversion)
  check (client_id is not null or lead_id is not null),
  unique (client_id, endpoint),
  unique (lead_id, endpoint)
);
create index if not exists idx_push_subs_client on push_subscriptions(client_id) where client_id is not null and failed_at is null;
create index if not exists idx_push_subs_lead on push_subscriptions(lead_id) where lead_id is not null and failed_at is null;

-- ---------------------------------------------------------------------------
-- 2. SMS + push opt-in/opt-out tracking on both clients and leads.
--    Opt-IN is required by TCPA before any marketing SMS goes out.
--    Opt-OUT must be honored within 10 business days.
-- ---------------------------------------------------------------------------
alter table clients add column if not exists opt_in_sms_at timestamptz;
alter table clients add column if not exists opt_out_sms_at timestamptz;
alter table clients add column if not exists opt_in_push_at timestamptz;
alter table clients add column if not exists opt_out_push_at timestamptz;
alter table clients add column if not exists sms_disclosure_version text;

alter table leads add column if not exists opt_in_sms_at timestamptz;
alter table leads add column if not exists opt_out_sms_at timestamptz;
alter table leads add column if not exists opt_in_push_at timestamptz;
alter table leads add column if not exists opt_out_push_at timestamptz;
alter table leads add column if not exists sms_disclosure_version text;

create index if not exists idx_clients_sms_optin on clients(opt_in_sms_at) where opt_in_sms_at is not null and opt_out_sms_at is null;
create index if not exists idx_leads_sms_optin on leads(opt_in_sms_at) where opt_in_sms_at is not null and opt_out_sms_at is null;

-- ---------------------------------------------------------------------------
-- 3. notification_preferences: per-user channel toggles + quiet hours.
--    Defaults are conservative (push on, SMS on if opted in, email always).
-- ---------------------------------------------------------------------------
create table if not exists notification_preferences (
  client_id              uuid primary key references clients(id) on delete cascade,
  push_enabled           boolean not null default true,
  sms_enabled            boolean not null default true,
  email_enabled          boolean not null default true,
  quiet_hours_start      int default 21,    -- 9pm local
  quiet_hours_end        int default 8,     -- 8am local
  weekly_recap_enabled   boolean not null default true,
  missed_day_nudge_enabled boolean not null default true,
  group_call_reminders   boolean not null default true,
  updated_at             timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 4. RLS
-- ---------------------------------------------------------------------------
alter table push_subscriptions     enable row level security;
alter table notification_preferences enable row level security;
-- Service-role only, like the rest of the platform.

-- ---------------------------------------------------------------------------
-- 5. SMS audit log (every SMS sent + every STOP received)
-- ---------------------------------------------------------------------------
create table if not exists sms_log (
  id            uuid primary key default gen_random_uuid(),
  client_id     uuid references clients(id) on delete set null,
  lead_id       uuid references leads(id) on delete set null,
  direction     text not null check (direction in ('outbound', 'inbound')),
  phone         text not null,
  body          text not null,
  twilio_sid    text,
  template_slug text,
  status        text,                                -- 'sent','delivered','failed','received'
  error         text,
  created_at    timestamptz not null default now()
);
create index if not exists idx_sms_log_client on sms_log(client_id, created_at desc) where client_id is not null;
create index if not exists idx_sms_log_lead on sms_log(lead_id, created_at desc) where lead_id is not null;
create index if not exists idx_sms_log_inbound on sms_log(direction, created_at desc) where direction = 'inbound';
alter table sms_log enable row level security;
