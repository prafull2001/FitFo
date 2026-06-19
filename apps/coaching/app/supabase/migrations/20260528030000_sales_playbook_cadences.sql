-- ============================================================================
-- Sales Playbook cadences (see SALES_PLAYBOOK.md Part 4 + 5)
--
-- Updates existing automations to use the 3-7-7 cadence, adds reengagement
-- multi-step sequences, and adds win-back sequences at 30/60/90 days.
--
-- Idempotent, uses ON CONFLICT (slug) to upsert. Safe to re-run.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- new-lead-nurture: full 3-7-7 cadence with subject patterns + SMS Day 7
-- ----------------------------------------------------------------------------
insert into automations (slug, name, description, trigger_kind, trigger_value, audience, is_active, steps)
values
  ('new-lead-nurture',
   'New lead 7-touch nurture',
   '3-7-7 cadence: email D0, D1, D3, D5, SMS D7, email D10, email D14.',
   'event', 'lead.created', 'lead', true,
   '[
     {"delay_h": 0,   "channel": "email", "template_slug": "lead_welcome"},
     {"delay_h": 24,  "channel": "email", "template_slug": "lead_day2_story"},
     {"delay_h": 72,  "channel": "email", "template_slug": "lead_day3_social_proof"},
     {"delay_h": 120, "channel": "email", "template_slug": "lead_day5_objections"},
     {"delay_h": 168, "channel": "sms",   "template_slug": "lead_day7_sms"},
     {"delay_h": 240, "channel": "email", "template_slug": "lead_day10_deadline"},
     {"delay_h": 336, "channel": "email", "template_slug": "lead_day14_breakup"}
   ]'::jsonb)
on conflict (slug) do update
  set name = excluded.name,
      description = excluded.description,
      steps = excluded.steps,
      is_active = true,
      updated_at = now();

-- ----------------------------------------------------------------------------
-- qualifier-abandoned: 3 touches
-- ----------------------------------------------------------------------------
insert into automations (slug, name, description, trigger_kind, trigger_value, audience, is_active, steps)
values
  ('qualifier_abandoned',
   'Qualifier abandoned (3 touches)',
   'Lead started intake but never finished. Email 0h, SMS 48h, email 5d.',
   'event', 'qualifier_abandoned', 'lead', true,
   '[
     {"delay_h": 0,   "channel": "email", "template_slug": "qualifier_abandoned"},
     {"delay_h": 48,  "channel": "sms",   "template_slug": "qualifier_abandoned_sms"},
     {"delay_h": 120, "channel": "email", "template_slug": "qualifier_abandoned_breakup"}
   ]'::jsonb)
on conflict (slug) do update
  set steps = excluded.steps,
      is_active = true,
      updated_at = now();

-- ----------------------------------------------------------------------------
-- qualified-no-book: 3 touches
-- ----------------------------------------------------------------------------
insert into automations (slug, name, description, trigger_kind, trigger_value, audience, is_active, steps)
values
  ('qualified_no_book',
   'Qualified but never booked (3 touches)',
   'Lead qualified for a call but did not book within 48h. Email 0h, SMS 72h, email 7d.',
   'event', 'qualified_no_book', 'lead', true,
   '[
     {"delay_h": 0,   "channel": "email", "template_slug": "qualified_no_book"},
     {"delay_h": 72,  "channel": "sms",   "template_slug": "qualified_no_book_sms"},
     {"delay_h": 168, "channel": "email", "template_slug": "qualified_no_book_breakup"}
   ]'::jsonb)
on conflict (slug) do update
  set steps = excluded.steps,
      is_active = true,
      updated_at = now();

-- ----------------------------------------------------------------------------
-- no-show-recovery: 3 touches (was already there, just upgrade steps)
-- ----------------------------------------------------------------------------
insert into automations (slug, name, description, trigger_kind, trigger_value, audience, is_active, steps)
values
  ('no-show-recovery',
   'Discovery no-show recovery (3 touches)',
   'They booked but did not show. SMS 1h, email 24h, email 5d.',
   'event', 'booking.no_show', 'lead', true,
   '[
     {"delay_h": 1,   "channel": "sms",   "template_slug": "no_show_immediate"},
     {"delay_h": 24,  "channel": "email", "template_slug": "no_show_day2"},
     {"delay_h": 120, "channel": "email", "template_slug": "no_show_final"}
   ]'::jsonb)
on conflict (slug) do update
  set steps = excluded.steps,
      is_active = true,
      updated_at = now();

-- ----------------------------------------------------------------------------
-- closed-lost-winback: 30/60/90 day single touches
-- ----------------------------------------------------------------------------
insert into automations (slug, name, description, trigger_kind, trigger_value, audience, is_active, steps)
values
  ('closed_lost_winback',
   'Closed-lost win-back (30/60/90 day)',
   'Re-engage closed-lost leads at 30, 60, 90 days. Three single touches.',
   'event', 'lead.closed_lost', 'lead', true,
   '[
     {"delay_h": 720,  "channel": "email", "template_slug": "winback_day30"},
     {"delay_h": 1440, "channel": "email", "template_slug": "winback_day60"},
     {"delay_h": 2160, "channel": "email", "template_slug": "winback_day90"}
   ]'::jsonb)
on conflict (slug) do update
  set steps = excluded.steps,
      is_active = true,
      updated_at = now();

-- ----------------------------------------------------------------------------
-- group-onboarding: 5 touches (better cadence)
-- ----------------------------------------------------------------------------
insert into automations (slug, name, description, trigger_kind, trigger_value, audience, is_active, steps)
values
  ('group-onboarding',
   'Group tier onboarding (5 touches)',
   'New Group client. Welcome, intake nudge, program intro, first call invite, first week recap.',
   'event', 'subscription.created.group', 'client', true,
   '[
     {"delay_h": 0,   "channel": "email", "template_slug": "group_welcome"},
     {"delay_h": 2,   "channel": "dm",    "template_slug": "group_intake_nudge"},
     {"delay_h": 24,  "channel": "email", "template_slug": "group_first_program_intro"},
     {"delay_h": 96,  "channel": "push",  "template_slug": "group_first_call_invite"},
     {"delay_h": 168, "channel": "email", "template_slug": "group_first_week_recap"}
   ]'::jsonb)
on conflict (slug) do update
  set steps = excluded.steps,
      is_active = true,
      updated_at = now();

-- ----------------------------------------------------------------------------
-- one-on-one-onboarding: 4 touches
-- ----------------------------------------------------------------------------
insert into automations (slug, name, description, trigger_kind, trigger_value, audience, is_active, steps)
values
  ('one-on-one-onboarding',
   '1-on-1 onboarding (4 touches)',
   'New 1-on-1 client. Personal welcome from coach, intake call, program ETA, delivery.',
   'event', 'subscription.created.one_on_one', 'client', true,
   '[
     {"delay_h": 0,  "channel": "dm",    "template_slug": "one_on_one_welcome"},
     {"delay_h": 2,  "channel": "sms",   "template_slug": "one_on_one_book_intake"},
     {"delay_h": 48, "channel": "email", "template_slug": "one_on_one_program_eta"},
     {"delay_h": 96, "channel": "dm",    "template_slug": "one_on_one_program_delivery"}
   ]'::jsonb)
on conflict (slug) do update
  set steps = excluded.steps,
      is_active = true,
      updated_at = now();
