-- R30z: Stripe event idempotency table. Stripe retries every 5xx, so without
-- this table the same event.id processes N times and double-onboards paying
-- clients. id is the PK; subsequent inserts of the same id fail with 23505
-- and the webhook short-circuits to a 200.
create table if not exists stripe_events (
  id text primary key,
  type text not null,
  received_at timestamptz not null default now()
);

create index if not exists stripe_events_received_at_idx on stripe_events (received_at desc);

-- Cleanup: drop events older than 90 days. Stripe's retry window is ~3 days
-- so 90 is generous; keep memory bounded.
-- (Schedule via pg_cron if desired post-launch.)
comment on table stripe_events is 'R30z: idempotency for Stripe webhook event.id; dedupes Stripe 5xx retries';

-- R30z bookings unique constraint on cal_com_booking_id. Cal.com retries
-- BOOKING_CREATED on 5xx, without this constraint, retries either insert
-- duplicates or 500. ON CONFLICT lets cal-com-webhook use upsert safely.
do $$
begin
  if exists (select 1 from information_schema.columns where table_name = 'bookings' and column_name = 'cal_com_booking_id')
     and not exists (select 1 from pg_constraint where conname = 'bookings_cal_com_booking_id_key') then
    alter table bookings add constraint bookings_cal_com_booking_id_key unique (cal_com_booking_id);
  end if;
end $$;
