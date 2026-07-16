-- Capture the signed-in user's contact info on client error reports so support
-- can reach the affected person directly (previously reports were anonymous).

alter table if exists public.app_error_reports
  add column if not exists user_email text,
  add column if not exists user_name text;
