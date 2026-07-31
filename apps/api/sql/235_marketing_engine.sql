-- Unified marketing engine: multi-step, multi-channel campaigns with their own
-- lead lists, per-recipient scheduling, and full engagement analytics.
--
-- WHY THIS EXISTS
-- ---------------
-- Three separate things sent marketing before this file:
--   * 166_telnyx_sms.sql  — one-off SMS blasts (sms_send_log / sms_opt_outs /
--                           sms_inbound_messages).
--   * 231_campaigns.sql   — one-off SMS *or* email blasts (campaigns /
--                           campaign_send_log / email_opt_outs).
--   * 232_coaching_lead_drip.sql — a single hard-coded 31-day email drip whose
--                           copy, cadence, and offer ladder lived in Python
--                           modules (services/drip_days/day_NN.py). Editing it
--                           meant a deploy, and there was exactly one of it.
--
-- None of those could answer "run a different 31-day sequence per community,
-- let a non-engineer edit the copy, and tell me who opened what from where".
-- This migration adds that layer. It does NOT replace the blast tables — a
-- broadcast is still a broadcast, and both suppression lists (sms_opt_outs,
-- email_opt_outs) stay the single source of truth for "never contact again".
--
-- SHAPE
-- -----
--   marketing_campaigns       one automated sequence (per community/coach)
--   marketing_campaign_steps  the ordered messages inside it
--   marketing_contacts        a person, channel-agnostic (email and/or phone)
--   marketing_lists           a named audience; contacts join via members
--   marketing_list_members    contact <-> list, with add/remove provenance
--   marketing_enrollments     contact <-> campaign, the per-person cursor
--   marketing_sends           one row per message actually attempted
--   marketing_events          the analytics firehose (open/click/geo/...)
--   marketing_links           click-tracked URLs
--   marketing_inbound         inbound SMS/email replies + forwarding state
--   marketing_country_rates   per-country send pricing for cost estimates
--   marketing_daily_usage     daily segment/message counters vs carrier caps
--   marketing_test_recipients allowlist for "send this to my own phone"
--   marketing_settings        global knobs (forward address, caps, toggles)
--   marketing_audit_log       who changed which campaign, before -> after
--
-- Writes only happen from the API service role (RLS on, no policies) — same
-- posture as 231_campaigns.sql and 232_coaching_lead_drip.sql.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Campaigns
-- ---------------------------------------------------------------------------

create table if not exists public.marketing_campaigns (
  id                  uuid primary key default gen_random_uuid(),
  -- Stable slug used by seeds, deep links, and the auto-enroll wiring.
  key                 text not null,
  name                text not null,
  description         text,

  -- Which community/funnel this campaign belongs to. 'jn2on1' for the
  -- platform-level Jacob & Nuno 2:1 offer, 'coach:<uuid>' for a coach
  -- storefront, or any custom key for a list-only campaign. Mirrors
  -- coaching_lead_drip_state.funnel_key so the old drip's leads map across
  -- without a translation table.
  funnel_key          text,
  coach_id            uuid references public.coaching_coaches(id) on delete set null,

  -- email | sms | multi  (multi = steps of both kinds in one sequence)
  channel             text not null default 'email'
                        check (channel in ('email','sms','multi')),
  -- journey  = per-contact sequence, advances on its own clock
  -- broadcast = one step, sent to the whole list at a scheduled moment
  kind                text not null default 'journey'
                        check (kind in ('journey','broadcast')),
  -- draft | active | paused | archived
  -- Only 'active' is ever picked up by the scheduler. A campaign seeded as a
  -- template stays 'draft' so it can never spend money by accident.
  status              text not null default 'draft'
                        check (status in ('draft','active','paused','archived')),

  -- Scheduling ------------------------------------------------------------
  timezone            text not null default 'America/New_York',
  -- Preferred local wall-clock time for a send.
  send_hour_local     int  not null default 14 check (send_hour_local between 0 and 23),
  send_minute_local   int  not null default 0  check (send_minute_local between 0 and 59),
  -- Hard quiet-hours guard; a due message waits rather than landing outside it.
  quiet_start_hour    int  not null default 8  check (quiet_start_hour between 0 and 23),
  quiet_end_hour      int  not null default 21 check (quiet_end_hour between 0 and 23),
  -- Allowed weekdays, ISO numbering (1 = Monday .. 7 = Sunday).
  send_weekdays       int[] not null default '{1,2,3,4,5,6,7}',
  -- Default gap between steps when a step does not override it.
  default_delay_days  int  not null default 1 check (default_delay_days >= 0),
  -- 'enrollment' anchors each contact's send to their own signup hour;
  -- 'local_time' snaps everyone to send_hour_local in the campaign timezone.
  send_anchor         text not null default 'local_time'
                        check (send_anchor in ('enrollment','local_time')),
  -- Broadcast campaigns only: when the single step goes out.
  scheduled_at        timestamptz,

  -- Sending identity ------------------------------------------------------
  from_name           text,
  from_email          text,
  reply_to            text,
  sms_from_number     text,

  -- Throttles / caps ------------------------------------------------------
  -- 0 = fall back to the global marketing_settings value.
  daily_send_cap      int not null default 0 check (daily_send_cap >= 0),
  throttle_per_sec    numeric(6,2) not null default 0
                        check (throttle_per_sec >= 0),

  -- Enrollment ------------------------------------------------------------
  -- When true, anyone newly added to a linked list joins automatically. This
  -- is what makes the lists "adaptive and ongoing" rather than a one-time
  -- snapshot of whoever existed on launch day.
  auto_enroll         boolean not null default true,
  -- Lead sources that feed auto-enrollment, e.g.
  -- {'coaching_presale_leads','coaching_2on1_presale_leads','signup'}.
  auto_enroll_sources text[] not null default '{}',
  -- Never enroll somebody who already bought. Checked at enrollment AND again
  -- immediately before every send, because a lead can convert mid-sequence.
  exclude_customers   boolean not null default true,
  -- Stop the sequence the moment a contact converts.
  stop_on_conversion  boolean not null default true,

  -- Free-form extension point so a new knob does not need a migration.
  settings            jsonb not null default '{}'::jsonb,

  created_by          text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  activated_at        timestamptz,
  paused_at           timestamptz,
  archived_at         timestamptz
);

create unique index if not exists marketing_campaigns_key_uidx
  on public.marketing_campaigns (lower(key));

create index if not exists marketing_campaigns_status_idx
  on public.marketing_campaigns (status);

create index if not exists marketing_campaigns_funnel_idx
  on public.marketing_campaigns (funnel_key);

alter table public.marketing_campaigns enable row level security;

-- ---------------------------------------------------------------------------
-- Steps
-- ---------------------------------------------------------------------------

create table if not exists public.marketing_campaign_steps (
  id                uuid primary key default gen_random_uuid(),
  campaign_id       uuid not null
                      references public.marketing_campaigns(id) on delete cascade,
  -- 1-based position in the sequence. Day 1, day 2, ... for a daily drip.
  step_index        int not null check (step_index >= 1),
  name              text,
  channel           text not null default 'email'
                      check (channel in ('email','sms')),

  -- Days to wait after the PREVIOUS step (or after enrollment, for step 1).
  -- NULL falls back to the campaign's default_delay_days, so changing the
  -- campaign cadence re-times every step that never opted out of it.
  delay_days        int check (delay_days >= 0),
  -- Per-step time override; NULL uses the campaign's send hour.
  send_hour_local   int check (send_hour_local between 0 and 23),
  send_minute_local int check (send_minute_local between 0 and 59),

  -- Email content --------------------------------------------------------
  subject           text,
  preheader         text,
  -- The visual editor's document: an ordered array of typed blocks
  -- ({type: 'heading'|'text'|'image'|'button'|'promo'|'divider'|'spacer'|
  --   'columns'|'html', ...}). This is the editable source of truth; the
  -- server renders it to email-safe HTML at send time so the preview and the
  -- delivered message can never drift apart.
  blocks            jsonb not null default '[]'::jsonb,
  -- Escape hatch: when set, this raw HTML is sent instead of rendering blocks.
  html_override     text,
  -- Plain-text alternative; auto-derived from blocks when null.
  text_override     text,

  -- SMS content ----------------------------------------------------------
  sms_body          text,
  -- auto = cheapest deliverable option for the destination (RCS -> SMS).
  sms_message_type  text not null default 'auto'
                      check (sms_message_type in ('auto','sms','mms','rcs')),
  sms_media_urls    text[] not null default '{}',

  -- Offer ----------------------------------------------------------------
  -- none   = no code in this message
  -- derived = HMAC code minted per (campaign, step, contact) — unguessable,
  --           un-shareable to coupon sites, and revocable by rotating the key
  -- fixed  = a literal code typed by the admin (e.g. an existing promo)
  promo_mode        text not null default 'none'
                      check (promo_mode in ('none','derived','fixed')),
  promo_code_fixed  text,
  discount_percent  int check (discount_percent between 0 and 100),
  discount_amount_usd numeric(10,2) check (discount_amount_usd >= 0),
  trial_days        int check (trial_days >= 0),
  -- 'first_month' keeps coach recurring revenue untouched (the rule the
  -- original drip's offer ladder was built around); 'forever' discounts every
  -- renewal, so it is opt-in per step rather than the default.
  discount_scope    text not null default 'first_month'
                      check (discount_scope in ('first_month','forever','one_time')),
  promo_expires_days int check (promo_expires_days >= 0),

  cta_label         text,
  cta_url           text,

  -- enabled | disabled — a disabled step is skipped without renumbering the
  -- rest of the sequence or disturbing anybody's cursor.
  status            text not null default 'enabled'
                      check (status in ('enabled','disabled')),

  settings          jsonb not null default '{}'::jsonb,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),

  unique (campaign_id, step_index)
);

create index if not exists marketing_campaign_steps_campaign_idx
  on public.marketing_campaign_steps (campaign_id, step_index);

alter table public.marketing_campaign_steps enable row level security;

-- ---------------------------------------------------------------------------
-- Contacts
-- ---------------------------------------------------------------------------

create table if not exists public.marketing_contacts (
  id             uuid primary key default gen_random_uuid(),
  email          text,
  phone          text,
  first_name     text,
  last_name      text,
  full_name      text,
  -- Set when the contact is a known app user; null for a raw lead.
  profile_id     uuid,

  -- ISO-3166 alpha-2, used for SMS cost estimation and geo reporting.
  country        text,
  region         text,
  city           text,
  timezone       text,

  -- Where this person came from: 'coaching_presale_leads', 'manual',
  -- 'csv_import', 'signup', 'profiles', ...
  source         text not null default 'manual',
  source_detail  text,
  -- Arbitrary merge-tag data available to the editor ({{company}}, {{goal}}).
  attributes     jsonb not null default '{}'::jsonb,
  tags           text[] not null default '{}',

  -- Per-channel deliverability state. Suppression itself still lives in
  -- email_opt_outs / sms_opt_outs (shared with the blast paths); these columns
  -- are the denormalised view so a list page does not need a join per row.
  email_status   text not null default 'subscribed'
                   check (email_status in
                     ('subscribed','unsubscribed','bounced','complained','invalid')),
  sms_status     text not null default 'unknown'
                   check (sms_status in
                     ('subscribed','unsubscribed','undeliverable','unknown','no_consent')),
  email_status_reason text,
  sms_status_reason   text,

  -- Set when this person buys, so every campaign can stop pitching them.
  converted_at   timestamptz,
  conversion_source text,

  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

-- Case-insensitive uniqueness on each identifier, but only for rows that have
-- one — a contact may legitimately be email-only or phone-only.
create unique index if not exists marketing_contacts_email_uidx
  on public.marketing_contacts (lower(email)) where email is not null;

create unique index if not exists marketing_contacts_phone_uidx
  on public.marketing_contacts (phone) where phone is not null;

create index if not exists marketing_contacts_profile_idx
  on public.marketing_contacts (profile_id) where profile_id is not null;

create index if not exists marketing_contacts_source_idx
  on public.marketing_contacts (source);

alter table public.marketing_contacts enable row level security;

-- ---------------------------------------------------------------------------
-- Lists
-- ---------------------------------------------------------------------------

create table if not exists public.marketing_lists (
  id           uuid primary key default gen_random_uuid(),
  key          text not null,
  name         text not null,
  description  text,
  -- Optional owner campaign. A list can also be standalone and shared by
  -- several campaigns.
  campaign_id  uuid references public.marketing_campaigns(id) on delete set null,
  funnel_key   text,
  -- Lead sources that automatically append to this list as they arrive.
  auto_sources text[] not null default '{}',
  created_by   text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create unique index if not exists marketing_lists_key_uidx
  on public.marketing_lists (lower(key));

alter table public.marketing_lists enable row level security;

create table if not exists public.marketing_list_members (
  id             uuid primary key default gen_random_uuid(),
  list_id        uuid not null references public.marketing_lists(id) on delete cascade,
  contact_id     uuid not null references public.marketing_contacts(id) on delete cascade,
  -- active | removed  — removals are kept, not deleted, so "who did we take
  -- off this list and why" survives.
  status         text not null default 'active'
                   check (status in ('active','removed')),
  source         text,
  added_by       text,
  added_at       timestamptz not null default now(),
  removed_by     text,
  removed_at     timestamptz,
  removed_reason text,
  unique (list_id, contact_id)
);

create index if not exists marketing_list_members_list_idx
  on public.marketing_list_members (list_id, status);

create index if not exists marketing_list_members_contact_idx
  on public.marketing_list_members (contact_id);

alter table public.marketing_list_members enable row level security;

-- ---------------------------------------------------------------------------
-- Enrollments — one contact's position in one campaign
-- ---------------------------------------------------------------------------

create table if not exists public.marketing_enrollments (
  id                uuid primary key default gen_random_uuid(),
  campaign_id       uuid not null
                      references public.marketing_campaigns(id) on delete cascade,
  contact_id        uuid not null
                      references public.marketing_contacts(id) on delete cascade,
  status            text not null default 'active'
                      check (status in ('active','paused','completed','unsubscribed',
                                        'converted','failed','removed','suppressed')),
  -- Highest step_index already sent. 0 = nothing sent yet.
  step_cursor       int not null default 0,
  -- The scheduler's work queue: rows where next_due_at <= now() are candidates.
  next_due_at       timestamptz,
  enrolled_at       timestamptz not null default now(),
  last_sent_at      timestamptz,
  completed_at      timestamptz,
  stopped_at        timestamptz,
  stop_reason       text,
  -- One-click unsubscribe / preference-centre lookup key.
  unsubscribe_token uuid not null default gen_random_uuid(),
  source            text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (campaign_id, contact_id)
);

-- The tick's hot path.
create index if not exists marketing_enrollments_due_idx
  on public.marketing_enrollments (status, next_due_at)
  where status = 'active';

create index if not exists marketing_enrollments_contact_idx
  on public.marketing_enrollments (contact_id);

create index if not exists marketing_enrollments_token_idx
  on public.marketing_enrollments (unsubscribe_token);

alter table public.marketing_enrollments enable row level security;

-- ---------------------------------------------------------------------------
-- Sends — one row per message attempted
-- ---------------------------------------------------------------------------

create table if not exists public.marketing_sends (
  id                  uuid primary key default gen_random_uuid(),
  campaign_id         uuid references public.marketing_campaigns(id) on delete set null,
  step_id             uuid references public.marketing_campaign_steps(id) on delete set null,
  enrollment_id       uuid references public.marketing_enrollments(id) on delete cascade,
  contact_id          uuid references public.marketing_contacts(id) on delete set null,
  step_index          int,

  channel             text not null check (channel in ('email','sms')),
  -- Lowercased address or E.164 phone, captured at send time so a later
  -- contact edit never rewrites history.
  recipient           text not null,
  subject             text,
  -- What actually went out, for the audit trail and for "resend exactly this".
  body_preview        text,
  rendered_html       text,

  -- claimed -> sent -> delivered, or failed/skipped. 'claimed' is written
  -- BEFORE the provider call, which is what makes the unique index below a
  -- real idempotency lock rather than a best-effort dedupe.
  status              text not null default 'claimed'
                        check (status in ('claimed','sent','delivered','bounced',
                                          'failed','skipped')),
  provider            text,
  provider_message_id text,
  error               text,

  -- Cost accounting, stamped at send time from marketing_country_rates.
  segments            int,
  cost_usd            numeric(10,5),
  country             text,

  -- Engagement rollups, maintained alongside marketing_events so the list
  -- views do not have to aggregate the firehose on every page load.
  open_count          int not null default 0,
  click_count         int not null default 0,
  first_open_at       timestamptz,
  last_open_at        timestamptz,
  first_click_at      timestamptz,
  -- Best-available read time in milliseconds (see marketing_events.dwell_ms).
  read_ms             int,

  -- Test sends never touch enrollment cursors, quota, or analytics rollups.
  is_test             boolean not null default false,

  claimed_at          timestamptz not null default now(),
  sent_at             timestamptz,
  delivered_at        timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

-- The claim-before-send lock: a second attempt at the same (enrollment, step)
-- fails to insert, which is how a racing worker learns to skip instead of
-- double-sending. Partial so broadcast/test rows (no enrollment) are exempt.
create unique index if not exists marketing_sends_enrollment_step_uidx
  on public.marketing_sends (enrollment_id, step_id)
  where enrollment_id is not null and step_id is not null and is_test = false;

create index if not exists marketing_sends_campaign_idx
  on public.marketing_sends (campaign_id, created_at desc);

create index if not exists marketing_sends_contact_idx
  on public.marketing_sends (contact_id, created_at desc);

create index if not exists marketing_sends_provider_idx
  on public.marketing_sends (provider_message_id)
  where provider_message_id is not null;

create index if not exists marketing_sends_status_idx
  on public.marketing_sends (status);

alter table public.marketing_sends enable row level security;

-- ---------------------------------------------------------------------------
-- Click-tracked links
-- ---------------------------------------------------------------------------

create table if not exists public.marketing_links (
  id          uuid primary key default gen_random_uuid(),
  campaign_id uuid references public.marketing_campaigns(id) on delete cascade,
  step_id     uuid references public.marketing_campaign_steps(id) on delete cascade,
  url         text not null,
  label       text,
  created_at  timestamptz not null default now()
);

-- One row per distinct destination within a step, so click counts aggregate
-- per link rather than per rendered copy of it.
create unique index if not exists marketing_links_step_url_uidx
  on public.marketing_links (step_id, md5(url)) where step_id is not null;

create index if not exists marketing_links_campaign_idx
  on public.marketing_links (campaign_id);

alter table public.marketing_links enable row level security;

-- ---------------------------------------------------------------------------
-- Events — the analytics firehose
-- ---------------------------------------------------------------------------

create table if not exists public.marketing_events (
  id            uuid primary key default gen_random_uuid(),
  send_id       uuid references public.marketing_sends(id) on delete cascade,
  campaign_id   uuid references public.marketing_campaigns(id) on delete set null,
  step_id       uuid references public.marketing_campaign_steps(id) on delete set null,
  contact_id    uuid references public.marketing_contacts(id) on delete set null,
  link_id       uuid references public.marketing_links(id) on delete set null,

  channel       text not null check (channel in ('email','sms')),
  type          text not null
                  check (type in ('queued','sent','delivered','open','click','bounce',
                                  'complaint','unsubscribe','reply','conversion',
                                  'failed','read_time')),
  url           text,

  -- Client fingerprint. ip_hash rather than the raw address: geo is resolved
  -- at write time and the address itself is never needed again, so storing it
  -- would be retaining personal data with no downstream use.
  ip_hash       text,
  user_agent    text,
  device_type   text,
  os_name       text,
  client_name   text,
  -- True when the open came from a privacy proxy (Apple MPP, Gmail image
  -- cache). Those inflate open rates and make read time meaningless, so every
  -- report can exclude them instead of quietly averaging them in.
  is_proxy      boolean not null default false,

  country       text,
  region        text,
  city          text,
  latitude      numeric(9,6),
  longitude     numeric(9,6),

  -- Milliseconds the client held the tracking pixel's connection open — the
  -- standard read-time estimate. Null when unmeasurable (proxied opens).
  dwell_ms      int,

  meta          jsonb not null default '{}'::jsonb,
  occurred_at   timestamptz not null default now()
);

create index if not exists marketing_events_campaign_time_idx
  on public.marketing_events (campaign_id, occurred_at desc);

create index if not exists marketing_events_send_idx
  on public.marketing_events (send_id);

create index if not exists marketing_events_type_idx
  on public.marketing_events (type, occurred_at desc);

create index if not exists marketing_events_contact_idx
  on public.marketing_events (contact_id, occurred_at desc);

create index if not exists marketing_events_country_idx
  on public.marketing_events (campaign_id, country);

alter table public.marketing_events enable row level security;

-- ---------------------------------------------------------------------------
-- Inbound replies (SMS today, email replies when the mailbox is wired)
-- ---------------------------------------------------------------------------

create table if not exists public.marketing_inbound (
  id            uuid primary key default gen_random_uuid(),
  channel       text not null check (channel in ('email','sms')),
  from_address  text not null,
  to_address    text,
  subject       text,
  body          text,
  -- stop | start | help | null, as classified by sms_marketing.
  keyword       text,
  contact_id    uuid references public.marketing_contacts(id) on delete set null,
  campaign_id   uuid references public.marketing_campaigns(id) on delete set null,
  send_id       uuid references public.marketing_sends(id) on delete set null,
  provider      text,
  provider_message_id text,

  -- Forwarding to the support inbox. pending -> forwarded, or failed with the
  -- reason kept so a retry is possible.
  forward_status text not null default 'pending'
                   check (forward_status in ('pending','forwarded','failed','skipped')),
  forwarded_to   text,
  forwarded_at   timestamptz,
  forward_error  text,
  forward_attempts int not null default 0,

  -- open | closed — a lightweight inbox state so replies can be worked.
  handled_status text not null default 'open'
                   check (handled_status in ('open','closed')),
  handled_by     text,
  handled_at     timestamptz,

  meta          jsonb not null default '{}'::jsonb,
  received_at   timestamptz not null default now()
);

create index if not exists marketing_inbound_received_idx
  on public.marketing_inbound (received_at desc);

create index if not exists marketing_inbound_forward_idx
  on public.marketing_inbound (forward_status)
  where forward_status in ('pending','failed');

create index if not exists marketing_inbound_from_idx
  on public.marketing_inbound (from_address);

alter table public.marketing_inbound enable row level security;

-- ---------------------------------------------------------------------------
-- Pricing + usage
-- ---------------------------------------------------------------------------

create table if not exists public.marketing_country_rates (
  country_code    text primary key,
  country_name    text not null,
  dial_prefix     text,
  -- Outbound per-segment / per-message cost in USD, all-in (provider rate plus
  -- typical carrier pass-through). Seeded from Telnyx's published messaging
  -- pricing and editable in the dashboard — Telnyx exposes no per-country
  -- pricing API, so these are a maintained snapshot, not a live feed.
  sms_usd         numeric(10,5),
  mms_usd         numeric(10,5),
  rcs_usd         numeric(10,5),
  carrier_fee_usd numeric(10,5) not null default 0,
  -- Whether marketing is allowed to send here at all.
  enabled         boolean not null default false,
  notes           text,
  source          text,
  verified_on     date,
  updated_at      timestamptz not null default now()
);

alter table public.marketing_country_rates enable row level security;

create table if not exists public.marketing_daily_usage (
  usage_date  date not null,
  channel     text not null check (channel in ('email','sms')),
  messages    int not null default 0,
  segments    int not null default 0,
  cost_usd    numeric(12,5) not null default 0,
  updated_at  timestamptz not null default now(),
  primary key (usage_date, channel)
);

alter table public.marketing_daily_usage enable row level security;

-- ---------------------------------------------------------------------------
-- Test recipients, settings, audit
-- ---------------------------------------------------------------------------

create table if not exists public.marketing_test_recipients (
  id         uuid primary key default gen_random_uuid(),
  label      text not null,
  email      text,
  phone      text,
  -- Test sends bypass suppression and enrollment, so the allowlist is the only
  -- thing standing between "preview this" and "text a stranger".
  added_by   text,
  created_at timestamptz not null default now(),
  check (email is not null or phone is not null)
);

create index if not exists marketing_test_recipients_created_idx
  on public.marketing_test_recipients (created_at desc);

alter table public.marketing_test_recipients enable row level security;

create table if not exists public.marketing_settings (
  key        text primary key,
  value      jsonb not null default '{}'::jsonb,
  updated_by text,
  updated_at timestamptz not null default now()
);

alter table public.marketing_settings enable row level security;

create table if not exists public.marketing_audit_log (
  id          uuid primary key default gen_random_uuid(),
  actor       text,
  action      text not null,
  entity_type text not null,
  entity_id   text,
  summary     text,
  before      jsonb,
  after       jsonb,
  created_at  timestamptz not null default now()
);

create index if not exists marketing_audit_log_entity_idx
  on public.marketing_audit_log (entity_type, entity_id, created_at desc);

create index if not exists marketing_audit_log_created_idx
  on public.marketing_audit_log (created_at desc);

alter table public.marketing_audit_log enable row level security;

-- ---------------------------------------------------------------------------
-- Defaults
-- ---------------------------------------------------------------------------

-- Global knobs. Every one of these is editable from the dashboard; the values
-- here are the safe-by-default starting point.
insert into public.marketing_settings (key, value)
values
  ('global', jsonb_build_object(
    -- Master switch. False means no scheduled marketing send happens at all,
    -- whatever any individual campaign says.
    'engine_enabled', false,
    -- T-Mobile caps an unvetted 10DLC brand at 2,000 segments/day and silently
    -- drops the rest, so this is a real ceiling, not a guess. Raise it after
    -- external brand vetting clears.
    'sms_daily_segment_cap', 2000,
    'email_daily_cap', 20000,
    'sms_carrier_verified', false,
    'inbound_forward_email', 'support@fitfo.app',
    'inbound_forward_enabled', true,
    'read_time_tracking_enabled', true,
    'read_time_max_seconds', 12,
    'open_tracking_enabled', true,
    'click_tracking_enabled', true,
    'geo_tracking_enabled', true,
    'default_from_name', 'FitFo',
    'default_from_email', 'FitFo <noreply@fitfo.app>',
    'default_reply_to', 'support@fitfo.app'
  ))
on conflict (key) do nothing;

comment on table public.marketing_campaigns is
  'One automated marketing sequence. status=active is the only value the scheduler acts on.';
comment on table public.marketing_campaign_steps is
  'Ordered messages inside a campaign. blocks is the visual editor document, rendered to email-safe HTML at send time.';
comment on table public.marketing_enrollments is
  'One contact''s position in one campaign. next_due_at is the scheduler work queue.';
comment on table public.marketing_sends is
  'One row per message attempted. The partial unique index on (enrollment_id, step_id) is the claim-before-send idempotency lock.';
comment on table public.marketing_events is
  'Engagement firehose: opens, clicks, bounces, replies, geo, and read time. is_proxy flags privacy-proxy opens so reports can exclude them.';
comment on table public.marketing_country_rates is
  'Maintained snapshot of per-country send pricing. Telnyx publishes no pricing API, so these are edited in the dashboard and stamped with verified_on.';
