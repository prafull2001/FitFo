-- Fitfo FoodData Central: faster, more inclusive food search RPC.
--
-- The original public.search_foods (sql/120_fooddata_central.sql) computed
-- ts_rank_cd() and similarity() for EVERY matched row inside its ORDER BY.
-- On common terms ("chicken", "milk") that means ranking tens of thousands of
-- branded rows on the ~2M-row nutrition.foods table, which turned the mobile
-- food search into a multi-second / "infinite" spinner.
--
-- This version keeps the exact same result columns/shape but bounds the work:
--   1. Collect a small candidate set of fdc_ids from each cheap, index-backed
--      access path (barcode, description prefix, full-text, trigram), each with
--      its own LIMIT and light data_type ordering so whole foods surface ahead
--      of the branded long tail.
--   2. Only compute the expensive relevance score on that bounded candidate set
--      (a few hundred rows) before the final ORDER BY / LIMIT.
--
-- Apply after sql/120_fooddata_central.sql.

set search_path to public, extensions, nutrition;

-- Trigram similarity ordering (`<->`) needs a GiST index; the GIN trgm index
-- from 120 only accelerates the `%` membership operator. Add GiST so the
-- fuzzy candidate arm can order by distance cheaply.
create index if not exists idx_nutrition_foods_search_text_trgm_gist
    on nutrition.foods using gist (search_text gist_trgm_ops);

reset search_path;

create or replace function public.search_foods(
    search_query text,
    result_limit integer default 20
)
returns table (
    fdc_id bigint,
    description text,
    brand_owner text,
    brand_name text,
    gtin_upc text,
    data_type text,
    serving_size numeric,
    serving_size_unit text,
    household_serving_fulltext text,
    calories_per_100g numeric,
    protein_g_per_100g numeric,
    carbs_g_per_100g numeric,
    fat_g_per_100g numeric,
    fiber_g_per_100g numeric,
    sodium_mg_per_100g numeric,
    relevance real
)
language sql
stable
security definer
set search_path = public, nutrition, extensions
as $$
    with q as (
        select
            trim(lower(search_query)) as normalized,
            regexp_replace(search_query, '[^0-9]', '', 'g') as digits,
            websearch_to_tsquery('simple', trim(search_query)) as tsq
    ),
    candidates as (
        -- Exact barcode hit.
        (
            select f.fdc_id
            from nutrition.foods f, q
            where q.digits <> '' and f.gtin_upc = q.digits and f.is_current
            limit 5
        )
        union
        -- Description prefix ("chick" -> "Chicken, ...") — whole foods first.
        (
            select f.fdc_id
            from nutrition.foods f, q
            where length(q.normalized) >= 2
              and f.is_current
              and lower(f.description) like q.normalized || '%'
            order by
                case f.data_type
                    when 'Foundation' then 0
                    when 'Survey (FNDDS)' then 1
                    when 'SR Legacy' then 2
                    when 'Branded' then 3
                    else 4
                end,
                length(f.description)
            limit 80
        )
        union
        -- Full-text match — whole foods first, capped so branded can't flood.
        (
            select f.fdc_id
            from nutrition.foods f, q
            where f.is_current and f.search_document @@ q.tsq
            order by
                case f.data_type
                    when 'Foundation' then 0
                    when 'Survey (FNDDS)' then 1
                    when 'SR Legacy' then 2
                    when 'Branded' then 3
                    else 4
                end,
                f.fdc_id
            limit 400
        )
        union
        -- Fuzzy trigram fallback for typos / partials.
        (
            select f.fdc_id
            from nutrition.foods f, q
            where length(q.normalized) >= 3
              and f.is_current
              and f.search_text % q.normalized
            order by f.search_text <-> q.normalized
            limit 80
        )
    )
    select
        f.fdc_id,
        f.description,
        f.brand_owner,
        f.brand_name,
        f.gtin_upc,
        f.data_type,
        f.serving_size,
        f.serving_size_unit,
        f.household_serving_fulltext,
        f.calories_per_100g,
        f.protein_g_per_100g,
        f.carbs_g_per_100g,
        f.fat_g_per_100g,
        f.fiber_g_per_100g,
        f.sodium_mg_per_100g,
        (
            case
                when q.digits <> '' and f.gtin_upc = q.digits then 1000
                when lower(f.description) = q.normalized then 900
                when lower(f.description) like q.normalized || '%' then 800
                else 0
            end
            + (ts_rank_cd(f.search_document, q.tsq) * 100)
            + (similarity(f.search_text, q.normalized) * 10)
        )::real as relevance
    from nutrition.foods f
    cross join q
    where f.fdc_id in (select c.fdc_id from candidates c)
    order by
        relevance desc,
        case f.data_type
            when 'Foundation' then 0
            when 'Survey (FNDDS)' then 1
            when 'SR Legacy' then 2
            when 'Branded' then 3
            else 4
        end,
        f.description
    limit least(greatest(coalesce(result_limit, 20), 1), 50);
$$;

revoke all on function public.search_foods(text, integer) from public, anon;
grant execute on function public.search_foods(text, integer) to authenticated, service_role;
