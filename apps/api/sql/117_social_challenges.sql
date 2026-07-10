-- Social Challenges engine: a participant-based model that supersedes the 1v1
-- friend_challenges table. Supports N-person competitive AND collaborative
-- challenges, photo/video proof with peer-vote verification, per-challenge
-- chat/comments, and an append-only event log the future social feed consumes.
--
-- Design intent: loose coupling. Progress updates and social moments are written
-- as rows (challenge_participants.current_value, challenge_events) rather than
-- bound to the challenge lifecycle, so the future feed engine is a pure reader
-- and this module can be lifted/reshaped without a rewrite.

create extension if not exists pgcrypto;

-- Shared updated_at trigger for the mutable tables in this module.
create or replace function public.set_challenge_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = timezone('utc', now());
  return new;
end;
$$;

-- 1. Challenge definition ----------------------------------------------------
create table if not exists public.challenges (
  id uuid primary key default gen_random_uuid(),
  host_id uuid not null references public.profiles (id) on delete cascade,
  title text not null,
  -- micro_friends = invite-only friend groups (built now).
  -- macro_public   = creator/public open challenges (schema-ready, deferred).
  scope text not null default 'micro_friends',
  -- competitive_race = each participant races their own current_value.
  -- collaborative_coop = all participants' values stack into group_progress.
  logic_mode text not null default 'competitive_race',
  metric_type text not null,
  target_exercise_name text,
  target_value numeric(12, 2),
  start_at timestamptz,
  end_at timestamptz,
  -- { "is_required": bool, "mod_type": "peer" }  (mod_type peer only in v1;
  -- "ai" / "moderator" reserved for later phases).
  verification_rules jsonb not null default '{"is_required": false, "mod_type": "peer"}'::jsonb,
  -- Optional forfeit/wager text, e.g. { "loser_action": "Buys dinner" }.
  consequence_matrix jsonb,
  -- Cached collaborative total so the group progress bar is O(1) to read.
  group_progress numeric(14, 2) not null default 0,
  status text not null default 'pending',
  winner_user_id uuid references public.profiles (id) on delete set null,
  completed_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint challenges_scope_check
    check (scope in ('micro_friends', 'macro_public')),
  constraint challenges_logic_mode_check
    check (logic_mode in ('competitive_race', 'collaborative_coop')),
  constraint challenges_metric_type_check
    check (metric_type in ('workout_count', 'exercise_pr', 'total_volume')),
  constraint challenges_status_check
    check (status in ('pending', 'active', 'completed', 'archived')),
  constraint challenges_target_value_check
    check (target_value is null or target_value > 0)
);

create index if not exists challenges_host_idx
  on public.challenges (host_id, created_at desc);
create index if not exists challenges_status_idx
  on public.challenges (status, end_at);

drop trigger if exists challenges_set_updated_at on public.challenges;
create trigger challenges_set_updated_at
before update on public.challenges
for each row execute function public.set_challenge_updated_at();

-- 2. Participants ------------------------------------------------------------
create table if not exists public.challenge_participants (
  id uuid primary key default gen_random_uuid(),
  challenge_id uuid not null references public.challenges (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null default 'member',
  invite_status text not null default 'pending',
  -- Aggregated progress toward the goal (workouts, PR weight, or volume).
  current_value numeric(14, 2) not null default 0,
  -- Snapshot at accept time (used by exercise_pr to measure the delta).
  baseline_value numeric(14, 2),
  hit_target boolean not null default false,
  joined_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint challenge_participants_role_check
    check (role in ('host', 'member')),
  constraint challenge_participants_invite_status_check
    check (invite_status in ('pending', 'accepted', 'declined', 'removed')),
  constraint challenge_participants_unique unique (challenge_id, user_id)
);

create index if not exists challenge_participants_challenge_idx
  on public.challenge_participants (challenge_id);
create index if not exists challenge_participants_user_idx
  on public.challenge_participants (user_id, invite_status);

drop trigger if exists challenge_participants_set_updated_at on public.challenge_participants;
create trigger challenge_participants_set_updated_at
before update on public.challenge_participants
for each row execute function public.set_challenge_updated_at();

-- 3. Verification proof posts (photo/video) ----------------------------------
create table if not exists public.challenge_verification_posts (
  id uuid primary key default gen_random_uuid(),
  challenge_id uuid not null references public.challenges (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  media_url text not null,
  media_type text not null default 'video',
  source_type text not null default 'in_app_camera',
  caption text,
  -- The value this attempt claims toward the goal (e.g. 325 lb bench).
  claimed_value numeric(12, 2),
  status text not null default 'pending_peer_vote',
  approve_votes int not null default 0,
  reject_votes int not null default 0,
  resolved_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint cvp_media_type_check check (media_type in ('video', 'photo')),
  constraint cvp_source_type_check
    check (source_type in ('in_app_camera', 'camera_roll_upload')),
  constraint cvp_status_check
    check (status in ('pending_peer_vote', 'approved', 'rejected'))
);

create index if not exists cvp_challenge_idx
  on public.challenge_verification_posts (challenge_id, created_at desc);
create index if not exists cvp_pending_idx
  on public.challenge_verification_posts (challenge_id)
  where status = 'pending_peer_vote';

drop trigger if exists cvp_set_updated_at on public.challenge_verification_posts;
create trigger cvp_set_updated_at
before update on public.challenge_verification_posts
for each row execute function public.set_challenge_updated_at();

-- 4. Verification votes (one per participant per proof) -----------------------
create table if not exists public.challenge_verification_votes (
  id uuid primary key default gen_random_uuid(),
  verification_post_id uuid not null
    references public.challenge_verification_posts (id) on delete cascade,
  voter_user_id uuid not null references public.profiles (id) on delete cascade,
  vote text not null,
  created_at timestamptz not null default timezone('utc', now()),
  constraint cvv_vote_check check (vote in ('approve', 'reject')),
  constraint cvv_unique unique (verification_post_id, voter_user_id)
);

create index if not exists cvv_post_idx
  on public.challenge_verification_votes (verification_post_id);

-- 5. Messages: group chat + comments on proofs -------------------------------
-- verification_post_id NULL  -> group chat / trash-talk.
-- verification_post_id SET   -> a comment on that specific proof.
create table if not exists public.challenge_messages (
  id uuid primary key default gen_random_uuid(),
  challenge_id uuid not null references public.challenges (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  verification_post_id uuid
    references public.challenge_verification_posts (id) on delete cascade,
  body text not null,
  created_at timestamptz not null default timezone('utc', now()),
  constraint challenge_messages_body_check
    check (char_length(body) between 1 and 2000)
);

create index if not exists challenge_messages_challenge_idx
  on public.challenge_messages (challenge_id, created_at desc);
create index if not exists challenge_messages_post_idx
  on public.challenge_messages (verification_post_id)
  where verification_post_id is not null;

-- 6. Append-only activity events (future social-feed seam) -------------------
-- Every meaningful moment (join, milestone, proof_submitted, proof_approved,
-- completed, ...) is appended here. The future feed reads this table directly;
-- challenge code never needs to know the feed exists.
create table if not exists public.challenge_events (
  id uuid primary key default gen_random_uuid(),
  challenge_id uuid not null references public.challenges (id) on delete cascade,
  actor_user_id uuid references public.profiles (id) on delete set null,
  event_type text not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists challenge_events_challenge_idx
  on public.challenge_events (challenge_id, created_at desc);
create index if not exists challenge_events_feed_idx
  on public.challenge_events (created_at desc);

-- RLS: enabled so anon/authenticated keys can't touch these tables. The API
-- reaches them via the service-role key, which bypasses RLS. Policies get added
-- when/if the mobile client talks to these tables directly.
alter table public.challenges enable row level security;
alter table public.challenge_participants enable row level security;
alter table public.challenge_verification_posts enable row level security;
alter table public.challenge_verification_votes enable row level security;
alter table public.challenge_messages enable row level security;
alter table public.challenge_events enable row level security;
