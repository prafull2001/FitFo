-- P1 grind schema changes.
--
-- 1. P1-24: persist the App / App+Calls self-built program server-side so it
--    survives a device switch / PWA reinstall / storage clear. Was localStorage
--    only, which IS the product for those tiers. log "self-program-save" writes
--    this; me-client returns it; the SPA keeps localStorage as a cache.
alter table clients add column if not exists self_program jsonb;

-- 2. P1-26: enforce one active assignment per client. The three apply paths
--    (program-generate auto-apply, leads approveProgram, admin
--    createProgramOverride) now archive the prior active program before
--    inserting, but historical rows may already have stacked. Collapse any
--    duplicates first (keep the one bound to a client_cycle, else the most
--    recently assigned), then add a partial unique index so the invariant can
--    never silently break again.
with ranked as (
  select p.id,
    row_number() over (
      partition by p.client_id
      order by
        (exists (select 1 from client_cycles cc where cc.program_id = p.id)) desc,
        p.assigned_at desc nulls last,
        p.created_at desc
    ) as rn
  from programs p
  where p.is_template = false and p.status = 'active'
)
update programs set status = 'archived'
where id in (select id from ranked where rn > 1);

create unique index if not exists idx_one_active_program_per_client
  on programs (client_id)
  where is_template = false and status = 'active';
