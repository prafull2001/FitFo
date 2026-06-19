-- Panel Loop R3 P0: push_subscriptions.coach_id so coach push fan-out works.
--
-- voice-note-send/handleClientSend filters push_subscriptions by coach_id to
-- send a buzz to the coach when a client replies with a voice note. The
-- column didn't exist; the filter silently returned zero rows and the push
-- never fired (in-app notification still landed via notifications insert).
--
-- Adds coach_id + composite index for the fan-out query.

alter table push_subscriptions
  add column if not exists coach_id uuid references coaches(id) on delete cascade;

create index if not exists idx_push_subscriptions_coach_active
  on push_subscriptions (coach_id)
  where coach_id is not null and failed_at is null;
