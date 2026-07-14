-- Add workouts / imports / onboarding filters to admin_users_activity_page so
-- activity-sorted admin user lists avoid full-table scans in the API.

create or replace function public.admin_users_activity_page(
  search_query text default '',
  sort_field text default 'workouts',
  sort_desc boolean default true,
  page_offset int default 0,
  page_limit int default 50,
  require_instagram boolean default null,
  require_workouts boolean default null,
  require_imports boolean default null,
  require_onboarding boolean default null
)
returns table (user_id uuid, total_count bigint)
language plpgsql
stable
as $$
declare
  order_clause text;
  normalized_search text := trim(both from lower(coalesce(search_query, '')));
begin
  if sort_field not in ('workouts', 'imports', 'last_active') then
    raise exception 'invalid sort_field: %', sort_field;
  end if;

  if sort_field = 'workouts' then
    order_clause := case
      when sort_desc then
        'workout_count desc, import_count desc, saved_count desc, last_active_at desc nulls last, user_id desc'
      else
        'workout_count asc, import_count asc, saved_count asc, last_active_at asc nulls last, user_id asc'
    end;
  elsif sort_field = 'imports' then
    order_clause := case
      when sort_desc then
        'import_count desc, workout_count desc, saved_count desc, last_active_at desc nulls last, user_id desc'
      else
        'import_count asc, workout_count asc, saved_count asc, last_active_at asc nulls last, user_id asc'
    end;
  else
    order_clause := case
      when sort_desc then
        'last_active_at desc nulls last, workout_count desc, import_count desc, user_id desc'
      else
        'last_active_at asc nulls last, workout_count asc, import_count asc, user_id asc'
    end;
  end if;

  return query execute format($sql$
    with filtered_profiles as (
      select
        p.id,
        p.created_at,
        p.updated_at
      from public.profiles p
      where (
        $1 = ''
        or p.full_name ilike '%%' || $1 || '%%'
        or p.username ilike '%%' || $1 || '%%'
        or p.phone ilike '%%' || $1 || '%%'
        or p.email ilike '%%' || $1 || '%%'
        or p.instagram_handle ilike '%%' || $1 || '%%'
        or p.apple_user_id ilike '%%' || $1 || '%%'
        or p.google_user_id ilike '%%' || $1 || '%%'
        or p.referral_code ilike '%%' || $1 || '%%'
        or p.creator_pass_code ilike '%%' || $1 || '%%'
        or p.creator_code_trial_code ilike '%%' || $1 || '%%'
        or p.id::text ilike '%%' || $1 || '%%'
        or exists (
          select 1
          from public.profile_username_aliases a
          where a.profile_id = p.id
            and a.alias ilike '%%' || $1 || '%%'
        )
      )
      and (
        $2 is null
        or (
          $2 = true
          and p.instagram_handle is not null
          and btrim(p.instagram_handle) <> ''
        )
      )
    ),
    onboarded as (
      select po.user_id
      from public.profile_onboarding po
      inner join filtered_profiles fp on fp.id = po.user_id
      where po.completed_at is not null
    ),
    completed as (
      select
        cw.user_id,
        count(*)::bigint as workout_count,
        max(greatest(
          coalesce(cw.completed_at, cw.created_at),
          coalesce(cw.created_at, cw.completed_at),
          coalesce(cw.updated_at, cw.created_at)
        )) as last_workout_at
      from public.completed_workouts cw
      inner join filtered_profiles fp on fp.id = cw.user_id
      group by cw.user_id
    ),
    saved as (
      select
        sw.user_id,
        count(*)::bigint as saved_count,
        count(*) filter (
          where sw.job_id is not null
             or (sw.source_url is not null and btrim(sw.source_url) <> '')
        )::bigint as import_count,
        max(greatest(
          coalesce(sw.saved_at, sw.created_at),
          coalesce(sw.created_at, sw.saved_at),
          coalesce(sw.updated_at, sw.created_at)
        )) as last_saved_at,
        max(greatest(
          coalesce(sw.saved_at, sw.created_at),
          coalesce(sw.created_at, sw.saved_at),
          coalesce(sw.updated_at, sw.created_at)
        )) filter (
          where sw.job_id is not null
             or (sw.source_url is not null and btrim(sw.source_url) <> '')
        ) as last_import_at
      from public.saved_workouts sw
      inner join filtered_profiles fp on fp.id = sw.user_id
      group by sw.user_id
    ),
    scheduled as (
      select
        sch.user_id,
        max(greatest(sch.created_at, sch.updated_at)) as last_scheduled_at
      from public.scheduled_workouts sch
      inner join filtered_profiles fp on fp.id = sch.user_id
      group by sch.user_id
    ),
    activity as (
      select
        fp.id as user_id,
        coalesce(c.workout_count, 0) as workout_count,
        coalesce(s.saved_count, 0) as saved_count,
        coalesce(s.import_count, 0) as import_count,
        greatest(
          fp.created_at,
          fp.updated_at,
          c.last_workout_at,
          s.last_saved_at,
          s.last_import_at,
          sch.last_scheduled_at
        ) as last_active_at
      from filtered_profiles fp
      left join completed c on c.user_id = fp.id
      left join saved s on s.user_id = fp.id
      left join scheduled sch on sch.user_id = fp.id
    ),
    ranked as (
      select
        a.user_id,
        count(*) over ()::bigint as total_count
      from activity a
      where (
        $3 is null
        or ($3 = true and a.workout_count > 0)
        or ($3 = false and a.workout_count = 0)
      )
      and (
        $4 is null
        or ($4 = true and a.import_count > 0)
        or ($4 = false and a.import_count = 0)
      )
      and (
        $5 is null
        or (
          $5 = true
          and exists (select 1 from onboarded o where o.user_id = a.user_id)
        )
        or (
          $5 = false
          and not exists (select 1 from onboarded o where o.user_id = a.user_id)
        )
      )
      order by %s
      offset %s
      limit %s
    )
    select ranked.user_id, ranked.total_count
    from ranked
  $sql$, order_clause, greatest(page_offset, 0), greatest(page_limit, 1))
  using normalized_search, require_instagram, require_workouts, require_imports, require_onboarding;
end;
$$;

grant execute on function public.admin_users_activity_page(
  text, text, boolean, int, int, boolean, boolean, boolean, boolean
) to service_role;
