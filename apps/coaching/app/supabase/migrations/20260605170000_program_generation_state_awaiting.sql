-- Add 'awaiting_first_call' to the program_generation_state enum-via-check.
-- This is the state a one_on_one client sits in between intake submit and
-- the coach hand-building the program on the discovery call. No tick will
-- pick it up. The coach triggers program-generate manually when the call
-- wraps (see coach-side action).

alter table clients
  drop constraint if exists clients_program_generation_state_check;

alter table clients
  add constraint clients_program_generation_state_check
  check (program_generation_state in (
    'none',
    'scheduled',
    'generating',
    'applied',
    'failed',
    'awaiting_first_call'
  ));
