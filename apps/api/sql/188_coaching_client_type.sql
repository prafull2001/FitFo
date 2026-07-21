-- Client type: 1:1 coaching vs coaching community.
--
-- The roster mixes two products that need different handling and different
-- filters on the coach dashboard: private 1:1 clients, and members who joined
-- a coaching community. `source` already records HOW a client arrived
-- ('access_code', 'hub', 'manual', …); this records WHAT they bought, which
-- provenance only sometimes implies.
--
-- Set at access-code issue time: inferred from origin when the client came in
-- through a community entry point (e.g. fitfo.app/community), otherwise chosen
-- by the coach in the add-client modal.

alter table public.coaching_clients
  add column if not exists client_type text not null default 'one_on_one';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'coaching_clients_client_type_chk'
  ) then
    alter table public.coaching_clients
      add constraint coaching_clients_client_type_chk
      check (client_type in ('one_on_one', 'community'));
  end if;
end $$;

-- Roster filtering is always scoped to one coach.
create index if not exists coaching_clients_coach_client_type_idx
  on public.coaching_clients (coach_id, client_type);

comment on column public.coaching_clients.client_type is
  'Which product this client is on: one_on_one (private coaching) or community (coaching community member).';
