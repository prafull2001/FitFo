-- 2:1 presale: email + card-on-file (setup mode, $0 today) alongside phone signup.
-- Safe to re-run.

alter table public.coaching_2on1_presale_leads
  add column if not exists email text,
  add column if not exists stripe_customer_id text,
  add column if not exists stripe_checkout_session_id text,
  add column if not exists card_saved_at timestamptz,
  add column if not exists email_confirmation_sent_at timestamptz;

comment on column public.coaching_2on1_presale_leads.card_saved_at is
  'When Stripe setup checkout completed — card on file, $0 charged.';
