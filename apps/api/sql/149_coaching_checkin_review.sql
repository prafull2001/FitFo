-- Coach weekly check-in review fields (P0 Slice 3).
-- Additive, nullable — backwards compatible with existing coaching_checkins rows.

alter table public.coaching_checkins
  add column if not exists coach_feedback text,
  add column if not exists coach_adjustments jsonb not null default '{}'::jsonb,
  add column if not exists reviewed_at timestamptz,
  add column if not exists reviewed_by uuid,
  add column if not exists client_viewed_at timestamptz;

comment on column public.coaching_checkins.coach_feedback is
  'Structured coach feedback sent to the client after weekly review.';
comment on column public.coaching_checkins.coach_adjustments is
  'JSON summary of changes made during review (targets, program, notes).';
comment on column public.coaching_checkins.reviewed_at is
  'When the coach completed and sent the weekly review.';
comment on column public.coaching_checkins.reviewed_by is
  'Coach id (coaching_coaches.id) who reviewed the check-in.';
comment on column public.coaching_checkins.client_viewed_at is
  'When the client opened the completed weekly review.';
