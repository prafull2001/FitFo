-- Manual creator/coach payouts — arbitrary amounts, three-stage authorization.
--
-- Distinct from `coaching_payment_allocations`, which pays out *earned* escrow
-- automatically. This table backs one-off payments an admin decides on ("wire
-- Jesse $3,500"): a bonus, an advance, a negotiated deal, a correction.
--
-- Money only moves after three recorded stages, each with its own timestamp so
-- the row itself is the audit trail:
--   1. draft     — created + preflighted. Nothing moves.
--   2. verified  — admin re-typed the exact amount and recipient name.
--   3. paid      — admin typed the one-time confirm token; Transfer sent.
--
-- `id` doubles as the Stripe idempotency key (fitfo_manual_payout_<id>), so a
-- double-click, a retry, or a duplicated request can never pay twice.

create extension if not exists pgcrypto;

create table if not exists public.creator_payouts (
  id uuid primary key default gen_random_uuid(),

  -- Recipient. coach_id is the FK; the name/account snapshots record who we
  -- believed we were paying at draft time, so a later rename or account swap
  -- is visible in the audit trail rather than silently rewriting history.
  recipient_coach_id uuid not null,
  recipient_name text not null,
  recipient_account_id text,

  amount_cents integer not null check (amount_cents > 0),
  currency text not null default 'usd',
  -- Why this payment exists. Required — an unexplained wire is a red flag.
  memo text not null,

  -- draft | verified | paid | failed | cancelled
  status text not null default 'draft',

  -- One-time token minted at stage 2 and required at stage 3.
  confirm_token text,

  stripe_transfer_id text,
  failure_reason text,

  created_by text,
  created_at timestamptz not null default now(),
  verified_at timestamptz,
  authorized_at timestamptz,
  updated_at timestamptz not null default now()
);

create index if not exists idx_creator_payouts_created
  on public.creator_payouts (created_at desc);

create index if not exists idx_creator_payouts_recipient
  on public.creator_payouts (recipient_coach_id, created_at desc);

-- A transfer id must never appear twice.
create unique index if not exists idx_creator_payouts_transfer_id
  on public.creator_payouts (stripe_transfer_id)
  where stripe_transfer_id is not null;

alter table public.creator_payouts enable row level security;
