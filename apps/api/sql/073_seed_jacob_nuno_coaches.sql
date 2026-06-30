-- Seed the Jacob & Nuno coach accounts with real email/password logins for the
-- 2:1 launch. The launch community (app.services.coaching_2on1_launch) is created
-- lazily and looks these coaches up by handle, so seeding them here just means
-- they can sign in to the coach dashboard right away.
--
-- password_hash is PBKDF2-SHA256 in the coaching_auth format
-- "pbkdf2:<iter>:<salt_hex>:<hash_hex>". The plaintext passwords are recorded
-- out-of-band (shared with Jacob & Nuno directly) and are NOT stored here.
--
-- Idempotent: re-running refreshes name/email/password on the existing row.
-- Upserts on email so coaches already seeded under storefront handles
-- (jacoboestreichercoaching, nunoliftz) still get dashboard passwords.

insert into public.coaching_coaches (handle, name, email, active, password_hash)
values
  (
    'jacob', 'Jacob', 'jacob@fitfo.app', true,
    'pbkdf2:200000:48c39c113716a28273bcc7625fa4ea18:5932c69881bd7afd6616c0c5eccdcb49cd71bcdab8da4733982d17d53b6b5a71'
  ),
  (
    'nuno', 'Nuno', 'nuno@fitfo.app', true,
    'pbkdf2:200000:dbcb588bbaf5e8df0da02bc7a32504cb:36caf1d8768bb7da5a54bf809eafb12cb717bf97ba020c551dde0149c68016ac'
  )
on conflict (email) do update
  set name          = excluded.name,
      active        = true,
      password_hash = excluded.password_hash;
