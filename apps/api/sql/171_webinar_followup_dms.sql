-- Automated webinar follow-up DMs.
--
-- After a coach ends a live session/webinar, FitFo sends a coach-initiated DM
-- to every eligible attendee asking if they want personalized coaching, with
-- two structured buttons. This schema holds the per-session configuration, the
-- per-session campaign, and the per-attendee recipient record.
--
-- Reuses the existing DM system (coaching_chat_messages / coaching_chat_rooms),
-- live sessions (coaching_live_sessions / coaching_live_attendees) and offers
-- (coaching_offers). Database constraints (not in-memory locks) provide the
-- idempotency the retryable background job relies on.
--
-- Safe to re-run.

create extension if not exists pgcrypto;

-- ── Per-session follow-up configuration ─────────────────────────────────────
-- Coach-editable settings attached to one live session. Separate from the
-- campaign so a coach can configure before the webinar happens.
create table if not exists public.webinar_followup_configs (
  live_session_id   uuid primary key
                      references public.coaching_live_sessions(id) on delete cascade,
  enabled           boolean not null default false,
  coaching_offer_id uuid references public.coaching_offers(id) on delete set null,
  message_copy      text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

-- ── Campaign (one automatic campaign per session) ───────────────────────────
create table if not exists public.webinar_followup_campaigns (
  id                   uuid primary key default gen_random_uuid(),
  live_session_id      uuid not null unique
                         references public.coaching_live_sessions(id) on delete cascade,
  coach_id             uuid not null references public.coaching_coaches(id) on delete cascade,
  coaching_offer_id    uuid references public.coaching_offers(id) on delete set null,
  message_copy         text not null default '',
  status               text not null default 'scheduled'
                         check (status in ('disabled','scheduled','preparing','sending',
                                           'completed','partially_failed','failed')),
  eligible_count       integer not null default 0,
  sent_count           integer not null default 0,
  failed_count         integer not null default 0,
  interested_count     integer not null default 0,
  not_interested_count integer not null default 0,
  offer_click_count    integer not null default 0,
  conversion_count     integer not null default 0,
  scheduled_at         timestamptz,
  started_at           timestamptz,
  completed_at         timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

create index if not exists webinar_followup_campaigns_coach_idx
  on public.webinar_followup_campaigns (coach_id, created_at desc);

-- ── Recipient (one per campaign + attendee) ─────────────────────────────────
create table if not exists public.webinar_followup_recipients (
  id                        uuid primary key default gen_random_uuid(),
  campaign_id               uuid not null
                              references public.webinar_followup_campaigns(id) on delete cascade,
  client_user_id            uuid not null,   -- attendee FitFo profile id
  dm_thread_id              uuid,            -- coaching_chat_rooms id
  coaching_client_id        uuid references public.coaching_clients(id) on delete set null,
  initial_dm_message_id     uuid,            -- coaching_chat_messages id
  automated_followup_message_id uuid,        -- coaching_chat_messages id
  delivery_status           text not null default 'pending'
                              check (delivery_status in ('pending','sent','failed')),
  response                  text
                              check (response is null or response in ('interested','not_interested')),
  responded_at              timestamptz,
  offer_clicked_at          timestamptz,
  converted_at              timestamptz,
  coaching_membership_id    text,
  error_code                text,
  error_details             text,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  -- One recipient per campaign+attendee (dupe jobs cannot double-insert).
  constraint webinar_followup_recipients_unique unique (campaign_id, client_user_id)
);

create index if not exists webinar_followup_recipients_campaign_idx
  on public.webinar_followup_recipients (campaign_id, created_at desc);
create index if not exists webinar_followup_recipients_delivery_idx
  on public.webinar_followup_recipients (campaign_id, delivery_status);
create index if not exists webinar_followup_recipients_response_idx
  on public.webinar_followup_recipients (campaign_id, response);
-- One initial webinar-followup DM per campaign+client: the message id is unique
-- when set, so a retried send cannot create a second initial message.
create unique index if not exists webinar_followup_recipients_initial_msg_uidx
  on public.webinar_followup_recipients (initial_dm_message_id)
  where initial_dm_message_id is not null;

comment on table public.webinar_followup_configs is
  'Coach settings for a live session''s automated attendee follow-up DM.';
comment on table public.webinar_followup_campaigns is
  'One automatic follow-up campaign per live session; holds rollup counts + status.';
comment on table public.webinar_followup_recipients is
  'Per-attendee follow-up record: delivery, structured response, offer click, conversion.';
