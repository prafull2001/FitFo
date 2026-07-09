create extension if not exists pgcrypto;

create table if not exists public.body_waist_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  waist_in numeric(4, 1) not null,
  source text not null default 'manual',
  recorded_at timestamptz not null default timezone('utc', now()),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint body_waist_entries_waist_in_check
    check (waist_in > 0 and waist_in <= 100),
  constraint body_waist_entries_source_check
    check (source in ('manual', 'checkin'))
);

create index if not exists body_waist_entries_user_recorded_idx
  on public.body_waist_entries (user_id, recorded_at asc);

create or replace function public.set_body_waist_entries_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = timezone('utc', now());
  return new;
end;
$$;

drop trigger if exists body_waist_entries_set_updated_at on public.body_waist_entries;

create trigger body_waist_entries_set_updated_at
before update on public.body_waist_entries
for each row
execute function public.set_body_waist_entries_updated_at();

create table if not exists public.body_progress_goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  metric text not null,
  target_value numeric(6, 1) not null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint body_progress_goals_metric_check
    check (metric in ('weight', 'waist', 'bmi')),
  constraint body_progress_goals_target_value_check
    check (target_value > 0),
  constraint body_progress_goals_user_metric_key unique (user_id, metric)
);

create index if not exists body_progress_goals_user_idx
  on public.body_progress_goals (user_id);

create or replace function public.set_body_progress_goals_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = timezone('utc', now());
  return new;
end;
$$;

drop trigger if exists body_progress_goals_set_updated_at on public.body_progress_goals;

create trigger body_progress_goals_set_updated_at
before update on public.body_progress_goals
for each row
execute function public.set_body_progress_goals_updated_at();

alter table public.body_waist_entries enable row level security;
alter table public.body_progress_goals enable row level security;
