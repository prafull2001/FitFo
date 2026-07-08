-- Admin-managed FitFo Pro promo codes (trials + permanent passes).
--
-- Complements env-based CREATOR_CODE_CODES / CREATOR_PASS_CODES with codes
-- created from the admin dashboard without redeploying.
--
-- Safe to re-run.

create extension if not exists pgcrypto;

create table if not exists public.admin_managed_codes (
  id                 uuid primary key default gen_random_uuid(),
  code_type          text not null
                       check (code_type in ('pro_trial', 'pro_pass')),
  code               text not null,
  label              text,
  trial_days         int check (trial_days is null or (trial_days >= 1 and trial_days <= 90)),
  expires_at         timestamptz,
  offering_id        text,
  active             boolean not null default true,
  redemption_count   int not null default 0,
  notes              text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create unique index if not exists admin_managed_codes_type_code_key
  on public.admin_managed_codes (code_type, upper(code));

create index if not exists admin_managed_codes_active_idx
  on public.admin_managed_codes (code_type, active, created_at desc);

comment on table public.admin_managed_codes is
  'FitFo Pro codes minted from the admin dashboard. Merged with env allowlists at redemption time.';
