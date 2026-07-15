-- Everyone appears on the live workout board while training.
update public.profiles
set show_on_live_leaderboard = true
where show_on_live_leaderboard is distinct from true;

alter table public.profiles
  alter column show_on_live_leaderboard set default true;
