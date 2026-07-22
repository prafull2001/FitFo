-- Bank verification test deposits for coach payouts.
--
-- Whenever a coach's Stripe Express account becomes payout-ready (and again
-- whenever they connect a NEW external bank account), the API sends a one-time
-- $0.05 Stripe Transfer so the deposit path is proven end-to-end before real
-- earnings move. These columns track that state; the admin payouts dashboard
-- can resend the test at any time (POST /admin/coaching/escrow/coaches/{id}/verify-bank).
--
-- Safe to re-run.

alter table public.coaching_coaches
  add column if not exists bank_verification_status text not null default 'none'
    check (bank_verification_status in ('none','sent','failed')),
  add column if not exists bank_verification_transfer_id text,
  add column if not exists bank_verification_external_account_id text,
  add column if not exists bank_verification_at timestamptz;

comment on column public.coaching_coaches.bank_verification_status is
  'none = no test deposit yet. sent = $0.05 verification Transfer created for the current bank account. failed = the test Transfer errored (surfaced in the admin payouts dashboard).';
comment on column public.coaching_coaches.bank_verification_external_account_id is
  'Stripe external account (ba_/card_) the test deposit was keyed to. Connecting a different bank later triggers a fresh $0.05 test.';

-- ---------------------------------------------------------------------------
-- Re-seed the Jacob & Nuno duo with the REAL production handles.
-- Migration 172 originally looked for 'jacob'/'nuno', which matched nothing,
-- so no partnership was ever created and duo sales were not splitting.
-- ---------------------------------------------------------------------------
insert into public.coaching_partnerships (coach_a, coach_b)
select a.id, b.id
  from public.coaching_coaches a, public.coaching_coaches b
 where a.handle = 'jacoboestreichercoaching' and b.handle = 'nunoliftz'
   and not exists (
     select 1 from public.coaching_partnerships p
      where p.active
        and (p.coach_a in (a.id, b.id) or p.coach_b in (a.id, b.id))
   );
