-- Per-user notification preferences for BOTH clients and coaches.
-- Replaces the dormant, client-only `notification_preferences` table with a
-- design that covers coaches too and supports muting individual notification
-- categories on top of the master push / email channel toggles.
--
-- The in-app bell always shows everything; these toggles only gate the push +
-- email delivery channels (per the product decision).
create table if not exists notification_prefs (
  owner_type        text not null check (owner_type in ('client','coach')),
  owner_id          uuid not null,
  push_enabled      boolean not null default true,
  email_enabled     boolean not null default true,
  -- category keys the user has muted (see _shared/notify_prefs.ts CATEGORIES)
  muted_categories  text[] not null default '{}',
  updated_at        timestamptz not null default now(),
  primary key (owner_type, owner_id)
);
alter table notification_prefs enable row level security;
-- Service-role only, like the rest of the platform.
