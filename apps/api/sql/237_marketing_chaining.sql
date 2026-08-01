-- Campaign chaining: hand a contact from one campaign to the next when they
-- finish it.
--
-- WHY
-- ---
-- The 31-day nurture ends. The lead who reached day 31 without buying is not
-- finished — they are the most-warmed lead we have, and the evergreen rotation
-- is exactly where they should land. Without chaining, somebody has to notice
-- and move them by hand, which means nobody does.
--
-- One column rather than a rules engine: "when this campaign completes, enroll
-- them in that one". That covers the real case (drip -> evergreen, webinar
-- no-show -> evergreen) and stays comprehensible to whoever inherits it.
--
-- Idempotent and safe to re-run.

alter table public.marketing_campaigns
  -- Enroll into this campaign when a contact's enrollment here reaches
  -- 'completed'. NULL = the sequence simply ends.
  add column if not exists on_complete_campaign_id uuid
    references public.marketing_campaigns(id) on delete set null,
  -- Also chain contacts who stopped early for these reasons. 'completed' is
  -- always chained; this widens it. Typically {'converted'} stays OUT — a
  -- customer should not be dropped into a nurture rotation — while
  -- 'no_show_finished' style endings usually should.
  add column if not exists chain_on_statuses text[] not null default '{completed}';

create index if not exists marketing_campaigns_chain_idx
  on public.marketing_campaigns (on_complete_campaign_id)
  where on_complete_campaign_id is not null;

alter table public.marketing_enrollments
  -- Which campaign handed this contact over, so a chained enrollment can be
  -- traced back rather than looking like it appeared from nowhere.
  add column if not exists chained_from_campaign_id uuid
    references public.marketing_campaigns(id) on delete set null,
  -- Set once the hand-off has been performed, so a contact is never chained
  -- twice by a tick that re-reads a completed row.
  add column if not exists chained_at timestamptz;

create index if not exists marketing_enrollments_chain_pending_idx
  on public.marketing_enrollments (campaign_id, status)
  where chained_at is null;

comment on column public.marketing_campaigns.on_complete_campaign_id is
  'Enroll the contact into this campaign when they finish this one. Powers drip -> evergreen hand-off.';
comment on column public.marketing_enrollments.chained_at is
  'Set when this enrollment has been handed to the next campaign. Prevents a completed row being chained twice.';
