-- Client email + password auth. Built so test client #1 (Ethan dogfooding) can
-- install the PWA to home screen and sign back in after iOS WebKit nukes the
-- shared-storage context. Also unblocks real clients who want to use the app
-- from multiple devices without juggling client_token URLs.
--
-- Token-based sign-in (?ct=<token>) stays as-is for first-touch onboarding ,
-- the coach sends a link, the SPA stores the token, then prompts the client to
-- set a password so they can re-auth from any device.

alter table clients
  add column if not exists password_hash text,
  add column if not exists password_set_at timestamptz;

-- Case-insensitive unique on active client email so the login query is
-- deterministic. Soft-deleted / churned clients can keep their stale emails
-- without colliding with a new active client.
create unique index if not exists idx_clients_lower_email_unique
  on clients (lower(email))
  where status = 'active';

comment on column clients.password_hash is 'PBKDF2-SHA256, format: pbkdf2:<iter>:<salt_hex>:<derived_hex>';
comment on column clients.password_set_at is 'Null means client never set a password; SPA shows setup prompt';
