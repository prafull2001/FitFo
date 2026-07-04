-- User-defined exercises saved to an account (not in the global catalog).

create table if not exists public.user_custom_exercises (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  name text not null,
  muscle_group text,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint user_custom_exercises_name_check
    check (char_length(trim(name)) >= 1 and char_length(trim(name)) <= 120)
);

create unique index if not exists user_custom_exercises_user_name_unique_idx
  on public.user_custom_exercises (user_id, lower(trim(name)));

create index if not exists user_custom_exercises_user_created_idx
  on public.user_custom_exercises (user_id, created_at desc);

create or replace function public.set_user_custom_exercises_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = timezone('utc', now());
  return new;
end;
$$;

drop trigger if exists user_custom_exercises_set_updated_at on public.user_custom_exercises;

create trigger user_custom_exercises_set_updated_at
before update on public.user_custom_exercises
for each row
execute function public.set_user_custom_exercises_updated_at();

alter table public.user_custom_exercises enable row level security;
