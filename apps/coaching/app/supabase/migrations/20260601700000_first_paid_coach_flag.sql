-- Loop R19 fix (Greg + Devon, R18 sweep):
-- First-paid celebration was localStorage-only AND fired on comp clients
-- without any Stripe record. Both lies. Persist a server-side flag on
-- the coach record so:
--   1. The banner shows once across all devices, not once per browser.
--   2. The flag only sets when a real Stripe customer/subscription lands.
--
-- Audit trail lives in events table already; this column is just for
-- the cheap "already-celebrated?" check on every page load.

alter table coaches
  add column if not exists first_paid_celebrated_at timestamptz;
