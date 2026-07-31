-- Two more campaign shapes for the marketing engine (235): event-anchored
-- funnels and evergreen rotation.
--
-- WHY
-- ---
-- 235 modelled one shape: a sequence that runs forward from the moment
-- somebody enrolls ("day 1, day 2, day 3…"). Two real campaigns do not fit it:
--
--   * A **webinar funnel** hangs off a fixed moment in the future, not off
--     enrollment. Its steps are offsets around the event (-24h, -6h, -1h,
--     -15m, live, +15m) and its most valuable branch fires only for people who
--     did NOT attend. A registrant who signs up 20 minutes before the webinar
--     must get "we're live", not "here's your 24-hour reminder".
--
--   * An **evergreen nurture** never ends and has no order. It rotates a pool
--     of angles indefinitely until the lead converts or opts out, paced by a
--     per-channel gap and a daily spend budget rather than by a step counter.
--
-- Both are expressed as columns on the existing tables rather than new ones,
-- so the same editor, the same analytics, the same suppression, and the same
-- claim-before-send idempotency lock cover all three shapes.
--
-- Idempotent and safe to re-run. Existing campaigns keep schedule_mode
-- 'sequence' and behave exactly as they did.

-- ---------------------------------------------------------------------------
-- Campaigns
-- ---------------------------------------------------------------------------

alter table public.marketing_campaigns
  -- sequence  — delay_days forward from enrollment (the 235 behaviour)
  -- event     — offset_minutes around event_at
  -- evergreen — rotate steps forever, paced by gaps and budget
  add column if not exists schedule_mode text not null default 'sequence',

  -- Event mode -------------------------------------------------------------
  add column if not exists event_at timestamptz,
  add column if not exists event_url text,
  add column if not exists event_duration_minutes int,
  -- Optional link to an existing coaching_live_sessions row. When set, the
  -- engine reads attendance from coaching_live_attendees instead of needing
  -- its own attendance tracking, so the replay branch is driven by who
  -- actually turned up.
  add column if not exists event_session_id uuid,

  -- Evergreen mode ---------------------------------------------------------
  -- Minimum hours between messages on each channel. Email can run daily;
  -- SMS costs money and burns goodwill, so it gets a much wider gap.
  add column if not exists email_gap_hours int not null default 24,
  add column if not exists sms_gap_hours int not null default 60,
  -- Hard daily spend ceiling for this campaign, in USD. 0 = no campaign-level
  -- limit (the global daily carrier cap still applies). The engine stops
  -- sending on this campaign for the rest of the day once the estimated spend
  -- crosses it — an evergreen campaign has no natural end, so without a budget
  -- it has no natural cost either.
  add column if not exists daily_budget_usd numeric(10,2) not null default 0,
  -- Stop after this many messages per contact, across all channels. 0 = never
  -- stop. A backstop against a rotation bug turning into a decade of email.
  add column if not exists max_messages_per_contact int not null default 0;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'marketing_campaigns_schedule_mode_check'
  ) then
    alter table public.marketing_campaigns
      add constraint marketing_campaigns_schedule_mode_check
      check (schedule_mode in ('sequence', 'event', 'evergreen'));
  end if;
end $$;

create index if not exists marketing_campaigns_event_idx
  on public.marketing_campaigns (event_at)
  where event_at is not null;

-- ---------------------------------------------------------------------------
-- Steps
-- ---------------------------------------------------------------------------

alter table public.marketing_campaign_steps
  -- Event mode: minutes relative to the campaign's event_at. Negative is
  -- before (-1440 = 24 hours before), 0 is the moment it goes live, positive
  -- is after (15 = the "we just started, hop in" recovery touch).
  add column if not exists offset_minutes int,

  -- Which registrants this step is for. 'no_show' is the replay branch — the
  -- one that earns most of the revenue, because people who could not attend
  -- live are still buyers.
  add column if not exists audience_filter text not null default 'all',

  -- Evergreen mode ---------------------------------------------------------
  -- Relative pick frequency within the rotation pool.
  add column if not exists weight int not null default 1,
  -- Free-text label for what this message argues ('social_proof',
  -- 'objection', 'offer', 'urgency', …). Shown in reporting so it is possible
  -- to tell which *kind* of message converts, not just which one.
  add column if not exists angle text,
  -- Days before this exact message may be sent to the same person again.
  add column if not exists cooldown_days int not null default 45;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'marketing_steps_audience_filter_check'
  ) then
    alter table public.marketing_campaign_steps
      add constraint marketing_steps_audience_filter_check
      check (audience_filter in ('all', 'attended', 'no_show', 'not_converted'));
  end if;
  if not exists (
    select 1 from pg_constraint where conname = 'marketing_steps_weight_check'
  ) then
    alter table public.marketing_campaign_steps
      add constraint marketing_steps_weight_check
      check (weight between 0 and 100);
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Enrollments
-- ---------------------------------------------------------------------------

alter table public.marketing_enrollments
  -- Event mode: when this registrant signed up, and whether they turned up.
  add column if not exists registered_at timestamptz,
  add column if not exists attended_at timestamptz,
  -- Per-channel pacing for evergreen. last_sent_at (235) is channel-agnostic
  -- and cannot answer "who has not had a text in a while", which is exactly
  -- the question the budget-gated SMS pass asks every tick.
  add column if not exists last_email_at timestamptz,
  add column if not exists last_sms_at timestamptz,
  -- Total messages delivered to this person on this campaign, for the
  -- max_messages_per_contact backstop.
  add column if not exists messages_sent int not null default 0;

create index if not exists marketing_enrollments_last_sms_idx
  on public.marketing_enrollments (campaign_id, last_sms_at)
  where status = 'active';

comment on column public.marketing_campaigns.schedule_mode is
  'sequence = delays from enrollment; event = offsets around event_at; evergreen = rotate steps forever within gaps and budget.';
comment on column public.marketing_campaign_steps.offset_minutes is
  'Event mode only. Minutes relative to campaign.event_at; negative is before the event.';
comment on column public.marketing_campaign_steps.audience_filter is
  'no_show is the replay branch: only registrants with no attended_at once the event has passed.';
comment on column public.marketing_campaigns.daily_budget_usd is
  'Per-campaign daily spend ceiling in USD. Evergreen campaigns have no natural end, so without this they have no natural cost.';
