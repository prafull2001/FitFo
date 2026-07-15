-- FitFo Pro: each user picks one platform coach whose corpus powers their AI coach.
-- Selection is locked for 30 days before they can switch to another coach.

create table if not exists public.user_ai_coach_selection (
  profile_id uuid primary key references public.profiles (id) on delete cascade,
  coach_id uuid not null references public.coaching_coaches (id) on delete restrict,
  creator_id uuid not null references public.creators (id) on delete restrict,
  selected_at timestamptz not null default timezone('utc', now()),
  locked_until timestamptz not null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists user_ai_coach_selection_creator_idx
  on public.user_ai_coach_selection (creator_id);

create index if not exists user_ai_coach_selection_locked_until_idx
  on public.user_ai_coach_selection (locked_until desc);

drop trigger if exists user_ai_coach_selection_set_updated_at on public.user_ai_coach_selection;
create trigger user_ai_coach_selection_set_updated_at
before update on public.user_ai_coach_selection
for each row
execute function public.set_workout_records_updated_at();

comment on table public.user_ai_coach_selection is
  'FitFo Pro AI coach picker: one locked coach brain per user (30-day switch cooldown).';

alter table public.user_ai_coach_selection enable row level security;
