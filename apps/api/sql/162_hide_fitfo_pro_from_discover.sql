-- Platform FitFo Pro nutrition coach must not appear in Discover.
-- Requires listed_in_discover (sql/154). Safe to re-run.

update public.coaching_coaches
set listed_in_discover = false
where handle = 'fitfo-pro'
   or email = 'pro-nutrition@fitfo.app'
   or id = 'a1000000-0000-4000-8000-0000000000f1';
