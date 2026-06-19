-- R5 P0-1: config-driven N-coach identity.
--
-- Until now a coach's identity was a hardcoded jacob|nuno|demo union in
-- _shared/auth.ts, so a third coach could not exist without a code edit and
-- every write path silently attributed to coach #1. This makes coach identity
-- a DATA row: a new coach = a coaches row with a passcode_hash (and their own
-- from_email for outbound mail), no code change.
--
-- passcode_hash = SHA-256 hex of the raw coach passcode the SPA sends in the
-- X-Coach-Passcode header. The env passcodes (JACOB_PASSCODE / NUNO_COACH_
-- PASSCODE / DEMO_PASSCODE / COACH_PASSCODE) keep working unchanged; this is
-- purely additive so the live deployment is undisturbed.

alter table coaches add column if not exists passcode_hash text;
alter table coaches add column if not exists from_email text;

-- One coach per passcode. Partial so the many existing rows with NULL hashes
-- do not collide.
create unique index if not exists idx_coaches_passcode_hash
  on coaches(passcode_hash)
  where passcode_hash is not null;

comment on column coaches.passcode_hash is
  'SHA-256 hex of the coach''s X-Coach-Passcode. Set this (plus active=true) to onboard a coach by data instead of a code edit. NULL = env-passcode coach.';
comment on column coaches.from_email is
  'Outbound mail sender for this coach (e.g. "Jane Coaching <hi@janefit.com>"). Falls back to RESEND_FROM env then a generic default when NULL.';
