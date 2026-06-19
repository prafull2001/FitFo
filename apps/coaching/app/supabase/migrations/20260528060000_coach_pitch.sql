-- ============================================================================
-- Per-coach pitch column.
--
-- The pitch is what the qualifier LLM uses when recommending a specific
-- coach. Stored on coaches.pitch so each coach controls their own narrative.
-- Default seeds for Jacob + Nuno are conservative; coaches edit in Settings.
-- ============================================================================

alter table coaches add column if not exists pitch text;

-- Seed defaults (only when pitch is null/empty so we don't overwrite a coach
-- that has edited their own).
update coaches
set pitch = 'Jacob writes strength and performance programming. Direct, no-fluff coaching. Best fit for athletes returning from time off, lifters who want their PRs back, and people who do better with a clear structured plan they can trust.'
where email = 'jacob@placeholder.coach' and (pitch is null or pitch = '');

update coaches
set pitch = 'Nuno specializes in long-game athlete development. Technical eye, recovery-aware programming. Best fit for clients who want to feel better while getting stronger, people coming back from injury, or anyone who values warm-up and recovery as much as the lift.'
where email = 'nuno@placeholder.coach' and (pitch is null or pitch = '');
