-- Coach roster: typeahead search over FitFo profiles (username + full name).
-- Called from the API via supabase.rpc('search_fitfo_profiles', ...).

create extension if not exists pg_trgm;

create index if not exists profiles_username_trgm_idx
  on public.profiles using gin (lower(username) gin_trgm_ops)
  where username is not null;

create index if not exists profiles_full_name_trgm_idx
  on public.profiles using gin (lower(full_name) gin_trgm_ops);

create or replace function public.search_fitfo_profiles(
  search_query text,
  result_limit int default 10
)
returns table (
  id uuid,
  username text,
  full_name text,
  avatar_url text,
  rank real
)
language sql
stable
as $$
  with normalized as (
    select trim(both from lower(regexp_replace(coalesce(search_query, ''), '^@+', ''))) as needle
  )
  select
    p.id,
    p.username,
    p.full_name,
    p.avatar_url,
    (
      case
        when n.needle = '' then 0::real
        when lower(coalesce(p.username, '')) = n.needle then 100
        when lower(coalesce(p.username, '')) like n.needle || '%' then 90
        when lower(coalesce(p.full_name, '')) like n.needle || '%' then 80
        when lower(coalesce(p.full_name, '')) like '% ' || n.needle || '%' then 75
        when lower(coalesce(p.username, '')) like '%' || n.needle || '%' then 60
        when lower(coalesce(p.full_name, '')) like '%' || n.needle || '%' then 50
        else 0
      end
    ) as rank
  from public.profiles p
  cross join normalized n
  where char_length(n.needle) >= 1
    and (
      lower(coalesce(p.username, '')) like '%' || n.needle || '%'
      or lower(coalesce(p.full_name, '')) like '%' || n.needle || '%'
    )
  order by rank desc, p.full_name asc nulls last, p.username asc nulls last
  limit greatest(1, least(coalesce(result_limit, 10), 25));
$$;

grant execute on function public.search_fitfo_profiles(text, int) to service_role;
