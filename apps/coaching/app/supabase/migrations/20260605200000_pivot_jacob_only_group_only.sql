-- 2026-06-05 PIVOT: licensing model, Jacob solo, Group tier only.
--
-- Friday call landed on a different deal shape than the equity / two-coach
-- partnership we'd been planning around. Now: Ethan owns + operates the
-- platform, Jacob (and his org) owns the coaching business, Ethan takes a
-- percentage of gross revenue. No one-on-one. No Nuno. Single Group tier.
--
-- This migration:
--   1. Backfills clients.tier='one_on_one' to 'group' (1 row, Ethan's
--      1-on-1 test account). Resets any awaiting_first_call program state
--      to 'none' so the new (free,group) check constraint accepts it.
--   2. Backfills leads.tier_interest='one_on_one' to 'group' so the
--      historical funnel data survives the constraint change.
--   3. Drops the one-on-one capacity / pricing / Cal.com columns from the
--      coaches table.
--   4. Alters check constraints on:
--        clients.tier                      -> ('free','group')
--        clients.program_generation_state  -> drops 'awaiting_first_call'
--        bookings.kind                     -> ('group_call') only
--   5. Deletes Nuno's coach row. Cascades to voice_calibration +
--      coach_philosophy_rules + any clients still attached to him.
--      Nuno's 67 active (332 total) philosophy rules were archived to
--      _archived/nuno_philosophy_rules_2026-06-05.json before this
--      migration ran. Schema stays multi-coach so future licensees can
--      plug in by inserting a new coaches row + ingesting their content.
--
-- Companion changes in this same commit:
--   - SPA defines BRAND_NAME and JACOB_COACH_ID constants
--   - Edge functions strip 1-on-1 routing + hand-built program branches
--   - Demo data + Friday meeting collateral archived to .old/
--   - welcome-nuno.vercel.app taken offline

begin;

-- 1. Backfill any client still in the one_on_one tier OR awaiting state
update clients
   set tier = 'group',
       program_generation_state = case
         when program_generation_state = 'awaiting_first_call' then 'none'
         else program_generation_state
       end,
       program_generation_scheduled_at = null,
       assigned_coach_id = null  -- 1-on-1 routing is dead
 where tier = 'one_on_one'
    or program_generation_state = 'awaiting_first_call';

-- 2. Backfill leads.tier_interest historical data
update leads
   set tier_interest = 'group'
 where tier_interest = 'one_on_one';

-- 3. Drop coaches one-on-one columns
alter table coaches
  drop column if exists one_on_one_capacity,
  drop column if exists is_accepting_one_on_one,
  drop column if exists cal_com_one_on_one_url,
  drop column if exists cal_com_discovery_url,
  drop column if exists one_on_one_price_cents;

-- 4a. Tighten clients.tier check
alter table clients drop constraint if exists clients_tier_check;
alter table clients add constraint clients_tier_check
  check (tier in ('free','group'));

-- 4b. Drop awaiting_first_call from program_generation_state
alter table clients drop constraint if exists clients_program_generation_state_check;
alter table clients add constraint clients_program_generation_state_check
  check (program_generation_state in (
    'none','scheduled','generating','applied','failed'
  ));

-- 4c. Tighten bookings.kind to group_call only (table is currently empty
--     so no backfill needed; if a row had a one_on_one / discovery kind
--     this would error, intentional)
alter table bookings drop constraint if exists bookings_kind_check;
alter table bookings add constraint bookings_kind_check
  check (kind in ('group_call'));

-- 5. Delete Nuno's coach row. Many tables FK to coaches without ON
--    DELETE CASCADE; null those references first so the delete succeeds.
--    For tables where the coach_id column is essential to the row's
--    meaning (voice notes, philosophy rules, voice_calibration), delete
--    the rows outright.
do $$
declare
  nuno uuid := 'b50affa6-8515-4c90-a619-1fce62ed4bb5';
begin
  -- Null the FKs on tables where the row can stand on its own
  update leads set assigned_coach_id = null where assigned_coach_id = nuno;
  update leads set coach_preference = null where coach_preference = nuno;
  update clients set assigned_coach_id = null where assigned_coach_id = nuno;
  update clients set coach_id = 'effe4529-0af5-4850-8b17-12debedc1b4a' where coach_id = nuno;  -- reassign to Jacob

  -- Delete rows where the coach_id is core identity
  delete from messages where from_coach_id = nuno or to_coach_id = nuno;
  delete from coach_voice_notes where coach_id = nuno or to_coach_id = nuno;
  delete from voice_calibration where coach_id = nuno;
  delete from coach_philosophy_rules where coach_id = nuno;
  delete from coach_content_items where coach_id = nuno;
  delete from coach_actions where coach_id = nuno;
  delete from cohort_wins where coach_id = nuno;
  delete from cohort_week_stats where coach_id = nuno;
  delete from community_posts where coach_id = nuno;
  delete from community_comments where coach_id = nuno;
  delete from community_reactions where coach_id = nuno;
  delete from events where coach_id = nuno;
  -- exercise_library may be referenced by historical exercise_swaps; reassign to Jacob instead
  update exercise_library set coach_id = 'effe4529-0af5-4850-8b17-12debedc1b4a' where coach_id = nuno;
  delete from exercise_swaps where coach_id = nuno;
  delete from habits where coach_id = nuno;
  delete from meeting_notes where coach_id = nuno;
  delete from notifications where coach_id = nuno;
  delete from outreach_log where coach_id = nuno;
  delete from push_subscriptions where coach_id = nuno;
  delete from sessions where coach_id = nuno;
  -- sessions_upcoming is a view, not a base table; sessions delete above covers it
  delete from trajectory_updates where coach_id = nuno;
  -- workout_templates + programs are referenced by cycles/sessions; reassign instead of delete
  update workout_templates set coach_id = 'effe4529-0af5-4850-8b17-12debedc1b4a' where coach_id = nuno;
  update programs set coach_id = 'effe4529-0af5-4850-8b17-12debedc1b4a' where coach_id = nuno;
  delete from assistant_messages where coach_id = nuno;
  delete from bookings where coach_id = nuno;

  -- Nullable references on records that survive
  update client_macros set approved_by_coach_id = null where approved_by_coach_id = nuno;
  update nutrition_generations set applied_by_coach_id = null where applied_by_coach_id = nuno;
  update program_generations set applied_by_coach_id = null where applied_by_coach_id = nuno;

  -- Now the coach row is unreferenced
  delete from coaches where id = nuno;
end $$;

commit;
