-- Per-creator webinar landing page (fitfo.app/<handle>/webinar).
--
-- Coaches publish title / time / blurb from the hub; visitors RSVP with the same
-- phone waitlist table as storefront presale, tagged source='webinar'.
--
-- Safe to re-run.

alter table public.coaching_coaches
  add column if not exists webinar_enabled boolean not null default false,
  add column if not exists webinar_title text,
  add column if not exists webinar_description text,
  add column if not exists webinar_starts_at timestamptz,
  add column if not exists webinar_location text,
  add column if not exists webinar_cta_label text;

comment on column public.coaching_coaches.webinar_enabled is
  'When true, fitfo.app/<handle>/webinar accepts RSVPs.';
comment on column public.coaching_coaches.webinar_title is
  'Public webinar headline on the creator webinar landing.';
comment on column public.coaching_coaches.webinar_description is
  'Short public blurb for what the webinar covers.';
comment on column public.coaching_coaches.webinar_starts_at is
  'Scheduled webinar start (UTC). Shown on the landing page.';
comment on column public.coaching_coaches.webinar_location is
  'Where it happens (e.g. Zoom link text, "Live on FitFo", city).';
comment on column public.coaching_coaches.webinar_cta_label is
  'Optional CTA button label on the webinar landing (default: Save my spot).';
