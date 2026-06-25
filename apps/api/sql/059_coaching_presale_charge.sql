-- Presale "reserve now, charged at launch" support.
--
-- A coach in presale can collect card details up front while Stripe holds the
-- charge until a fixed launch date. Card-capture checkout creates the Stripe
-- subscription immediately with trial_end = launch_at (and forces card
-- collection), so $0 is charged now and everyone is auto-billed on the date.
--
-- Until that first charge lands, the entitlement sits in 'reserved': card on
-- file, no money taken, app access withheld. The launch-day invoice flips it to
-- 'active' / access_active = true (see coaching_webhook_handlers).

alter table public.coaching_coaches
  add column if not exists launch_at timestamptz;

comment on column public.coaching_coaches.launch_at is
  'Presale charge date. When set and presale_enabled is true, card-capture '
  'checkout uses this as the Stripe subscription trial_end so every reservation '
  'is automatically charged on this date.';

-- 'reserved': card saved via presale checkout, $0 charged, access withheld until
-- the launch-day charge succeeds.
alter table public.coaching_entitlements
  drop constraint if exists coaching_entitlements_status_check;

alter table public.coaching_entitlements
  add constraint coaching_entitlements_status_check
    check (status in ('reserved','pending','active','past_due','cancelled','expired'));
