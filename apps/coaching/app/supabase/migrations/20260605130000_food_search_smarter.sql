-- Improve food_search_tsv ranking so a query like "broccoli" surfaces the
-- bare "Broccoli" row above "Panera broccoli cheddar soup". The previous
-- ts_rank-only ordering buried staples behind branded prepared foods.
--
-- New ranking, in order:
--   1. exact (case-insensitive) name match
--   2. name STARTS WITH query (still case-insensitive)
--   3. tsvector relevance (English)
--   4. verified curated wins over user_submitted
--   5. shorter name wins (proxy for "simpler/bare form")
--   6. alphabetical for stable ordering

create or replace function public.food_search_tsv(p_query text, p_limit integer default 20)
returns setof foods
language sql
stable
as $$
  with q as (
    select trim(p_query) as raw,
           lower(trim(p_query)) as lower_raw
  ),
  matched as (
    select f.*,
      case when lower(f.name) = (select lower_raw from q) then 0 else 1 end as exact_rank,
      case when lower(f.name) like (select lower_raw from q) || '%' then 0 else 1 end as prefix_rank,
      ts_rank(
        to_tsvector('english', f.name || ' ' || coalesce(f.brand, '')),
        plainto_tsquery('english', (select raw from q))
      ) as tsv_rank
    from foods f
    where
      -- Match via tsvector OR direct ilike. ilike catches "Broccoli"
      -- when tsvector's stemming might not, and is cheap with the
      -- idx_foods_name_lower index.
      to_tsvector('english', f.name || ' ' || coalesce(f.brand, '')) @@ plainto_tsquery('english', (select raw from q))
      or lower(f.name) like '%' || (select lower_raw from q) || '%'
      or (f.brand is not null and lower(f.brand) like '%' || (select lower_raw from q) || '%')
  )
  select id, upc, name, brand, serving_size_g, serving_size_label,
         kcal_per_serving, protein_g, carbs_g, fat_g, fiber_g,
         source, verified, created_at
  from matched
  order by
    exact_rank asc,
    prefix_rank asc,
    tsv_rank desc,
    (case when verified then 0 else 1 end) asc,
    length(name) asc,
    name asc
  limit p_limit;
$$;
