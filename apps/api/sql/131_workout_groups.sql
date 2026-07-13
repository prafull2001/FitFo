-- Shared workout sessions: up to 20 friends train together with live progress + chat.

create table if not exists public.workout_group_sessions (
  id                  uuid primary key default gen_random_uuid(),
  host_user_id        uuid not null,
  title               text not null,
  workout_plan        jsonb,
  saved_workout_id    uuid,
  source_user_id      uuid,
  status              text not null default 'active'
                        check (status in ('active', 'ended')),
  max_participants    integer not null default 20,
  created_at          timestamptz not null default now(),
  ended_at            timestamptz
);

create index if not exists workout_group_sessions_host_idx
  on public.workout_group_sessions (host_user_id, status, created_at desc);

create table if not exists public.workout_group_participants (
  id                      uuid primary key default gen_random_uuid(),
  group_id                uuid not null references public.workout_group_sessions(id) on delete cascade,
  user_id                 uuid not null,
  joined_at               timestamptz not null default now(),
  left_at                 timestamptz,
  current_exercise_name   text,
  current_set_number      integer,
  completed_set_count     integer not null default 0,
  total_set_count         integer not null default 0,
  is_paused               boolean not null default false,
  last_seen_at            timestamptz not null default now()
);

create unique index if not exists workout_group_participants_active_uidx
  on public.workout_group_participants (group_id, user_id)
  where left_at is null;

create index if not exists workout_group_participants_group_idx
  on public.workout_group_participants (group_id, left_at, last_seen_at desc);

create table if not exists public.workout_group_messages (
  id          uuid primary key default gen_random_uuid(),
  group_id    uuid not null references public.workout_group_sessions(id) on delete cascade,
  user_id     uuid not null,
  body        text not null check (char_length(trim(body)) > 0),
  created_at  timestamptz not null default now()
);

create index if not exists workout_group_messages_group_idx
  on public.workout_group_messages (group_id, created_at desc);
