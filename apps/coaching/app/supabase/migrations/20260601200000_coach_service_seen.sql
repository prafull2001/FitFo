-- Loop R4: auto-detect Stripe + Resend gates on the PaymentReadinessCard.
--
-- The card was lying when both were manual toggles, a coach could check
-- "Stripe ready" without an actual webhook event having ever fired.
-- These columns are written by the services themselves the first time
-- each one successfully completes a real operation:
--   * stripe_webhook_first_seen_at, set by stripe-webhook on first
--     successful checkout.session.completed (i.e. a real charge landed).
--   * resend_first_seen_at       , set by automation-runner on first
--     successful Resend send (HTTP 200 from api.resend.com).

alter table coaches
  add column if not exists stripe_webhook_first_seen_at timestamptz,
  add column if not exists resend_first_seen_at         timestamptz;
