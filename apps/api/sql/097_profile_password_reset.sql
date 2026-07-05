-- Password reset support for athlete email/password accounts.

alter table public.profiles
  add column if not exists password_reset_at timestamptz;

comment on column public.profiles.password_reset_at is
  'Set when a password reset email is sent. While recent (60 min), reset-password accepts a signed token without the current password. Cleared on success.';
