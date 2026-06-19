-- ============================================================================
-- Seed: Jacob + Nuno coaches, default community channels, voice calibration,
-- and starter automation skeletons.
--
-- Idempotent via ON CONFLICT / WHERE NOT EXISTS guards.
-- Placeholder emails/bios, overwrite via /coach settings UI later.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Coaches: Jacob + Nuno (placeholder emails until real ones land)
-- ----------------------------------------------------------------------------
insert into coaches (email, name, handle, timezone, founder_price_cents, steady_price_cents,
                     cohort_cap, one_on_one_capacity, one_on_one_price_cents,
                     bio, active)
values
  ('jacob@placeholder.coach', 'Jacob',
   'jacob',
   'America/Los_Angeles',
   10000,    -- founder price for group tier ($100)
   10000,    -- steady group price
   50,       -- group-tier cohort cap
   10,       -- 1-on-1 slots
   50000,    -- $500/mo 1-on-1
   'Coach Jacob: programming, strength, performance.',
   true)
on conflict (email) do update
  set name = excluded.name,
      handle = excluded.handle,
      one_on_one_capacity = excluded.one_on_one_capacity,
      one_on_one_price_cents = excluded.one_on_one_price_cents,
      active = true;

insert into coaches (email, name, handle, timezone, founder_price_cents, steady_price_cents,
                     cohort_cap, one_on_one_capacity, one_on_one_price_cents,
                     bio, active)
values
  ('nuno@placeholder.coach', 'Nuno',
   'nuno',
   'America/Los_Angeles',
   10000,
   10000,
   50,
   10,
   50000,
   'Coach Nuno: programming, strength, performance.',
   true)
on conflict (email) do update
  set name = excluded.name,
      handle = excluded.handle,
      one_on_one_capacity = excluded.one_on_one_capacity,
      one_on_one_price_cents = excluded.one_on_one_price_cents,
      active = true;

-- ----------------------------------------------------------------------------
-- Default community channels
--   #announcements  → coach-only post, everyone reads (free+)
--   #free-lobby     → free can post (acquisition channel)
--   #group-chat     → group+ to read + post (the paid main feed)
--   #wins           → group+ to read + post (PR shares, milestones)
--   #form-checks    → group+ to read, post = group+ (video form requests)
-- ----------------------------------------------------------------------------
insert into community_channels (slug, name, description, min_tier, can_post_min_tier, is_default, sort_order)
values
  ('announcements', 'Announcements',  'Coach updates, weekly calls, schedule changes.',         'free',  'coach_only', false, 10),
  ('free-lobby',    'Free Lobby',     'Open chat for everyone. Say hi, ask questions.',         'free',  'free',       true,  20),
  ('group-chat',    'Group Chat',     'Daily chat for the paid crew: wins, struggles, banter.', 'group', 'group',      false, 30),
  ('wins',          'Wins',           'PRs, milestones, before/afters. Hype the crew.',         'group', 'group',      false, 40),
  ('form-checks',   'Form Checks',    'Drop a video; Jacob or Nuno reviews it.',                'group', 'group',      false, 50)
on conflict (slug) do update
  set name = excluded.name,
      description = excluded.description,
      min_tier = excluded.min_tier,
      can_post_min_tier = excluded.can_post_min_tier,
      sort_order = excluded.sort_order;

-- ----------------------------------------------------------------------------
-- Backfill: any existing community_posts with null channel_id → #free-lobby
-- ----------------------------------------------------------------------------
update community_posts
set channel_id = (select id from community_channels where slug = 'free-lobby')
where channel_id is null;

-- ----------------------------------------------------------------------------
-- Voice calibration scaffolds (coaches fill in via settings UI)
-- ----------------------------------------------------------------------------
insert into voice_calibration (coach_id, style_notes, writing_samples, banned_phrases, preferred_phrases)
select id,
       'PLACEHOLDER: Jacob fills this in. Style: direct, encouraging, no jargon dump. Short sentences. Calls people by name.',
       array[]::text[],
       array['unleash','game-changer','crush it','synergy']::text[],
       array['let''s go','dialed in','locked in']::text[]
from coaches where email = 'jacob@placeholder.coach'
on conflict (coach_id) do nothing;

insert into voice_calibration (coach_id, style_notes, writing_samples, banned_phrases, preferred_phrases)
select id,
       'PLACEHOLDER: Nuno fills this in. Style: technical but warm, asks questions back, uses metaphors.',
       array[]::text[],
       array['unleash','game-changer','crush it','synergy']::text[],
       array['solid','dialed','sharp']::text[]
from coaches where email = 'nuno@placeholder.coach'
on conflict (coach_id) do nothing;

-- ----------------------------------------------------------------------------
-- Starter automations, drip skeletons (inactive until coaches review)
-- ----------------------------------------------------------------------------
insert into automations (slug, name, description, trigger_kind, trigger_value, audience, is_active, steps)
values
  ('new-lead-nurture',
   'New lead: 5-day nurture',
   'Cold lead opted in. Drip 5 messages over 5 days inviting them to book a discovery call.',
   'event', 'lead.created', 'lead', false,
   '[
     {"delay_h": 0,   "channel": "email", "template_slug": "lead_welcome"},
     {"delay_h": 24,  "channel": "email", "template_slug": "lead_day2_story"},
     {"delay_h": 72,  "channel": "sms",   "template_slug": "lead_day4_book"},
     {"delay_h": 96,  "channel": "email", "template_slug": "lead_day5_objections"},
     {"delay_h": 120, "channel": "email", "template_slug": "lead_day6_final"}
   ]'::jsonb),

  ('no-show-recovery',
   'Discovery no-show: recover',
   'They booked but did not show. 3 touch recovery sequence.',
   'event', 'booking.no_show', 'lead', false,
   '[
     {"delay_h": 1,  "channel": "sms",   "template_slug": "no_show_immediate"},
     {"delay_h": 24, "channel": "email", "template_slug": "no_show_day2"},
     {"delay_h": 96, "channel": "email", "template_slug": "no_show_final"}
   ]'::jsonb),

  ('group-onboarding',
   'Group tier: first week onboarding',
   'New $100 client just paid. Welcome, intake nudge, first call invite, first check-in.',
   'event', 'subscription.created.group', 'client', false,
   '[
     {"delay_h": 0,   "channel": "email", "template_slug": "group_welcome"},
     {"delay_h": 2,   "channel": "dm",    "template_slug": "group_intake_nudge"},
     {"delay_h": 24,  "channel": "email", "template_slug": "group_first_program_intro"},
     {"delay_h": 96,  "channel": "push",  "template_slug": "group_first_call_invite"},
     {"delay_h": 168, "channel": "email", "template_slug": "group_first_week_recap"}
   ]'::jsonb),

  ('one-on-one-onboarding',
   '1-on-1: onboarding',
   'New $500 client. Personal coach intro, intake call within 48h, custom program in 5 days.',
   'event', 'subscription.created.one_on_one', 'client', false,
   '[
     {"delay_h": 0,  "channel": "dm",    "template_slug": "one_on_one_welcome"},
     {"delay_h": 2,  "channel": "sms",   "template_slug": "one_on_one_book_intake"},
     {"delay_h": 48, "channel": "email", "template_slug": "one_on_one_program_eta"},
     {"delay_h": 96, "channel": "dm",    "template_slug": "one_on_one_program_delivery"}
   ]'::jsonb),

  ('missed-day-poke',
   'Missed a check-in yesterday',
   'Daily 9am check: anyone who skipped check-in + workout yesterday gets a gentle nudge.',
   'cron', '0 17 * * *', 'tier:group', false,
   '[
     {"delay_h": 0, "channel": "push", "template_slug": "missed_day_nudge"}
   ]'::jsonb),

  ('sunday-recap',
   'Sunday weekly recap',
   'Weekly recap with the week''s data + a question to seed Monday''s program update.',
   'cron', '0 18 * * 0', 'client', false,
   '[
     {"delay_h": 0, "channel": "email", "template_slug": "weekly_recap"}
   ]'::jsonb),

  ('hydration-nudge',
   'Daily hydration nudge',
   'Mid-afternoon push if water intake is under 50% of target.',
   'cron', '0 15 * * *', 'client', false,
   '[
     {"delay_h": 0, "channel": "push", "template_slug": "hydration_nudge"}
   ]'::jsonb)
on conflict (slug) do update
  set name = excluded.name,
      description = excluded.description,
      steps = excluded.steps;
