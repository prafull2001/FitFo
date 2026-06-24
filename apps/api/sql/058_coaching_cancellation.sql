-- Client-initiated coaching subscription cancellation: audit columns.
--
-- The Stripe webhook remains the SOURCE OF TRUTH for access (access_active /
-- status / cancel_at_period_end / current_period_end already exist on
-- coaching_entitlements from 045). These columns record WHO asked to cancel,
-- WHEN, and WHY so the flow is trackable independent of Stripe.
--
-- Safe to re-run.

alter table public.coaching_entitlements
  add column if not exists cancel_requested_at  timestamptz,
  add column if not exists cancellation_reason  text,
  add column if not exists canceled_by          text
    check (canceled_by is null or canceled_by in ('client','coach','admin','system'));

comment on column public.coaching_entitlements.cancel_requested_at is
  'When a cancellation was requested (sets cancel_at_period_end). NULL if never requested or after a reactivate.';
comment on column public.coaching_entitlements.cancellation_reason is
  'Optional free-text reason the client gave when cancelling.';
comment on column public.coaching_entitlements.canceled_by is
  'Who initiated the cancellation: client | coach | admin | system. NULL until requested.';
