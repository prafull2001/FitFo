-- R3 panel fixes (applied to prod via Management API 2026-06-11):
-- 1. coaches.macro_auto_apply: approval-first macro mode. When false, the
--    Sunday engine stages adjustments as pending_coach_approval=true and
--    nothing reaches the client until the coach approves.
-- 2. dm_thread_index(): true DB-side DM thread aggregate (one row per
--    client conversation with unread count), replacing the 1000-row
--    window me-cohort used to build the inbox from.

alter table coaches add column if not exists macro_auto_apply boolean not null default true;

create or replace function dm_thread_index(p_coach uuid)
returns table(client_id uuid, last_body text, last_at timestamptz, last_from_client boolean, unread bigint)
language sql stable as $fn$
  select distinct on (coalesce(m.from_client_id, m.to_client_id))
    coalesce(m.from_client_id, m.to_client_id) as client_id,
    m.body as last_body,
    m.created_at as last_at,
    (m.from_client_id is not null) as last_from_client,
    (select count(*) from messages u
      where u.from_client_id = coalesce(m.from_client_id, m.to_client_id)
        and u.to_coach_id = p_coach
        and u.read_at is null) as unread
  from messages m
  where m.from_coach_id = p_coach or m.to_coach_id = p_coach
  order by coalesce(m.from_client_id, m.to_client_id), m.created_at desc
$fn$;
