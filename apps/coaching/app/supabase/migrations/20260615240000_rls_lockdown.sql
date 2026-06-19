-- SECURITY lockdown (launch blocker found by the panel + a deeper view leak found
-- while fixing it). The app's model: edge functions use the service-role key (which
-- BYPASSES RLS and grants); the SPA only talks to edge functions plus a few RLS-denied
-- reads. So we can lock the public schema down hard with zero app impact.
--
-- Three holes closed:
-- (1) 14 tables shipped with RLS OFF + anon GRANT ALL, so anyone with the public anon
--     key could read business config and self-mint+redeem a free Group promo via
--     PostgREST. Proven live by the panel.
-- (2) anon/authenticated held write grants (INSERT/UPDATE/DELETE/...) on ~87 more
--     tables, leaving data protection resting on RLS alone with no grant-layer backstop.
-- (3) Several reporting VIEWS (client_adherence, weight_trend, client_prs, habit_streaks,
--     client_recovery, cohort_week_stats, ...) were owned by postgres WITHOUT
--     security_invoker, so they ran as the owner and BYPASSED RLS: anon could read live
--     client adherence / weight / PR / recovery data straight through them. Found and
--     fixed here by forcing security_invoker so views respect the caller's RLS.
--
-- Applied to prod directly; this file records it. Idempotent + forward-proof (operates
-- on the current catalog, so a future table/view that forgets to lock down is caught on
-- the next run).

-- Tables: enable + force RLS, and revoke EVERYTHING from anon/authenticated on any
-- table still RLS-off (the original 14). service_role is unaffected.
do $$
declare t text;
begin
  for t in
    select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and relrowsecurity = false
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

-- Every table: revoke WRITE privileges from anon/authenticated (they never write
-- directly; all writes go through service-role edge functions). SELECT is left intact
-- so intentional public-read tables (foods, published testimonials, etc.) keep working
-- under their RLS policies.
do $$
declare t text;
begin
  for t in
    select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
  loop
    execute format('revoke insert, update, delete, truncate, references, trigger on public.%I from anon, authenticated', t);
  end loop;
end $$;

-- Views: force security_invoker (so a view respects the CALLER's RLS instead of running
-- as its postgres owner and bypassing RLS) and revoke write privileges.
do $$
declare v text;
begin
  for v in
    select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'v'
  loop
    execute format('alter view public.%I set (security_invoker = on)', v);
    execute format('revoke insert, update, delete, truncate, references, trigger on public.%I from anon, authenticated', v);
  end loop;
end $$;
