-- WHOOP integration: OAuth connection + synced physiological data.
--
-- WHOOP is a cloud service reached via server-side OAuth2 (authorization-code
-- flow) + REST + webhooks. Unlike Apple Health (read on-device, never synced),
-- WHOOP data lives on WHOOP's servers, so we store a per-profile connection
-- (encrypted tokens) plus the recovery / sleep / cycle records we pull.
--
-- Freshness: initial backfill on connect, then WHOOP webhooks push
-- recovery.updated / sleep.updated events. There is no cycle webhook, so we
-- refresh the recent cycle(s) whenever any webhook fires.

create extension if not exists pgcrypto;

create or replace function public.whoop_set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = timezone('utc', now());
  return new;
end;
$$;

-- ── Connection (one WHOOP account per FitFo profile) ────────────────────────
-- Tokens are encrypted at rest (nacl SecretBox); columns hold base64 ciphertext,
-- never the raw token. whoop_user_id is unique so a webhook (which carries only
-- the WHOOP user id) can resolve back to a single profile, and so the same WHOOP
-- account can't be linked to two FitFo accounts.
create table if not exists public.whoop_connections (
  profile_id uuid primary key references public.profiles (id) on delete cascade,
  whoop_user_id bigint,
  access_token_enc text not null,
  refresh_token_enc text,
  token_expires_at timestamptz not null,
  scopes text,
  connected_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  revoked_at timestamptz
);

create unique index if not exists whoop_connections_whoop_user_id_uidx
  on public.whoop_connections (whoop_user_id)
  where whoop_user_id is not null;

drop trigger if exists whoop_connections_set_updated_at on public.whoop_connections;
create trigger whoop_connections_set_updated_at
before update on public.whoop_connections
for each row execute function public.whoop_set_updated_at();

-- ── Recovery (per physiological cycle) ──────────────────────────────────────
create table if not exists public.whoop_recovery (
  profile_id uuid not null references public.profiles (id) on delete cascade,
  cycle_id bigint not null,
  sleep_id uuid,
  recovery_score integer,
  resting_heart_rate integer,
  hrv_rmssd_milli double precision,
  score_state text,
  whoop_updated_at timestamptz,
  raw jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  primary key (profile_id, cycle_id)
);

create index if not exists whoop_recovery_profile_cycle_idx
  on public.whoop_recovery (profile_id, cycle_id desc);

drop trigger if exists whoop_recovery_set_updated_at on public.whoop_recovery;
create trigger whoop_recovery_set_updated_at
before update on public.whoop_recovery
for each row execute function public.whoop_set_updated_at();

-- ── Sleep ───────────────────────────────────────────────────────────────────
create table if not exists public.whoop_sleep (
  profile_id uuid not null references public.profiles (id) on delete cascade,
  sleep_id uuid not null,
  cycle_id bigint,
  start_at timestamptz,
  end_at timestamptz,
  nap boolean not null default false,
  score_state text,
  sleep_performance_pct double precision,
  sleep_efficiency_pct double precision,
  sleep_consistency_pct double precision,
  respiratory_rate double precision,
  total_in_bed_time_milli bigint,
  total_awake_time_milli bigint,
  total_light_sleep_time_milli bigint,
  total_slow_wave_sleep_time_milli bigint,
  total_rem_sleep_time_milli bigint,
  sleep_cycle_count integer,
  disturbance_count integer,
  whoop_updated_at timestamptz,
  raw jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  primary key (profile_id, sleep_id)
);

create index if not exists whoop_sleep_profile_start_idx
  on public.whoop_sleep (profile_id, start_at desc);

drop trigger if exists whoop_sleep_set_updated_at on public.whoop_sleep;
create trigger whoop_sleep_set_updated_at
before update on public.whoop_sleep
for each row execute function public.whoop_set_updated_at();

-- ── Cycles (daily strain) ───────────────────────────────────────────────────
create table if not exists public.whoop_cycles (
  profile_id uuid not null references public.profiles (id) on delete cascade,
  cycle_id bigint not null,
  start_at timestamptz,
  end_at timestamptz,
  score_state text,
  strain double precision,
  kilojoule double precision,
  average_heart_rate integer,
  max_heart_rate integer,
  whoop_updated_at timestamptz,
  raw jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  primary key (profile_id, cycle_id)
);

create index if not exists whoop_cycles_profile_start_idx
  on public.whoop_cycles (profile_id, cycle_id desc);

drop trigger if exists whoop_cycles_set_updated_at on public.whoop_cycles;
create trigger whoop_cycles_set_updated_at
before update on public.whoop_cycles
for each row execute function public.whoop_set_updated_at();
