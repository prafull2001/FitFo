-- Enforce the single-active-program invariant.
--
-- Background: admin/decideClientProgram archives a client's prior active
-- program before activating a new one, but three other apply paths did not:
--   1. program-generate auto-apply (intake + weekly_review)
--   2. leads/approveProgram (coach approves a pending_review generation)
--   3. admin/createProgramOverride (coach hand-builds a program)
-- Each of those inserted a fresh status='active' non-template row WITHOUT
-- archiving the existing one, so over time a client accumulates multiple
-- status='active' programs. The edge-function fix (archive-first, matching
-- decideClientProgram) stops new dups; this migration cleans up the existing
-- ones and adds a DB-level backstop so it can never happen again.
--
-- Clients are unaffected today: me-client renders the program via the current
-- client_cycles.program_id, so the cycle-bound program is the one the client
-- actually sees. me-cohort.active_program and program-progress instead pick
-- "newest active by assigned_at", which can diverge on an assigned_at tie.

-- 1. Cleanup. For each client, keep exactly one active non-template program and
--    archive the rest. The keeper is, in priority order:
--      a. the program bound to the client's CURRENT cycle (today within
--         [start_date, end_date], highest cycle_number) — preserves exactly what
--         the client sees, so nobody's program changes.
--      b. otherwise the newest active program by assigned_at (tie-break
--         created_at, then id) — matches me-cohort / program-progress, so the
--         coach-facing "active program" stays stable and no client who is
--         momentarily between cycles is left with zero active programs.
with current_cycle as (
  select distinct on (client_id) client_id, program_id
  from client_cycles
  where start_date <= (now() at time zone 'utc')::date
    and end_date   >= (now() at time zone 'utc')::date
  order by client_id, cycle_number desc
),
keeper as (
  select distinct on (p.client_id) p.client_id, p.id as program_id
  from programs p
  left join current_cycle cc on cc.client_id = p.client_id
  where p.is_template = false
    and p.status = 'active'
    and p.client_id is not null
  order by
    p.client_id,
    (cc.program_id is not null and cc.program_id = p.id) desc,  -- cycle-bound first
    p.assigned_at desc nulls last,
    p.created_at  desc nulls last,
    p.id desc
)
update programs p
set status = 'archived'
from keeper k
where p.client_id = k.client_id
  and p.is_template = false
  and p.status = 'active'
  and p.id <> k.program_id;

-- 2. Backstop. At most one active non-template program per client. Created
--    AFTER the cleanup above (same transaction) so it cannot fail on the
--    pre-existing dup rows. A concurrent double-apply now errors on insert
--    rather than silently stacking a second active program.
create unique index if not exists idx_programs_one_active_per_client
  on programs (client_id)
  where is_template = false and status = 'active';
