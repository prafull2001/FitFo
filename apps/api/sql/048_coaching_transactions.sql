-- Coaching transactions ledger — per-creator payout accounting.
--
-- Charges run on FitFo's PLATFORM Stripe account (see coaching_webhook_handlers),
-- so Stripe does not split money to coaches automatically. FitFo owes each coach
-- their net (gross minus the platform fee) and pays them out separately. This
-- table is the source of truth for "how much do we owe each creator": one row
-- per successful payment, with a frozen snapshot of the fee math so later fee
-- changes never rewrite historical payouts.
--
-- Safe to re-run.

create extension if not exists pgcrypto;

create table if not exists public.coaching_transactions (
  id                          uuid primary key default gen_random_uuid(),
  coach_id                    uuid not null references public.coaching_coaches(id) on delete cascade,
  entitlement_id              uuid references public.coaching_entitlements(id) on delete set null,
  offer_id                    uuid references public.coaching_offers(id) on delete set null,
  -- What kind of payment this row represents.
  kind                        text not null default 'one_time'
                                check (kind in ('one_time','subscription_initial','subscription_renewal')),
  -- Money (snapshotted at payment time; integer minor units).
  gross_cents                 int  not null check (gross_cents >= 0),
  currency                    text not null default 'usd',
  platform_fee_bps            int  not null,                  -- fee rate applied (e.g. 1500 = 15%)
  platform_fee_cents          int  not null check (platform_fee_cents >= 0),
  net_cents                   int  not null check (net_cents >= 0),  -- owed to the coach
  refunded_cents              int  not null default 0 check (refunded_cents >= 0),
  status                      text not null default 'paid'
                                check (status in ('paid','refunded','partially_refunded')),
  buyer_email                 text,
  -- Stripe references for audit + idempotency.
  stripe_event_id             text,
  stripe_checkout_session_id  text,
  stripe_payment_intent_id    text,
  stripe_subscription_id      text,
  stripe_invoice_id           text,
  -- Payout tracking: set when FitFo has actually paid the coach for this row.
  paid_out_at                 timestamptz,
  payout_reference            text,
  created_at                  timestamptz not null default now()  -- payment time
);

-- Idempotency: a checkout session and an invoice each map to one transaction.
create unique index if not exists coaching_transactions_session_uidx
  on public.coaching_transactions (stripe_checkout_session_id)
  where stripe_checkout_session_id is not null;
create unique index if not exists coaching_transactions_invoice_uidx
  on public.coaching_transactions (stripe_invoice_id)
  where stripe_invoice_id is not null;

-- Payout queries: per-coach, newest first, and "what's still owed".
create index if not exists coaching_transactions_coach_idx
  on public.coaching_transactions (coach_id, created_at desc);
create index if not exists coaching_transactions_unpaid_idx
  on public.coaching_transactions (coach_id)
  where paid_out_at is null and status <> 'refunded';

comment on table public.coaching_transactions is
  'One row per successful coaching payment on FitFo''s platform account. net_cents is owed to the coach; paid_out_at marks when FitFo settled it. Source of truth for the admin payouts dashboard.';
comment on column public.coaching_transactions.net_cents is
  'Amount owed to the coach for this payment = gross_cents - platform_fee_cents, frozen at payment time.';
