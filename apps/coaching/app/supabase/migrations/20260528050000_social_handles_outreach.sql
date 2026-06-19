-- ============================================================================
-- Social handles + outreach log
--
-- Adds Instagram / TikTok handles to leads + clients so coaches can DM
-- directly from the CRM. The outreach_log captures every coach-initiated
-- DM (IG, in-app, SMS, etc.) so we don't double-touch and can measure
-- response rate over time.
-- ============================================================================

alter table leads   add column if not exists instagram_handle text;
alter table leads   add column if not exists tiktok_handle text;
alter table clients add column if not exists instagram_handle text;
alter table clients add column if not exists tiktok_handle text;

-- Quick lookups by handle for de-dup / search
create index if not exists idx_leads_ig   on leads(lower(instagram_handle))   where instagram_handle is not null;
create index if not exists idx_leads_tik  on leads(lower(tiktok_handle))      where tiktok_handle is not null;
create index if not exists idx_clients_ig on clients(lower(instagram_handle)) where instagram_handle is not null;

-- Outreach log: every coach-initiated touch
create table if not exists outreach_log (
  id            uuid primary key default gen_random_uuid(),
  coach_id      uuid references coaches(id) on delete set null,
  client_id     uuid references clients(id) on delete cascade,
  lead_id       uuid references leads(id) on delete cascade,
  channel       text not null check (channel in ('instagram_dm','tiktok_dm','twitter_dm','in_app_dm','email','sms','call','other')),
  template_slug text,                          -- which template was used (or null for ad-hoc)
  message_body  text,                          -- what the coach actually sent (or pre-filled)
  reason        text,                          -- 'stale_paid', 'new_client_checkin', 'cold_lead', 'winback', etc.
  outcome       text,                          -- 'sent', 'no_response', 'replied', 'booked', 'closed_lost'
  outcome_at    timestamptz,
  notes         text,
  created_at    timestamptz not null default now(),
  -- Exactly one of client_id / lead_id must be set
  check ((client_id is not null)::int + (lead_id is not null)::int = 1)
);
create index if not exists idx_outreach_client on outreach_log(client_id, created_at desc) where client_id is not null;
create index if not exists idx_outreach_lead   on outreach_log(lead_id,   created_at desc) where lead_id   is not null;
create index if not exists idx_outreach_coach  on outreach_log(coach_id,  created_at desc);
create index if not exists idx_outreach_reason on outreach_log(reason,    created_at desc);

alter table outreach_log enable row level security;
