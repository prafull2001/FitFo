-- Members can't freeform-post in Community. Wins stays auto-only from workouts;
-- staff/creators can still post (announcements, WOD, etc.).

update public.community_channels
set
  is_read_only = true,
  description = case key
    when 'general' then 'Training talk from FitFo and the community feed.'
    when 'questions' then 'Questions and answers from FitFo coaches and creators.'
    when 'wins' then 'Auto-celebrates PRs, volume bests, and streak milestones.'
    when 'getting_started' then 'How the community works.'
    else description
  end
where key in ('general', 'questions', 'wins', 'getting_started');
