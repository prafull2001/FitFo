-- Viral social layer for the free community feed.
--
-- Five things in one migration because they ship as one product surface:
--   1) Threaded comments on feed posts (+ reactions on comments).
--   2) A tightened three-kind reaction palette (see below).
--   3) Member freeform posting reopened on the Feed channel (164 closed it),
--      plus an optional general location pin on each post.
--   4) A general (city-level) location pin on profiles so members can find
--      training partners near them. Coordinates are deliberately coarse — see
--      the comment on profiles.location_precision.
--   5) Open "macro_public" challenges (Strava-style) that anyone can join, and
--      friend-to-friend DM threads.
--
-- Safe to re-run.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- 1) Reactions — three kinds, deliberately.
--
--    The palette is fire / flex / clap: hype, respect, encouragement. Three
--    distinct social signals with no overlap, all three already legal under the
--    original 152 constraint, and few enough to render inline on a card with no
--    picker modal. A long tail of general-purpose emoji (like / celebrate /
--    funny / mind_blown / ...) was considered and rejected: it makes the feed
--    read as cluttered rather than premium, and splits the same intent across
--    near-synonyms so no single count ever looks meaningful.
--
--    `strong` is dropped from the original four (it duplicated `flex`), so any
--    existing rows are remapped. The remap is written as "anything not in the
--    final set" so this is safe to run over a database that briefly held a
--    wider palette.
--
--    The remap CANNOT be a bare UPDATE. `unique (post_id, profile_id, kind)`
--    means a member who reacted with two retired kinds on the same post (the
--    wider palette allowed stacking) would collapse both rows onto 'fire' and
--    abort the migration on a duplicate key. So redundant rows are deleted
--    first, keeping exactly one reaction per member per post.
-- ---------------------------------------------------------------------------
alter table public.community_reactions
  drop constraint if exists community_reactions_kind_check;

-- (a) Member already has a surviving 'fire' here — their retired rows are noise.
delete from public.community_reactions r
where r.kind not in ('fire','flex','clap')
  and exists (
    select 1
    from public.community_reactions keep
    where keep.post_id = r.post_id
      and keep.profile_id = r.profile_id
      and keep.kind = 'fire'
  );

-- (b) Multiple retired rows left for the same member+post — keep the earliest.
--     Compared as text because uuid has no min() aggregate.
delete from public.community_reactions r
where r.kind not in ('fire','flex','clap')
  and r.id::text <> (
    select min(x.id::text)
    from public.community_reactions x
    where x.post_id = r.post_id
      and x.profile_id = r.profile_id
      and x.kind not in ('fire','flex','clap')
  );

-- (c) Now collision-free.
update public.community_reactions
set kind = 'fire'
where kind not in ('fire','flex','clap');

alter table public.community_reactions
  add constraint community_reactions_kind_check
  check (kind in ('fire','flex','clap'));

comment on constraint community_reactions_kind_check on public.community_reactions is
  'Reaction palette (3 kinds, intentionally). Keep in sync with community._REACTION_KINDS (api) and REACTION_EMOJI (mobile).';

-- ---------------------------------------------------------------------------
-- 2) Comments — one level of replies (parent_comment_id), denormalized author
--    fields so the thread serializes without a profile join (same trick as
--    community_posts). comment_count on the post is kept in sync by the API.
-- ---------------------------------------------------------------------------
create table if not exists public.community_post_comments (
  id                uuid primary key default gen_random_uuid(),
  post_id           uuid not null references public.community_posts(id) on delete cascade,
  -- Non-null: replies live one level deep only (the API rejects deeper nesting).
  parent_comment_id uuid references public.community_post_comments(id) on delete cascade,
  author_profile_id uuid not null,
  author_name       text not null,
  author_handle     text,
  author_avatar_url text,
  author_role       text not null default 'member'
                      check (author_role in ('member','creator','coach','staff','moderator')),
  body              text not null check (char_length(body) between 1 and 2000),
  status            text not null default 'visible'
                      check (status in ('visible','hidden','removed')),
  removed_reason    text,
  reaction_count    int not null default 0,
  reply_count       int not null default 0,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

-- Thread read path: oldest-first under a post, replies grouped by parent.
create index if not exists community_post_comments_post_idx
  on public.community_post_comments (post_id, created_at)
  where status = 'visible';
create index if not exists community_post_comments_parent_idx
  on public.community_post_comments (parent_comment_id, created_at)
  where parent_comment_id is not null;
-- Rate limiting / moderation lookups by author.
create index if not exists community_post_comments_author_idx
  on public.community_post_comments (author_profile_id, created_at desc);

create table if not exists public.community_comment_reactions (
  id          uuid primary key default gen_random_uuid(),
  comment_id  uuid not null references public.community_post_comments(id) on delete cascade,
  profile_id  uuid not null,
  kind        text not null default 'fire'
                check (kind in ('fire','flex','clap')),
  created_at  timestamptz not null default now(),
  unique (comment_id, profile_id, kind)
);

-- `create table if not exists` above is a no-op on a database that already has
-- this table, so the palette is reconciled explicitly — otherwise a database
-- created while the set was wider would keep the wider constraint.
alter table public.community_comment_reactions
  drop constraint if exists community_comment_reactions_kind_check;

-- Same two-step dedupe as community_reactions above: `unique (comment_id,
-- profile_id, kind)` would reject two retired kinds collapsing onto 'fire'.
delete from public.community_comment_reactions r
where r.kind not in ('fire','flex','clap')
  and exists (
    select 1
    from public.community_comment_reactions keep
    where keep.comment_id = r.comment_id
      and keep.profile_id = r.profile_id
      and keep.kind = 'fire'
  );

delete from public.community_comment_reactions r
where r.kind not in ('fire','flex','clap')
  and r.id::text <> (
    select min(x.id::text)
    from public.community_comment_reactions x
    where x.comment_id = r.comment_id
      and x.profile_id = r.profile_id
      and x.kind not in ('fire','flex','clap')
  );

update public.community_comment_reactions
set kind = 'fire'
where kind not in ('fire','flex','clap');

alter table public.community_comment_reactions
  alter column kind set default 'fire';

alter table public.community_comment_reactions
  add constraint community_comment_reactions_kind_check
  check (kind in ('fire','flex','clap'));

create index if not exists community_comment_reactions_comment_idx
  on public.community_comment_reactions (comment_id);

alter table public.community_post_comments enable row level security;
alter table public.community_post_comments force row level security;
revoke all on public.community_post_comments from anon, authenticated;

alter table public.community_comment_reactions enable row level security;
alter table public.community_comment_reactions force row level security;
revoke all on public.community_comment_reactions from anon, authenticated;

comment on table public.community_post_comments is
  'Comments on free-community feed posts. One reply level. Service-role API only.';

-- ---------------------------------------------------------------------------
-- 3) Reopen member posting on the Feed channel.
--    164_community_member_posts_closed.sql locked every channel read-only. The
--    feed cannot go viral if only staff can post, so `general` becomes the
--    member-writable Feed. Wins stays auto-only (it is the celebration engine),
--    and events / getting_started stay staff-only.
-- ---------------------------------------------------------------------------
update public.community_channels
set
  name = 'Feed',
  description = 'Post your training, PRs, and progress. Comment, react, and find people near you.',
  icon = 'people-outline',
  is_read_only = false,
  post_min_role = 'member'
where key = 'general';

-- Optional location pin on a post (e.g. "Venice, CA"). Coarse by design:
-- label + approximate lat/lng, never a precise device fix.
--
-- NOTE: comment/column prose literals in this file avoid apostrophes and
-- semicolons. Browser SQL editors can collapse a doubled quote into a single
-- one on paste, which silently ends the literal and turns the rest of the
-- sentence into SQL tokens. They also split on semicolons even inside quotes,
-- so a fragment like "(a < b)" can run as SQL and fail with relation "a"
-- does not exist. Columns named a_hidden / b_hidden must be double-quoted in
-- COMMENT ON COLUMN (public.dm_threads.a_hidden parses as relation "a" in some
-- editors). Keep prose apostrophe-free and use periods instead of ";".
alter table public.community_posts
  add column if not exists place_label text,
  add column if not exists place_lat numeric(8, 4),
  add column if not exists place_lng numeric(9, 4);

comment on column public.community_posts.place_label is
  'Human label for the post pin, e.g. "Austin, TX". Free text, member supplied.';
comment on column public.community_posts.place_lat is
  'Approximate latitude (4dp ~= 11m, rounded further by the API before write).';

-- Feed cards carry a place chip, so index the recent-with-a-pin read path.
create index if not exists community_posts_place_idx
  on public.community_posts (created_at desc)
  where place_lat is not null;

-- ---------------------------------------------------------------------------
-- 4) Profile location pin — the "who trains near me" seam.
--
--    location_precision records how coarse the stored point is. The API rounds
--    to `city` (2dp, ~1.1km) by default so a pin never reveals a home address,
--    and location_visibility gates who can see it at all.
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists location_label text,
  add column if not exists location_city text,
  add column if not exists location_region text,
  add column if not exists location_country text,
  add column if not exists location_lat numeric(8, 4),
  add column if not exists location_lng numeric(9, 4),
  add column if not exists location_precision text not null default 'city',
  add column if not exists location_visibility text not null default 'community',
  add column if not exists location_updated_at timestamptz,
  add column if not exists location_prompt_dismissed_at timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'profiles_location_precision_check'
  ) then
    alter table public.profiles
      add constraint profiles_location_precision_check
      check (location_precision in ('city','region'));
  end if;
  if not exists (
    select 1 from pg_constraint where conname = 'profiles_location_visibility_check'
  ) then
    alter table public.profiles
      add constraint profiles_location_visibility_check
      check (location_visibility in ('off','friends','community'));
  end if;
end $$;

comment on column public.profiles.location_precision is
  'How coarse the stored point is: city (2dp, ~1km) or region (1dp, ~11km). The API never stores a raw device fix.';
comment on column public.profiles.location_visibility is
  'off = hidden everywhere. friends = friends only. community = discoverable in Nearby.';
comment on column public.profiles.location_prompt_dismissed_at is
  'Set when the member dismisses the "add your location" prompt so we stop nagging.';

-- Nearby scans filter on visibility then bound-box on lat/lng.
create index if not exists profiles_location_idx
  on public.profiles (location_visibility, location_lat, location_lng)
  where location_lat is not null;

-- ---------------------------------------------------------------------------
-- 5a) Open public challenges. 117 shipped `scope = 'macro_public'` as a
--     schema-ready but unbuilt value; these columns are what it needs to be a
--     browsable, self-joinable challenge with a cover and a description.
-- ---------------------------------------------------------------------------
alter table public.challenges
  add column if not exists description text,
  add column if not exists cover_emoji text,
  add column if not exists join_policy text not null default 'invite',
  add column if not exists participant_count int not null default 0,
  add column if not exists max_participants int,
  add column if not exists is_featured boolean not null default false,
  add column if not exists sort_weight int not null default 0,
  add column if not exists seed_key text;

-- Idempotent seeding of the official challenges below. Deliberately NOT a
-- partial index: Postgres cannot infer a partial index for `on conflict
-- (seed_key)`, and a plain unique index already permits many NULLs.
create unique index if not exists challenges_seed_key_key
  on public.challenges (seed_key);

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'challenges_join_policy_check'
  ) then
    alter table public.challenges
      add constraint challenges_join_policy_check
      check (join_policy in ('invite','open'));
  end if;
end $$;

comment on column public.challenges.join_policy is
  'invite = participants must be invited (friend challenges). open = anyone may self-join (public challenges).';
comment on column public.challenges.participant_count is
  'Cached count of accepted participants so the browse list is O(1) per row.';

-- Browse path: open + active, featured first.
create index if not exists challenges_public_browse_idx
  on public.challenges (status, is_featured desc, sort_weight desc, created_at desc)
  where scope = 'macro_public';

-- `total_reps` powers "100 bench reps this week"-style challenges, the closest
-- lifting analogue to a Strava 5k. Rebuild the check to include it.
alter table public.challenges
  drop constraint if exists challenges_metric_type_check;
alter table public.challenges
  add constraint challenges_metric_type_check
  check (metric_type in ('workout_count','exercise_pr','total_volume','total_reps'));

-- Public challenges have no single human host; they belong to FitFo. host_id is
-- NOT NULL and FK'd to profiles, so seeded rows are hosted by the first staff /
-- oldest profile and flagged with is_official.
alter table public.challenges
  add column if not exists is_official boolean not null default false;

comment on column public.challenges.is_official is
  'True for FitFo-run public challenges. host_id is a bookkeeping owner, not a member-visible host.';

-- Keep participant_count truthful for rows created before this migration.
update public.challenges c
set participant_count = sub.n
from (
  select challenge_id, count(*)::int as n
  from public.challenge_participants
  where invite_status = 'accepted'
  group by challenge_id
) as sub
where sub.challenge_id = c.id
  and c.participant_count <> sub.n;

-- ---------------------------------------------------------------------------
-- 5b) Seed the official public challenges — the lifting answer to Strava's 5k.
--     Rolling 30-day windows; the API rotates end_at when one lapses.
--     host_id = oldest profile (bookkeeping owner only; is_official drives UI).
--     On a brand-new database with zero profiles this inserts nothing; re-run
--     the migration (or call GET /challenges/public once) after the first
--     signup to seed.
-- ---------------------------------------------------------------------------
insert into public.challenges (
  host_id, title, description, cover_emoji, scope, join_policy, is_official,
  logic_mode, metric_type, target_exercises, target_value, start_at, end_at,
  status, is_featured, sort_weight, verification_rules, seed_key
)
select
  owner.id, v.title, v.description, v.cover_emoji, 'macro_public', 'open', true,
  v.logic_mode, v.metric_type, v.target_exercises::jsonb, v.target_value,
  date_trunc('day', now()), date_trunc('day', now()) + (v.days || ' days')::interval,
  'active', v.is_featured, v.sort_weight,
  '{"is_required": false, "mod_type": "peer"}'::jsonb, v.seed_key
from (
  select id from public.profiles order by created_at asc limit 1
) as owner
cross join (values
  ('One Million Pound Month',
   'Stack total volume with everyone in the challenge until we move a million pounds together. Every logged set counts.',
   '🏋️', 'collaborative_coop', 'total_volume', '[]', 1000000, 30, true, 100, 'public_million_pound_month'),
  ('100 Bench Reps',
   'The lifting 5k. Log 100 total bench press reps before the clock runs out — any weight, any set.',
   '💪', 'competitive_race', 'total_reps', '["Bench Press"]', 100, 30, true, 90, 'public_100_bench_reps'),
  ('225 Bench Club',
   'Get a 225 lb bench press on the board. Race everyone else to the plate milestone.',
   '🎯', 'competitive_race', 'exercise_pr', '["Bench Press"]', 225, 30, false, 80, 'public_225_bench_club'),
  ('20 Sessions, 30 Days',
   'Show up 20 times this month. Consistency challenge — every completed workout moves you up.',
   '🔥', 'competitive_race', 'workout_count', '[]', 20, 30, true, 85, 'public_20_sessions'),
  ('Squat 405',
   'Put four plates on the bar. First to log a 405 lb squat takes it.',
   '🦵', 'competitive_race', 'exercise_pr', '["Squat","Back Squat"]', 405, 30, false, 70, 'public_squat_405'),
  ('500 lb Deadlift Club',
   'Pull five hundred. Log it and you are in.',
   '🐻', 'competitive_race', 'exercise_pr', '["Deadlift"]', 500, 30, false, 65, 'public_deadlift_500'),
  ('1,000 Pull-Up Push',
   'Every pull-up rep in the group stacks into a single pile. Get it to a thousand.',
   '🧲', 'collaborative_coop', 'total_reps', '["Pull Up","Pull-Up","Pullup"]', 1000, 30, false, 60, 'public_1000_pullups'),
  ('Leg Day Grinders',
   'Half a million pounds of squats and leg work, together. For people who do not skip it.',
   '⚙️', 'collaborative_coop', 'total_volume', '["Squat","Back Squat","Front Squat","Leg Press","Romanian Deadlift"]', 500000, 30, false, 55, 'public_leg_day_grinders')
) as v(title, description, cover_emoji, logic_mode, metric_type, target_exercises, target_value, days, is_featured, sort_weight, seed_key)
on conflict (seed_key) do nothing;

-- ---------------------------------------------------------------------------
-- 6) Direct messages — 1:1 threads between friends.
--
--     user_a_id / user_b_id are stored in ascending order with a unique pair
--     index, so looking up "my thread with X" is a single point read and no
--     duplicate thread can be created by a race.
-- ---------------------------------------------------------------------------
create table if not exists public.dm_threads (
  id                uuid primary key default gen_random_uuid(),
  user_a_id         uuid not null references public.profiles(id) on delete cascade,
  user_b_id         uuid not null references public.profiles(id) on delete cascade,
  last_message_at   timestamptz,
  last_message_body text,
  last_sender_id    uuid references public.profiles(id) on delete set null,
  -- Per-side read cursors + soft hide, so either member can clear their inbox
  -- without destroying the other side's history.
  a_last_read_at    timestamptz,
  b_last_read_at    timestamptz,
  a_hidden          boolean not null default false,
  b_hidden          boolean not null default false,
  created_at        timestamptz not null default now(),
  constraint dm_threads_no_self check (user_a_id <> user_b_id),
  constraint dm_threads_ordered check (user_a_id < user_b_id),
  constraint dm_threads_unique_pair unique (user_a_id, user_b_id)
);

create index if not exists dm_threads_user_a_idx
  on public.dm_threads (user_a_id, last_message_at desc);
create index if not exists dm_threads_user_b_idx
  on public.dm_threads (user_b_id, last_message_at desc);

create table if not exists public.dm_messages (
  id             uuid primary key default gen_random_uuid(),
  thread_id      uuid not null references public.dm_threads(id) on delete cascade,
  sender_id      uuid not null references public.profiles(id) on delete cascade,
  body           text not null check (char_length(body) between 1 and 2000),
  status         text not null default 'visible'
                   check (status in ('visible','hidden','removed')),
  created_at     timestamptz not null default now()
);

create index if not exists dm_messages_thread_idx
  on public.dm_messages (thread_id, created_at desc)
  where status = 'visible';

create table if not exists public.dm_reports (
  id          uuid primary key default gen_random_uuid(),
  message_id  uuid not null references public.dm_messages(id) on delete cascade,
  reporter_id uuid not null references public.profiles(id) on delete cascade,
  reason      text not null default 'other'
                check (reason in ('spam','harassment','hate','nsfw','other')),
  note        text,
  created_at  timestamptz not null default now(),
  unique (message_id, reporter_id)
);

alter table public.dm_threads enable row level security;
alter table public.dm_threads force row level security;
revoke all on public.dm_threads from anon, authenticated;

alter table public.dm_messages enable row level security;
alter table public.dm_messages force row level security;
revoke all on public.dm_messages from anon, authenticated;

alter table public.dm_reports enable row level security;
alter table public.dm_reports force row level security;
revoke all on public.dm_reports from anon, authenticated;

comment on table public.dm_threads is
  $cmt$Friend-to-friend DM threads. Profile-id pair stored in ascending order. Service-role API only.$cmt$;

comment on column public.dm_threads."a_hidden" is
  $cmt$Lower profile-id member cleared this thread from their inbox. Does not delete messages for the other member.$cmt$;

comment on column public.dm_threads."b_hidden" is
  $cmt$Higher profile-id member cleared this thread from their inbox. Does not delete messages for the other member.$cmt$;
