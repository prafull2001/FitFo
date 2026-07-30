-- Coaching lead-nurture drip — 31 daily emails to storefront leads who gave
-- us an email but never bought a coaching subscription.
--
-- A coaching storefront lead (coaching_presale_leads for a specific coach,
-- coaching_2on1_presale_leads for the platform-level "jacob-and-nuno" 2:1
-- offer) hands over an email but never checks out. This adds the storage for
-- a daily nurture send that runs for up to 31 days, then stops:
--
--   * coaching_lead_drip_state — one row per (email, funnel). funnel_key is
--     'coach:<uuid>' for a specific coach's storefront, or 'jn2on1' for the
--     platform 2:1 offer (coach_id stays NULL there, which is exactly why
--     funnel_key — not coach_id — is what the unique index dedupes on).
--     day_cursor is the highest day already sent; the engine advances it one
--     day at a time, anchored to enrolled_at so each lead's daily email lands
--     at roughly the hour they originally signed up, and stops the row
--     (converted / unsubscribed / complete / failed) the moment it should no
--     longer receive mail.
--
--   * coaching_lead_drip_log — one row per email actually attempted.
--     unique (state_id, day) is the idempotency lock: the engine inserts a
--     'claimed' row BEFORE rendering or sending, so two workers racing the
--     same tick can't both send day N, and a crash mid-send leaves a
--     recoverable 'claimed'/'failed' row behind instead of a silent gap.
--
-- Writes only happen from the API service role (RLS on, no policies) — same
-- posture as 231_campaigns.sql.

create extension if not exists pgcrypto;

create table if not exists public.coaching_lead_drip_state (
  id                 uuid primary key default gen_random_uuid(),
  email              text not null,
  -- NULL = the platform-level "jacob-and-nuno" (JN Coaching) 2:1 funnel.
  coach_id           uuid references public.coaching_coaches(id) on delete cascade,
  -- 'coach:<uuid>' or 'jn2on1' — the actual dedupe key. Needed because
  -- coach_id is NULL for the jn2on1 funnel, so a plain (email, coach_id)
  -- unique index would collapse every jn2on1 lead with a NULL-coach lead
  -- from a different funnel into "the same" row.
  funnel_key         text not null,
  name               text,
  source             text,
  -- Which lead table this row was enrolled from (coaching_presale_leads /
  -- coaching_2on1_presale_leads) — debugging aid, not used for dedupe.
  source_table       text,
  status             text not null default 'active'
                       check (status in ('active','converted','unsubscribed','complete','failed')),
  -- Highest day number already sent. 0 = nothing sent yet.
  day_cursor         int not null default 0,
  enrolled_at        timestamptz not null default now(),
  last_sent_at       timestamptz,
  stopped_at         timestamptz,
  stop_reason        text,
  unsubscribe_token  uuid not null default gen_random_uuid(),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

-- One state row per (email, funnel); NULL-safe via lower(email) so casing on
-- signup never produces a duplicate enrollment.
create unique index if not exists coaching_lead_drip_state_email_funnel_uidx
  on public.coaching_lead_drip_state (lower(email), funnel_key);

-- Unsubscribe-link lookup.
create index if not exists coaching_lead_drip_state_token_idx
  on public.coaching_lead_drip_state (unsubscribe_token);

-- The tick's "what's due" scan: active rows ordered by how long ago they
-- last went out.
create index if not exists coaching_lead_drip_state_status_last_sent_idx
  on public.coaching_lead_drip_state (status, last_sent_at);

alter table public.coaching_lead_drip_state enable row level security;

create table if not exists public.coaching_lead_drip_log (
  id                   uuid primary key default gen_random_uuid(),
  state_id             uuid not null references public.coaching_lead_drip_state(id) on delete cascade,
  day                  int not null,
  email                text not null,
  funnel_key           text not null,
  subject              text,
  status               text not null
                         check (status in ('claimed','sent','failed','skipped')),
  provider_message_id  text,
  error                text,
  claimed_at           timestamptz not null default now(),
  sent_at              timestamptz,
  -- The idempotency lock: inserting a second row for a (state, day) that
  -- already has one fails, which is how the engine tells "someone else
  -- already has this slot" apart from "this is a fresh day" and skips
  -- instead of double-sending.
  unique (state_id, day)
);

alter table public.coaching_lead_drip_log enable row level security;

comment on table public.coaching_lead_drip_state is
  'One row per (email, funnel) in the 31-day coaching lead-nurture drip. day_cursor is the highest day already sent; status stops the row when it should no longer receive mail.';
comment on table public.coaching_lead_drip_log is
  'One row per drip email actually attempted. unique (state_id, day) is the claim-before-send idempotency lock.';
