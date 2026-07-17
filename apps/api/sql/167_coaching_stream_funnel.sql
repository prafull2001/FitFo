-- First live-stream view funnel: COACHING20 push + 2-day COACHING1W follow-up.
-- Safe to re-run.

create extension if not exists pgcrypto;

create table if not exists public.notification_open_events (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles(id) on delete cascade,
  kind        text not null,
  promo_code  text,
  opened_at   timestamptz not null default now(),
  created_at  timestamptz not null default now()
);

create unique index if not exists notification_open_events_user_kind_key
  on public.notification_open_events (user_id, kind);

create index if not exists notification_open_events_kind_opened_at_idx
  on public.notification_open_events (kind, opened_at desc);

comment on table public.notification_open_events is
  'Server-side push tap/open events for funnel follow-ups (e.g. coaching stream offers).';

-- Promo codes for the stream funnel. Configure matching RevenueCat offerings in the dashboard:
--   COACHING20 -> 20% off first month (offering_id coaching20)
--   COACHING1W -> $1 intro week (offering_id coaching_1week) or 7-day backend trial fallback
insert into public.admin_managed_codes (
  code_type,
  code,
  label,
  trial_days,
  offering_id,
  active,
  notes
)
select
  'pro_trial',
  'COACHING20',
  'First stream — 20% off first month',
  null,
  'coaching20',
  true,
  'Sent after a user joins their first coaching livestream as audience.'
where not exists (
  select 1
  from public.admin_managed_codes
  where code_type = 'pro_trial'
    and upper(code) = 'COACHING20'
);

insert into public.admin_managed_codes (
  code_type,
  code,
  label,
  trial_days,
  offering_id,
  active,
  notes
)
select
  'pro_trial',
  'COACHING1W',
  'First stream follow-up — $1 first week',
  7,
  'coaching_1week',
  true,
  'Follow-up 2 days after COACHING20 tap with no purchase. Redeem grants 7-day Pro trial when RC intro is unavailable.'
where not exists (
  select 1
  from public.admin_managed_codes
  where code_type = 'pro_trial'
    and upper(code) = 'COACHING1W'
);
