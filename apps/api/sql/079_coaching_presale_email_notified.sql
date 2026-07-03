-- Track launch announcement emails (Resend blast) separately from SMS (notified_at)
-- on per-coach presale waitlists.

alter table public.coaching_presale_leads
  add column if not exists email_notified_at timestamptz;

comment on column public.coaching_presale_leads.email_notified_at is
  'When a launch / announcement email was sent via Resend (admin blast).';
