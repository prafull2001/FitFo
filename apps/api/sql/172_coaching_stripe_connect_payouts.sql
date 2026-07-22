-- Stripe Express payouts: 8-day escrow ledger, duo split partnerships, 70/30 fee.
--
-- Model: separate charges & transfers (NOT destination charges). Buyers pay on
-- FitFo's PLATFORM Stripe account (Managed Payments Checkout, unchanged). FitFo
-- keeps its platform fee immediately; the coach pool (net_cents) is held on the
-- platform balance for 8 days, then a stripe Transfer moves each coach's share
-- to their Express connected account (coaching_coaches.stripe_account_id).
-- Refunds inside the window simply cancel the pending allocations — no clawback
-- from coach accounts is ever needed.
--
--   1. Escrow columns on coaching_transactions (per-payment hold state).
--   2. coaching_payment_allocations — one row per coach per payment, with the
--      split FROZEN at charge time (like platform_fee_bps today). Source of
--      truth for the transfer worker and the coach earnings dashboard.
--   3. coaching_partnerships — registered duo (e.g. Jacob & Nuno) with the
--      DEFAULT split of the coach pool applied to future payments.
--   4. coaching_split_proposals — mutual-approval split changes: one coach
--      proposes, the partner accepts/rejects; never unilateral.
--   5. Platform fee 20% -> 30% (3000 bps) going forward; historical
--      transaction rows keep their frozen snapshot untouched.
--
-- Safe to re-run.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- 1. Escrow state on the payment ledger
-- ---------------------------------------------------------------------------
alter table public.coaching_transactions
  add column if not exists escrow_status text not null default 'none'
    check (escrow_status in ('none','held','released','cancelled')),
  add column if not exists escrow_release_at timestamptz;

comment on column public.coaching_transactions.escrow_status is
  'none = legacy manual-payout row (admin mark-paid). held = coach pool waiting out the 8-day refund window. released = all allocations transferred. cancelled = refunded before release.';
comment on column public.coaching_transactions.escrow_release_at is
  'When the coach pool becomes transferable (= payment time + 8 days). Null on legacy rows.';

create index if not exists coaching_transactions_escrow_due_idx
  on public.coaching_transactions (escrow_release_at)
  where escrow_status = 'held';

-- ---------------------------------------------------------------------------
-- 2. Per-coach payment allocations (the escrow ledger)
-- ---------------------------------------------------------------------------
create table if not exists public.coaching_payment_allocations (
  id                 uuid primary key default gen_random_uuid(),
  transaction_id     uuid not null references public.coaching_transactions(id) on delete cascade,
  coach_id           uuid not null references public.coaching_coaches(id) on delete cascade,
  -- Share of the COACH POOL (transaction net_cents), frozen at payment time.
  -- Solo coach = 10000. Registered duo = the partnership split at charge time.
  share_bps          int  not null check (share_bps > 0 and share_bps <= 10000),
  amount_cents       int  not null check (amount_cents >= 0),
  currency           text not null default 'usd',
  -- held      = waiting out the 8-day window; auto-transfers when due.
  -- on_hold   = pre-escrow: money FitFo is holding pending admin approval
  --             (payment landed before the coach connected banking, or admin
  --             pulled it back). Coach can "Request payout" -> support email.
  -- released  = Stripe Transfer sent to the coach's Express account.
  -- cancelled = refunded (or admin-cancelled) before release; no transfer.
  -- failed    = transfer kept erroring; parked for manual review.
  escrow_status      text not null default 'held'
                       check (escrow_status in ('held','on_hold','released','cancelled','failed')),
  escrow_release_at  timestamptz not null,
  -- Set when the Stripe Transfer to the coach's Express account succeeds.
  stripe_transfer_id text,
  released_at        timestamptz,
  cancelled_at       timestamptz,
  -- Transfer retry bookkeeping: held rows with a failure_reason are retried by
  -- the worker until attempt_count hits its cap, then flipped to 'failed'.
  failure_reason     text,
  attempt_count      int  not null default 0,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (transaction_id, coach_id)
);

create index if not exists coaching_payment_allocations_due_idx
  on public.coaching_payment_allocations (escrow_release_at)
  where escrow_status = 'held';
create index if not exists coaching_payment_allocations_coach_idx
  on public.coaching_payment_allocations (coach_id, escrow_status, escrow_release_at);

comment on table public.coaching_payment_allocations is
  'One row per coach per coaching payment: their frozen share of the coach pool (transaction net_cents), held in 8-day escrow on FitFo''s platform balance, then transferred to their Stripe Express account. Refund before release -> cancelled, no Transfer.';
comment on column public.coaching_payment_allocations.share_bps is
  'This coach''s share of the coach pool in basis points, frozen at charge time. Later partnership split changes never rewrite existing rows.';

-- ---------------------------------------------------------------------------
-- 2b. Admin payout kill-switch + coach payout requests (pre-escrow approval)
-- ---------------------------------------------------------------------------
alter table public.coaching_coaches
  add column if not exists payouts_frozen boolean not null default false;

comment on column public.coaching_coaches.payouts_frozen is
  'Admin kill-switch: while true the transfer worker never sends this coach money (due escrow parks as on_hold). Toggled from the admin payouts dashboard.';

create table if not exists public.coaching_payout_requests (
  id            uuid primary key default gen_random_uuid(),
  coach_id      uuid not null references public.coaching_coaches(id) on delete cascade,
  -- Snapshot of what the coach was owed when they asked (on_hold + legacy).
  amount_cents  int  not null default 0 check (amount_cents >= 0),
  currency      text not null default 'usd',
  note          text,
  status        text not null default 'pending'
                  check (status in ('pending','approved','denied')),
  decided_at    timestamptz,
  created_at    timestamptz not null default now()
);

create index if not exists coaching_payout_requests_coach_idx
  on public.coaching_payout_requests (coach_id, status, created_at desc);

comment on table public.coaching_payout_requests is
  'Coach-initiated "release my on-hold money" requests (also emailed to support@fitfo.app). Admin approves from the payouts dashboard, which queues the held allocations for transfer.';

-- ---------------------------------------------------------------------------
-- 3. Duo partnerships (default split for future payments)
-- ---------------------------------------------------------------------------
create table if not exists public.coaching_partnerships (
  id                 uuid primary key default gen_random_uuid(),
  coach_a            uuid not null references public.coaching_coaches(id) on delete cascade,
  coach_b            uuid not null references public.coaching_coaches(id) on delete cascade,
  coach_a_share_bps  int  not null default 5000 check (coach_a_share_bps > 0 and coach_a_share_bps < 10000),
  coach_b_share_bps  int  not null default 5000 check (coach_b_share_bps > 0 and coach_b_share_bps < 10000),
  active             boolean not null default true,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  check (coach_a <> coach_b),
  check (coach_a_share_bps + coach_b_share_bps = 10000)
);

-- A coach can sit in at most one ACTIVE partnership (either seat).
create unique index if not exists coaching_partnerships_coach_a_active_uidx
  on public.coaching_partnerships (coach_a) where active;
create unique index if not exists coaching_partnerships_coach_b_active_uidx
  on public.coaching_partnerships (coach_b) where active;

comment on table public.coaching_partnerships is
  'Registered payout duo. New payments to EITHER coach split the coach pool by the current shares (default 50/50); each payment freezes the split into coaching_payment_allocations. Presentational storefront_duo JSON stays separate.';

-- ---------------------------------------------------------------------------
-- 4. Split change proposals (mutual approval, never unilateral)
-- ---------------------------------------------------------------------------
create table if not exists public.coaching_split_proposals (
  id                 uuid primary key default gen_random_uuid(),
  partnership_id     uuid not null references public.coaching_partnerships(id) on delete cascade,
  proposed_by        uuid not null references public.coaching_coaches(id) on delete cascade,
  coach_a_share_bps  int  not null check (coach_a_share_bps > 0 and coach_a_share_bps < 10000),
  coach_b_share_bps  int  not null check (coach_b_share_bps > 0 and coach_b_share_bps < 10000),
  status             text not null default 'pending'
                       check (status in ('pending','accepted','rejected','cancelled','expired')),
  expires_at         timestamptz not null default (now() + interval '14 days'),
  decided_by         uuid references public.coaching_coaches(id) on delete set null,
  decided_at         timestamptz,
  created_at         timestamptz not null default now(),
  check (coach_a_share_bps + coach_b_share_bps = 10000)
);

create index if not exists coaching_split_proposals_partnership_idx
  on public.coaching_split_proposals (partnership_id, status, created_at desc);

comment on table public.coaching_split_proposals is
  'Pending partnership split changes. The non-proposing partner must accept before the partnership shares update. Applies to FUTURE payments only — existing allocations keep their frozen split.';

-- ---------------------------------------------------------------------------
-- 5. Platform fee: 20% -> 30% going forward (frozen history untouched)
-- ---------------------------------------------------------------------------
alter table public.coaching_coaches
  alter column platform_fee_bps set default 3000;

comment on column public.coaching_coaches.platform_fee_bps is
  'FitFo cut on each charge, in basis points (3000 = 30%). Applied to gross at payment time; the remaining coach pool is escrowed 8 days then transferred to the coach''s Express account. FitFo absorbs Stripe processing fees out of this cut.';

-- Bring coaches on the old 15%/20% defaults up to 30%. Custom negotiated rates
-- (anything else) are left untouched.
update public.coaching_coaches
  set platform_fee_bps = 3000
  where platform_fee_bps in (1500, 2000);

-- ---------------------------------------------------------------------------
-- 6. Seed Jacob & Nuno as the launch duo (50/50 of the coach pool)
-- ---------------------------------------------------------------------------
-- NOTE: the production handles are 'jacoboestreichercoaching' and 'nunoliftz'
-- (the original 'jacob'/'nuno' guesses matched nothing, so the first run of
-- this migration seeded no partnership — re-running is safe and fixes that).
insert into public.coaching_partnerships (coach_a, coach_b)
select a.id, b.id
  from public.coaching_coaches a, public.coaching_coaches b
 where a.handle = 'jacoboestreichercoaching' and b.handle = 'nunoliftz'
   and not exists (
     select 1 from public.coaching_partnerships p
      where p.active
        and (p.coach_a in (a.id, b.id) or p.coach_b in (a.id, b.id))
   );
