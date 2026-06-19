-- Password reset support.
--
-- client-request-reset stamps password_reset_at when it emails a reset link.
-- client-set-password allows setting a NEW password without the current one
-- while that stamp is recent (60 min), then clears it. This makes "forgot
-- password" actually work for accounts that already have a password, and lets a
-- post-purchase buyer whose email already had a password get in. Normal in-app
-- password rotation (no recent reset stamp) still requires the current password.

ALTER TABLE clients
  ADD COLUMN IF NOT EXISTS password_reset_at timestamptz;

COMMENT ON COLUMN clients.password_reset_at IS
  'Set when a password reset link is emailed. While recent (60 min), client-set-password skips the current-password requirement. Cleared on a successful set.';
