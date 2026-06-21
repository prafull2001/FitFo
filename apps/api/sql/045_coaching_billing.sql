-- Coaching billing — Stripe Connect checkout + app entitlements (web-side sell).
--
-- Context: coaching is sold on the WEB (fitfo.app/<handle>) via Stripe, NOT
-- through App Store IAP. The FitFo app only ever READS entitlement state; it
-- never shows a purchase path (Apple anti-steering). App billing stays on
-- RevenueCat (subscription_state) and is unrelated to this slice.
--
-- This migration is the data foundation:
--   1. Stripe Connect columns on coaching_coaches  — each coach connects their
--      own Stripe account; FitFo skims an application_fee (platform_fee_bps).
--   2. coaching_offers       — the BILLABLE catalog. Onboarding keeps offers as
--      flexible draft jsonb (coaching_coach_onboarding.offers); publishing an
--      offer commits a row here with a concrete Stripe product/price.
--   3. coaching_entitlements — the app's SOURCE OF TRUTH for coaching access.
--      Webhook grants/revokes; the mobile app gates on access_active.
--   4. coaching_applications — application-before-pay flow (high-ticket / 1:1).
--
-- Idempotency for the webhook reuses the existing coaching_stripe_events table.
-- Safe to re-run.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- 1. Stripe Connect on the coach
-- ---------------------------------------------------------------------------
alter table public.coaching_coaches
  add column if not exists stripe_account_id      text,
  add column if not exists stripe_account_status  text not null default 'none'
    check (stripe_account_status in ('none','pending','active','restricted','disabled')),
  add column if not exists stripe_charges_enabled boolean not null default false,
  add column if not exists stripe_payouts_enabled boolean not null default false,
  add column if not exists platform_fee_bps       int not null default 1500;

comment on column public.coaching_coaches.stripe_account_id is
  'Stripe Connect account id (acct_...). Null until the coach starts Connect onboarding.';
comment on column public.coaching_coaches.stripe_account_status is
  'Connect onboarding/eligibility: none -> pending -> active (charges+payouts enabled) | restricted | disabled. Synced from account.updated webhook.';
comment on column public.coaching_coaches.platform_fee_bps is
  'FitFo cut on each charge, in basis points (1500 = 15%). Applied as Stripe application_fee on Connect charges.';

create unique index if not exists coaching_coaches_stripe_account_id_key
  on public.coaching_coaches (stripe_account_id)
  where stripe_account_id is not null;

-- ---------------------------------------------------------------------------
-- 2. Billable offer catalog
-- ---------------------------------------------------------------------------
create table if not exists public.coaching_offers (
  id                 uuid primary key default gen_random_uuid(),
  coach_id           uuid not null references public.coaching_coaches(id) on delete cascade,
  slug               text not null,                 -- stable per coach; used in /<handle>?offer=<slug>
  name               text not null,
  description        text,
  offer_type         text not null
                       check (offer_type in ('subscription','one_time','payment_plan','application')),
  amount_cents       int  not null check (amount_cents >= 0),
  currency           text not null default 'usd',
  -- subscription: billing cadence. one_time/payment_plan: null.
  billing_interval   text check (billing_interval in ('month','year')),
  -- payment_plan: total installments charged (amount_cents is the PER-installment charge).
  installment_count  int  check (installment_count is null or installment_count >= 2),
  -- application: gate checkout behind coach approval (also implied by offer_type='application').
  requires_application boolean not null default false,
  capacity           int,                           -- optional cohort cap for this offer
  -- Stripe objects on the coach's CONNECTED account (created lazily at publish).
  stripe_product_id  text,
  stripe_price_id    text,
  active             boolean not null default true,
  sort_order         int not null default 0,
  metadata           jsonb not null default '{}'::jsonb,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (coach_id, slug)
);

create index if not exists coaching_offers_coach_active_idx
  on public.coaching_offers (coach_id, active, sort_order);

comment on table public.coaching_offers is
  'Billable, published offers. The draft/builder lives in coaching_coach_onboarding.offers (jsonb); publishing commits a row here with a concrete Stripe price on the coach''s connected account.';

-- ---------------------------------------------------------------------------
-- 3. Entitlements — the app's source of truth for coaching access
-- ---------------------------------------------------------------------------
create table if not exists public.coaching_entitlements (
  id                       uuid primary key default gen_random_uuid(),
  coach_id                 uuid not null references public.coaching_coaches(id) on delete cascade,
  client_id                uuid references public.coaching_clients(id) on delete set null,
  offer_id                 uuid references public.coaching_offers(id) on delete set null,
  -- FitFo app account. Nullable link column (no hard FK across the identity
  -- boundary, per migration audit) — populated when the buyer claims/links
  -- their app account on the success page.
  profile_id               uuid,
  email                    text not null,
  -- Derived gate the mobile app reads. Maintained by the webhook from status.
  access_active            boolean not null default false,
  status                   text not null default 'pending'
                             check (status in ('pending','active','past_due','cancelled','expired')),
  stripe_customer_id       text,
  stripe_subscription_id   text,
  stripe_checkout_session_id text,
  current_period_end       timestamptz,
  cancel_at_period_end     boolean not null default false,
  granted_at               timestamptz,
  revoked_at               timestamptz,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now()
);

-- One entitlement per Stripe subscription (dedupes webhook upserts).
create unique index if not exists coaching_entitlements_subscription_key
  on public.coaching_entitlements (stripe_subscription_id)
  where stripe_subscription_id is not null;

-- App lookup: "does this account have active coaching, and with whom?"
create index if not exists coaching_entitlements_profile_active_idx
  on public.coaching_entitlements (profile_id, access_active)
  where profile_id is not null;
create index if not exists coaching_entitlements_email_idx
  on public.coaching_entitlements (lower(email));
create index if not exists coaching_entitlements_coach_idx
  on public.coaching_entitlements (coach_id, access_active);

comment on table public.coaching_entitlements is
  'SOURCE OF TRUTH for coaching access in the mobile app. Granted by the Stripe webhook on checkout.session.completed; revoked on payment failure / cancellation. The app gates on access_active and never writes here.';
comment on column public.coaching_entitlements.profile_id is
  'FitFo app account that claimed this entitlement. Nullable until the buyer links their account on the post-checkout success page.';
comment on column public.coaching_entitlements.access_active is
  'The single flag the mobile app reads to unlock coaching. Kept in sync with status by the webhook.';

-- ---------------------------------------------------------------------------
-- 4. Applications — application-before-pay flow
-- ---------------------------------------------------------------------------
create table if not exists public.coaching_applications (
  id                  uuid primary key default gen_random_uuid(),
  coach_id            uuid not null references public.coaching_coaches(id) on delete cascade,
  offer_id            uuid references public.coaching_offers(id) on delete set null,
  email               text not null,
  name                text,
  answers             jsonb not null default '{}'::jsonb,
  status              text not null default 'pending'
                        check (status in ('pending','approved','rejected','paid')),
  -- Set when a coach approves: the single-use checkout link sent to the applicant.
  checkout_url        text,
  checkout_session_id text,
  decided_at          timestamptz,
  created_at          timestamptz not null default now()
);

create index if not exists coaching_applications_coach_status_idx
  on public.coaching_applications (coach_id, status, created_at desc);

comment on table public.coaching_applications is
  'Application-before-pay submissions. Coach reviews; on approval a single-use Stripe checkout link is generated and the status moves pending -> approved -> paid.';
