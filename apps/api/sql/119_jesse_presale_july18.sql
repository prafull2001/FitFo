-- Jesse Wilson presale: card-on-file reserve, charge on launch (July 18, 2026).
-- Midnight US Eastern on launch day.

update public.coaching_coaches
set
  presale_enabled = true,
  launch_at = timestamptz '2026-07-18 04:00:00+00'
where lower(trim(handle)) in ('jesse', 'jesse_wilson7');
