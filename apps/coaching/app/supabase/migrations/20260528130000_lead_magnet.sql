-- ============================================================================
-- Lead magnet: "Why You Keep Starting and Stopping" guide.
--
-- Why this exists (panel, Maya the funnel architect): a free downloadable
-- gated by email widens the top of the funnel 3-5x vs. an "Apply for
-- coaching" CTA alone. The guide page itself lives in the SPA at
-- ?route=guide&id=start-stop; this migration seeds the automation that fires
-- after someone opts in.
--
-- Tracking:
--   - leads.source set to "lead_magnet" by lead-capture
--   - leads.utm.lead_magnet_id records which guide they opted into
-- ============================================================================

-- We don't strictly need a column for this; utm jsonb already holds it. No
-- schema change for the leads table.

-- ---------------------------------------------------------------------------
-- Seed the lead-magnet-followup automation. 3 steps. Inline template bodies
-- (book-reminder pattern) so we don't need to add to the TEMPLATES map in
-- automation-runner.
-- ---------------------------------------------------------------------------
insert into automations (slug, name, description, trigger_kind, trigger_value, audience, is_active, steps)
values (
  'lead-magnet-followup',
  'Lead magnet follow-up',
  'Welcome email with guide link, 48h check-in, 7d landed-yet ask.',
  'event',
  'lead.magnet_opt_in',
  'lead',
  true,
  jsonb_build_array(
    jsonb_build_object(
      'delay_h', 0,
      'channel', 'email',
      'template_slug', 'lead_magnet_welcome',
      'subject', 'Your guide is here, {first_name}',
      'body',    'Hey {first_name},

Here''s the guide we promised:
https://fitness-coaching-app-beta.vercel.app/?route=guide&id=start-stop&utm_source=email&utm_campaign=lead_magnet_welcome

It''s a short one. Five minutes to read. The four patterns we see derail people most often, and how to break each one.

Hit reply if any of them land. We read every email.

Jacob + Nuno'
    ),
    jsonb_build_object(
      'delay_h', 48,
      'channel', 'email',
      'template_slug', 'lead_magnet_check_in',
      'subject', 'Did any of those land, {first_name}?',
      'body',    'Hey {first_name},

Quick check in. Did the guide land?

Most people tell us they recognize one of the four patterns immediately. If you did, the next move is figuring out which one is yours and what the actual fix looks like for you.

If you want to talk it through, we do a free 15-minute call. No pitch on the call, just a conversation about what''s been getting in the way.

Reply to this email and we''ll find a time.

Jacob + Nuno'
    ),
    jsonb_build_object(
      'delay_h', 168,
      'channel', 'email',
      'template_slug', 'lead_magnet_one_week',
      'subject', 'A week in, {first_name}',
      'body',    'Hey {first_name},

Week-old check in. Were you able to read the guide?

The pattern most people tell us hits hardest is #1 (the aspirational plan, where you build for the version of you that trains 5 days a week and end up doing 2). If that''s you, the fix isn''t more motivation. It''s planning for the version of you that actually shows up.

If you''d like to talk through what your version of that looks like:
https://fitness-coaching-app-beta.vercel.app/

Or just reply.

Jacob + Nuno'
    )
  )
)
on conflict (slug) do update
  set is_active = excluded.is_active,
      steps    = excluded.steps,
      updated_at = now();
