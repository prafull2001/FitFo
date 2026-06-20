-- Coach email + password auth.
--
-- Coaches sign in to the dashboard with email + password (verified in apps/api,
-- which mints a signed coach session token). Password is PBKDF2-SHA256, stored
-- as "pbkdf2:<iter>:<salt_hex>:<hash_hex>" on coaching_coaches.password_hash.
-- The legacy passcode_hash column stays for backward-compatible header auth.

alter table public.coaching_coaches
  add column if not exists password_hash text,
  add column if not exists password_set_at timestamptz;

comment on column public.coaching_coaches.password_hash is
  'PBKDF2-SHA256 of the coach dashboard password (pbkdf2:<iter>:<salt_hex>:<hash_hex>). Set via the admin coaches panel.';
