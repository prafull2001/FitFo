-- 2026-06-08: per-client coach-supplied program constraints
--
-- Lets a coach write durable instructions that program-generate respects on
-- every future auto-cycle. Example: "client doesn't have a squat rack, sub
-- to hex bar deadlift", "no overhead pressing until shoulder cleared",
-- "client prefers full-body 3x over upper/lower 4x".
--
-- Stored as a single text column on clients so it persists across program
-- cycles (per-program-row would die on the next regenerate). Coach edits via
-- the new ClientProgramEditor textarea; program-generate reads it from the
-- client snapshot and injects it into the system prompt as binding
-- coach-supplied constraints.

alter table public.clients
  add column if not exists coach_program_constraints text default null;

comment on column public.clients.coach_program_constraints is
  'Free-text coach-supplied constraints that program-generate must respect on every future auto-cycle (e.g., equipment limits, injuries, exercise preferences). Edited via the per-client ClientProgramEditor.';
