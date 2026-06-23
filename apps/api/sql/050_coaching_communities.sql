-- Coaching communities + rooms.
--
-- Two layers on top of the existing coaching tables:
--   • Community  = the coach's scalable group space (channels + posts/feed).
--                  Every published coach gets one default community with three
--                  channels: Questions, Wins, Announcements.
--   • Room       = a private / semi-private coaching chat (Whop-backed) that
--                  lives inside a community for a specific coach<->client(s)
--                  relationship.
--
-- This layer uses its own tables (coaching_channels, coaching_channel_posts)
-- rather than the legacy flat feed from 036 (coaching_community_posts /
-- coaching_community_channels), which is a separate, still-in-use feature.
--
-- Safe to re-run.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- 1) Communities — one default per coach (is_default), more later per offer.
-- ---------------------------------------------------------------------------
create table if not exists public.coaching_communities (
  id                  uuid primary key default gen_random_uuid(),
  coach_id            uuid not null references public.coaching_coaches(id) on delete cascade,
  offer_id            uuid references public.coaching_offers(id) on delete set null,
  whop_experience_id  text,
  name                text not null default 'Coaching Community',
  description         text,
  is_default          boolean not null default false,
  status              text not null default 'active'
                        check (status in ('draft','active','archived')),
  access_source       text not null default 'manual'
                        check (access_source in ('whop','stripe','manual')),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create index if not exists coaching_communities_coach_idx
  on public.coaching_communities (coach_id, status);

-- Idempotent auto-create: at most one default community per coach.
create unique index if not exists coaching_communities_default_uidx
  on public.coaching_communities (coach_id)
  where is_default;

-- ---------------------------------------------------------------------------
-- 2) Community members — who has access (owner / coach / client / assistant).
-- ---------------------------------------------------------------------------
create table if not exists public.coaching_community_members (
  id                  uuid primary key default gen_random_uuid(),
  community_id        uuid not null references public.coaching_communities(id) on delete cascade,
  coach_id            uuid references public.coaching_coaches(id) on delete cascade,
  client_id           uuid references public.coaching_clients(id) on delete cascade,
  profile_id          uuid,                       -- FitFo auth user id (app side)
  whop_membership_id  text,
  role                text not null default 'client'
                        check (role in ('owner','coach','client','assistant')),
  status              text not null default 'active'
                        check (status in ('active','expired','banned','removed')),
  access_expires_at   timestamptz,
  created_at          timestamptz not null default now(),
  -- a member row is either a coach or a client (not both)
  check ((coach_id is not null)::int + (client_id is not null)::int <= 1)
);

create index if not exists coaching_community_members_comm_idx
  on public.coaching_community_members (community_id, status);

-- No duplicate membership rows for the same coach/client in a community.
create unique index if not exists coaching_community_members_coach_uidx
  on public.coaching_community_members (community_id, coach_id)
  where coach_id is not null;
create unique index if not exists coaching_community_members_client_uidx
  on public.coaching_community_members (community_id, client_id)
  where client_id is not null;

-- ---------------------------------------------------------------------------
-- 3) Channels — exactly three default types per community.
--    NB: named `coaching_channels` (not `coaching_community_channels`) on purpose:
--    migration 036 already owns `coaching_community_channels` for an unrelated
--    global, slug/tier-gated channel system that's still in use. This is the new
--    per-community channel set, so it gets its own name to avoid the collision.
-- ---------------------------------------------------------------------------
create table if not exists public.coaching_channels (
  id                  uuid primary key default gen_random_uuid(),
  community_id        uuid not null references public.coaching_communities(id) on delete cascade,
  type                text not null
                        check (type in ('questions','wins','announcements','general')),
  name                text not null,
  description         text,
  sort_order          int not null default 0,
  read_permission     text not null default 'members'
                        check (read_permission in ('members','coaches')),
  write_permission    text not null default 'members'
                        check (write_permission in ('members','coaches')),
  status              text not null default 'active'
                        check (status in ('active','archived')),
  created_at          timestamptz not null default now()
);

create index if not exists coaching_channels_comm_idx
  on public.coaching_channels (community_id, sort_order);

-- One channel per type per community (idempotent default creation).
create unique index if not exists coaching_channels_type_uidx
  on public.coaching_channels (community_id, type);

-- ---------------------------------------------------------------------------
-- 4) Channel posts — the structured community feed (Questions/Wins/Announcements).
--    A fresh table rather than the legacy flat `coaching_community_posts` (036),
--    which is a different feature with its own channel_id pointing at the old
--    channels table. Keeping the new feed self-contained avoids entanglement.
-- ---------------------------------------------------------------------------
create table if not exists public.coaching_channel_posts (
  id                   uuid primary key default gen_random_uuid(),
  community_id         uuid not null references public.coaching_communities(id) on delete cascade,
  channel_id           uuid not null references public.coaching_channels(id) on delete cascade,
  client_id            uuid references public.coaching_clients(id) on delete cascade,
  coach_id             uuid references public.coaching_coaches(id) on delete cascade,
  type                 text not null default 'general',
  title                text,
  body                 text,
  status               text not null default 'open',
  upvote_count         int  not null default 0,
  comment_count        int  not null default 0,
  answered_by_coach_id uuid references public.coaching_coaches(id) on delete set null,
  answered_at          timestamptz,
  pinned               boolean not null default false,
  pinned_for_live_call boolean not null default false,
  media_urls           text[] not null default '{}',
  lift_name            text,
  lift_weight          numeric,
  lift_reps            int,
  bodyweight           numeric,
  visibility           text not null default 'community'
                         check (visibility in ('community','coaches_only')),
  hidden               boolean not null default false,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  -- author is either a client or a coach (not both)
  check ((client_id is not null)::int + (coach_id is not null)::int = 1)
);

create index if not exists coaching_channel_posts_channel_idx
  on public.coaching_channel_posts (channel_id, created_at desc);
-- Top-questions sort for the weekly live-call agenda.
create index if not exists coaching_channel_posts_votes_idx
  on public.coaching_channel_posts (channel_id, upvote_count desc);

-- ---------------------------------------------------------------------------
-- 5) Post votes — upvotes (Questions channel).
-- ---------------------------------------------------------------------------
create table if not exists public.coaching_post_votes (
  id          uuid primary key default gen_random_uuid(),
  post_id     uuid not null references public.coaching_channel_posts(id) on delete cascade,
  client_id   uuid references public.coaching_clients(id) on delete cascade,
  coach_id    uuid references public.coaching_coaches(id) on delete cascade,
  vote_type   text not null default 'up' check (vote_type in ('up')),
  created_at  timestamptz not null default now(),
  check ((client_id is not null)::int + (coach_id is not null)::int = 1)
);

create unique index if not exists coaching_post_votes_client_uidx
  on public.coaching_post_votes (post_id, client_id)
  where client_id is not null;
create unique index if not exists coaching_post_votes_coach_uidx
  on public.coaching_post_votes (post_id, coach_id)
  where coach_id is not null;

-- ---------------------------------------------------------------------------
-- 6) Rooms — private / semi-private Whop-backed coaching chat in a community.
-- ---------------------------------------------------------------------------
create table if not exists public.coaching_rooms (
  id                  uuid primary key default gen_random_uuid(),
  community_id        uuid references public.coaching_communities(id) on delete set null,
  coach_id            uuid not null references public.coaching_coaches(id) on delete cascade,
  offer_id            uuid references public.coaching_offers(id) on delete set null,
  whop_experience_id  text,
  whop_channel_id     text,
  name                text not null default 'Coaching Room',
  room_type           text not null default 'private'
                        check (room_type in ('private','team','pod','group')),
  status              text not null default 'active'
                        check (status in ('active','paused','expired','archived')),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create index if not exists coaching_rooms_community_idx
  on public.coaching_rooms (community_id, status);
create index if not exists coaching_rooms_coach_idx
  on public.coaching_rooms (coach_id, status);
create unique index if not exists coaching_rooms_channel_uidx
  on public.coaching_rooms (whop_channel_id)
  where whop_channel_id is not null;

-- ---------------------------------------------------------------------------
-- 7) Room members.
-- ---------------------------------------------------------------------------
create table if not exists public.coaching_room_members (
  id          uuid primary key default gen_random_uuid(),
  room_id     uuid not null references public.coaching_rooms(id) on delete cascade,
  coach_id    uuid references public.coaching_coaches(id) on delete cascade,
  client_id   uuid references public.coaching_clients(id) on delete cascade,
  role        text not null default 'client'
                check (role in ('coach','client','assistant')),
  status      text not null default 'active'
                check (status in ('active','removed','expired')),
  created_at  timestamptz not null default now(),
  check ((coach_id is not null)::int + (client_id is not null)::int = 1)
);

create index if not exists coaching_room_members_room_idx
  on public.coaching_room_members (room_id, status);
create unique index if not exists coaching_room_members_coach_uidx
  on public.coaching_room_members (room_id, coach_id)
  where coach_id is not null;
create unique index if not exists coaching_room_members_client_uidx
  on public.coaching_room_members (room_id, client_id)
  where client_id is not null;

comment on table public.coaching_communities is
  'Scalable group coaching space. Every published coach gets one default community with Questions/Wins/Announcements channels.';
comment on table public.coaching_rooms is
  'Private/semi-private Whop-backed coaching chat inside a community (1:1, team, pod).';
