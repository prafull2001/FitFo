-- Track launch announcement emails (Resend blast) separately from SMS (notified_at)
-- and card-save confirmations (email_confirmation_sent_at).

alter table public.coaching_2on1_presale_leads
  add column if not exists email_notified_at timestamptz;

comment on column public.coaching_2on1_presale_leads.email_notified_at is
  'When a launch / announcement email was sent via Resend (admin blast).';
