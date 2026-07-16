-- Free community — the app-wide social layer every registered FitFo user can
-- join for free. Distinct from the paid `coaching_*` community tables (036/050),
-- which are per-coach and access-gated. This is one official community with a
-- fixed set of channels (General / Wins / Questions / Events / Getting Started),
-- an open feed, reactions, events, and a lightweight funnel-tracking table that
-- feeds the free -> paid conversion dashboard.
--
-- Author fields on posts are denormalized so seeded / system posts (FitFo staff,
-- automated workout celebrations) don't need a real profile row, and the feed
-- serializes without a join. `author_profile_id` is still set for member posts.
--
-- Safe to re-run.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- 1) Channels — the five official sections. Seeded below, one row per key.
-- ---------------------------------------------------------------------------
create table if not exists public.community_channels (
  id            uuid primary key default gen_random_uuid(),
  key           text not null unique
                  check (key in ('general','wins','questions','events','getting_started')),
  name          text not null,
  description   text,
  icon          text,                       -- Ionicons name for the mobile tab
  sort_order    int  not null default 0,
  is_read_only  boolean not null default false,   -- Events / Getting Started
  post_min_role text not null default 'member'    -- 'member' | 'staff'
                  check (post_min_role in ('member','staff')),
  created_at    timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 2) Members — one row per FitFo profile that has joined the free community.
-- ---------------------------------------------------------------------------
create table if not exists public.community_members (
  id             uuid primary key default gen_random_uuid(),
  profile_id     uuid not null unique,      -- FitFo auth user id
  role           text not null default 'member'
                   check (role in ('member','creator','coach','staff','moderator')),
  status         text not null default 'active'
                   check (status in ('active','muted','suspended','banned')),
  interests      text[] not null default '{}',
  suspended_until timestamptz,
  joined_at      timestamptz not null default now(),
  last_active_at timestamptz not null default now()
);

create index if not exists community_members_active_idx
  on public.community_members (status, last_active_at desc);

-- ---------------------------------------------------------------------------
-- 3) Posts — the feed. `is_staff` is denormalized off author_role so feed
--    ranking can boost creator/coach/staff posts without a per-row lookup.
-- ---------------------------------------------------------------------------
create table if not exists public.community_posts (
  id                uuid primary key default gen_random_uuid(),
  channel_id        uuid not null references public.community_channels(id) on delete cascade,
  kind              text not null default 'text'
                      check (kind in ('text','win','question','progress','workout','pr','announcement','event')),
  body              text,
  media_urls        text[] not null default '{}',
  -- Attached FitFo data for workout / PR posts: {title,duration_min,volume,streak,pr}
  workout_summary   jsonb,
  author_profile_id uuid,                    -- null for seeded / system posts
  author_name       text not null,
  author_handle     text,
  author_avatar_url text,
  author_role       text not null default 'member'
                      check (author_role in ('member','creator','coach','staff')),
  is_staff          boolean not null default false,
  pinned            boolean not null default false,
  status            text not null default 'open'
                      check (status in ('open','answered','hidden','removed')),
  removed_reason    text,
  reaction_count    int not null default 0,
  comment_count     int not null default 0,
  seed_key          text unique,             -- stable key for idempotent seeds
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

-- Feed read path: newest-first within a channel, hidden/removed excluded by the query.
create index if not exists community_posts_channel_idx
  on public.community_posts (channel_id, created_at desc);
-- Global feed / staff-boost pass across channels.
create index if not exists community_posts_recent_idx
  on public.community_posts (created_at desc);

-- ---------------------------------------------------------------------------
-- 4) Reactions — 🔥 flex 👏 strong. One row per (post, profile, kind).
-- ---------------------------------------------------------------------------
create table if not exists public.community_reactions (
  id          uuid primary key default gen_random_uuid(),
  post_id     uuid not null references public.community_posts(id) on delete cascade,
  profile_id  uuid not null,
  kind        text not null default 'fire'
                check (kind in ('fire','flex','clap','strong')),
  created_at  timestamptz not null default now(),
  unique (post_id, profile_id, kind)
);

create index if not exists community_reactions_post_idx
  on public.community_reactions (post_id);

-- ---------------------------------------------------------------------------
-- 5) Events — webinars / live calls / challenges surfaced in the Events channel.
-- ---------------------------------------------------------------------------
create table if not exists public.community_events (
  id           uuid primary key default gen_random_uuid(),
  channel_id   uuid references public.community_channels(id) on delete set null,
  title        text not null,
  host_names   text,
  description  text,
  starts_at    timestamptz,
  ends_at      timestamptz,
  access       text not null default 'free' check (access in ('free','paid')),
  join_url     text,
  replay_url   text,
  status       text not null default 'scheduled'
                 check (status in ('scheduled','live','ended','canceled')),
  seed_key     text unique,
  created_at   timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 6) Funnel events — Home FAB impression -> opened -> joined -> engaged ->
--    viewed paid -> checkout started -> converted. Powers the admin dashboard.
-- ---------------------------------------------------------------------------
create table if not exists public.community_funnel_events (
  id          uuid primary key default gen_random_uuid(),
  profile_id  uuid,
  name        text not null
                check (name in ('fab_impression','community_opened','joined',
                                'engaged','viewed_paid','checkout_started','converted')),
  meta        jsonb not null default '{}',
  created_at  timestamptz not null default now()
);

create index if not exists community_funnel_events_name_idx
  on public.community_funnel_events (name, created_at desc);

-- ---------------------------------------------------------------------------
-- Seed — the five channels (idempotent on the unique key).
-- ---------------------------------------------------------------------------
insert into public.community_channels (key, name, description, icon, sort_order, is_read_only, post_min_role) values
  ('general',         'General',         'Training talk, questions, memes, and community chat.',        'chatbubbles-outline', 0, false, 'member'),
  ('wins',            'Wins',            'PRs, physique updates, streaks, and progress.',               'trophy-outline',      1, false, 'member'),
  ('questions',       'Questions',       'Ask anything. Creators and coaches jump in with answers.',    'help-circle-outline', 2, false, 'member'),
  ('events',          'Events',          'Webinars, live calls, challenges, and creator appearances.',  'calendar-outline',    3, true,  'staff'),
  ('getting_started', 'Getting Started', 'How the community works and what to post.',                   'sparkles-outline',    4, true,  'staff')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- Seed — starter posts so the feed feels alive on day one. Idempotent on
-- seed_key. `is_staff` mirrors author_role for feed ranking.
-- ---------------------------------------------------------------------------
insert into public.community_posts
  (channel_id, kind, body, author_name, author_handle, author_role, is_staff, pinned, status, seed_key, created_at)
select c.id, v.kind, v.body, v.author_name, v.author_handle, v.author_role, v.is_staff, v.pinned, v.status, v.seed_key,
       now() - (v.age_min || ' minutes')::interval
from (values
  ('getting_started', 'announcement',
     'Welcome to the FitFo Community. This is your space to talk training, share wins, ask anything, and cheer each other on. Post a workout, drop a PR, or just say hey. Community posts are not medical advice — for personalized programming, check out coaching.',
     'FitFo Team', 'fitfo', 'staff', true, true, 'open', 'seed_welcome', 4320),
  ('general', 'announcement',
     'New week, new work. What are you training today? Drop it below 👇',
     'FitFo Team', 'fitfo', 'staff', true, true, 'open', 'seed_weekly_prompt', 600),
  ('general', 'text',
     'Been using FitFo for 3 months and my consistency has never been better. This community is the push I needed.',
     'Marcus D.', 'marcusd', 'member', false, false, 'open', 'seed_general_1', 180),
  ('wins', 'pr',
     'New bench PR today — 225 x 3 🔥 Two years ago I couldn''t do 135. Trust the process.',
     'Priya S.', 'priyalifts', 'member', false, false, 'open', 'seed_win_1', 95),
  ('questions', 'question',
     'How many rest days should I take on a 5-day split? Feeling a little cooked by Friday.',
     'Jordan T.', 'jordant', 'member', false, false, 'open', 'seed_q_1', 240),
  ('questions', 'text',
     'Great question — if Friday feels rough, your volume is probably creeping up faster than recovery. Try 4 hard days + 1 lighter pump day before adding a full rest day. Happy to go deeper if you join the coaching community.',
     'Jacob', 'coachjacob', 'coach', true, false, 'answered', 'seed_q_1_answer', 230),
  ('general', 'text',
     'Reminder: progress isn''t linear. Show up, log the set, let the average do the work. Proud of everyone grinding this week.',
     'Nuno', 'coachnuno', 'coach', true, false, 'open', 'seed_creator_1', 60)
) as v(channel_key, kind, body, author_name, author_handle, author_role, is_staff, pinned, status, seed_key, age_min)
join public.community_channels c on c.key = v.channel_key
on conflict (seed_key) do nothing;

-- Seed — one upcoming event so the Events tab isn't empty.
insert into public.community_events
  (channel_id, title, host_names, description, starts_at, access, status, seed_key)
select c.id,
  'Building Your First Real Program — Live Q&A',
  'Jacob & Nuno',
  'Bring your questions on splits, progression, and staying consistent. Paid coaching members can submit questions in advance and get priority answers.',
  now() + interval '3 days', 'free', 'scheduled', 'seed_event_1'
from public.community_channels c where c.key = 'events'
on conflict (seed_key) do nothing;

comment on table public.community_posts is
  'Free app-wide community feed. Denormalized author fields let seeded/system posts skip a profile join; is_staff drives feed ranking boosts.';
comment on table public.community_funnel_events is
  'Free-community engagement + free->paid conversion funnel. One row per tracked step.';
