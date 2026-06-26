-- Track whether the payment-confirmation (access-code) email actually went out
-- for a coaching entitlement.
--
-- Previously the send was deduped on "a claim_code exists" (first_fulfillment),
-- which meant a single swallowed mail failure (e.g. an unverified Resend domain)
-- permanently prevented the email from ever being retried — the code was minted
-- but the buyer never got it. We now record WHEN the email was successfully sent
-- so both grant paths (checkout.session.completed webhook + the success-page
-- fallback, and the launch-day invoice charge) can re-attempt the send until it
-- truly succeeds, while still never sending twice.
--
-- Safe to re-run.

alter table public.coaching_entitlements
  add column if not exists email_confirmation_sent_at timestamptz;

comment on column public.coaching_entitlements.email_confirmation_sent_at is
  'When the payment-confirmation/access-code email was successfully sent to the buyer. NULL = not yet sent; the send self-heals (retries) on the next webhook/success-poll until set. Prevents both permanent drops and double-sends.';
