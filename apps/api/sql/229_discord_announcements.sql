-- 229: Discord announcements idempotency log.
--
-- The stats bot (app/services/discord_announcements.py) posts three times a
-- day (morning / midday / evening, scheduled in UTC) to a Discord webhook.
-- The scheduler is an every-few-minutes tick, not a once-a-day cron, so this
-- table is what makes each slot fire exactly once per UTC day: the tick
-- CLAIMS the (kind, post_date) row first, then posts, and deletes the claim
-- if the webhook call fails so a later tick can retry. A primary-key conflict
-- on insert means "already posted (or another instance is posting right
-- now)" — skip.
--
-- Safe to re-run.

create table if not exists public.discord_announcement_log (
  kind text not null check (kind in ('morning', 'midday', 'evening')),
  post_date date not null,
  posted_at timestamptz not null default now(),
  primary key (kind, post_date)
);

-- Service-role access only (no user-facing reads); RLS with no policies
-- blocks anon/authenticated while the service key bypasses RLS.
alter table public.discord_announcement_log enable row level security;
