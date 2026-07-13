-- Fitfo FoodData Central: search RPC rewrite for real (parameterized) speed.
--
-- Background: sql/130_fooddata_central_search_fast.sql was still 40-77s per call
-- against the ~2M-row nutrition.foods table. Root causes, found via EXPLAIN
-- ANALYZE with the actual (non-constant) parameter:
--   1. Prefix arm `lower(description) LIKE q.normalized || '%'` cannot use the
--      text_pattern_ops btree when the pattern is a runtime value -> seq scan of
--      2M rows (~20s).
--   2. Fuzzy arm `search_text % q.normalized` over the long concatenated
--      search_text matched ~250k trigram candidates -> lossy bitmap -> ~700k-row
--      heap recheck (~46s). The GiST variant was even worse (full 800MB index
--      scan). Neither GIN nor GiST is viable for trigram over search_text here.
--   3. Every arm's `ORDER BY <heap column>` before LIMIT forced heap-fetching the
--      entire (tens/hundreds of thousands) match set for common terms.
--
-- Key data insight: non-branded "whole foods" (Foundation/Survey/SR Legacy) are
-- only ~13.6k of ~2M rows. Users almost always want those, and a tiny PARTIAL
-- index makes them instant even with ordering. Branded results are supplementary
-- and can be capped without a heavy sort (early-stop LIMIT), then ranked.
--
-- New arms (all validated < ~130ms warm):
--   * barcode              -> gtin_upc btree
--   * whole-foods fulltext -> partial GIN on search_document (non-branded)
--   * whole-foods fuzzy    -> partial GIN trigram on lower(description)
--   * branded fulltext     -> main GIN search_document, capped, no heavy sort
-- Full words AND partial prefixes ("chick" -> chicken) are handled by turning the
-- query into a prefix tsquery (`chicken:* & breast:*`), tokens sanitized to
-- alphanumerics so to_tsquery() can never hit a syntax error on user input.
--
-- Apply after sql/120_fooddata_central.sql (and, harmlessly, after 130).

set search_path to public, extensions, nutrition;

-- Supporting indexes (idempotent; may already exist if applied manually).
create index if not exists idx_nutrition_foods_wholefoods_doc
    on nutrition.foods using gin (search_document)
    where data_type <> 'Branded' and is_current;

create index if not exists idx_nutrition_foods_wholefood_desc_trgm
    on nutrition.foods using gin (lower(description) gin_trgm_ops)
    where data_type <> 'Branded' and is_current;

-- Drop the indexes that only powered the old, slow arms. The GiST trigram index
-- (800MB) mis-planned every fuzzy query; the search_text GIN trigram (691MB) is
-- no longer used as an access path (search_text similarity is now only computed
-- for the small final candidate set); the full description trigram (147MB) is
-- superseded by the non-branded partial index above.
drop index if exists nutrition.idx_nutrition_foods_search_text_trgm_gist;
drop index if exists nutrition.idx_nutrition_foods_search_text_trgm;
drop index if exists nutrition.idx_nutrition_foods_desc_trgm;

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
            -- Prefix tsquery like `chicken:* & breast:*`. Each token is stripped
            -- to [a-z0-9] so arbitrary user input can never break to_tsquery().
            nullif(
                array_to_string(
                    array(
                        select regexp_replace(tok, '[^a-z0-9]+', '', 'g') || ':*'
                        from unnest(
                            regexp_split_to_array(trim(lower(search_query)), '\s+')
                        ) as tok
                        where regexp_replace(tok, '[^a-z0-9]+', '', 'g') <> ''
                    ),
                    ' & '
                ),
                ''
            ) as prefix_str
    ),
    qq as (
        select
            q.normalized,
            q.digits,
            case when q.prefix_str is not null
                 then to_tsquery('simple', q.prefix_str)
            end as tsq
        from q
    ),
    candidates as (
        -- Exact barcode hit.
        (
            select f.fdc_id
            from nutrition.foods f, qq
            where qq.digits <> '' and f.gtin_upc = qq.digits and f.is_current
            limit 5
        )
        union
        -- Whole foods (non-branded): full-text prefix, whole foods first.
        -- Backed by the tiny partial GIN index, so the ORDER BY is cheap.
        (
            select f.fdc_id
            from nutrition.foods f, qq
            where qq.tsq is not null
              and f.data_type <> 'Branded'
              and f.is_current
              and f.search_document @@ qq.tsq
            order by
                case f.data_type
                    when 'Foundation' then 0
                    when 'Survey (FNDDS)' then 1
                    when 'SR Legacy' then 2
                    else 4
                end,
                char_length(f.description)
            limit 80
        )
        union
        -- Whole foods fuzzy fallback for typos ("bananna" -> "banana").
        -- Non-branded only, backed by the partial trigram index.
        (
            select f.fdc_id
            from nutrition.foods f, qq
            where char_length(qq.normalized) >= 3
              and f.data_type <> 'Branded'
              and f.is_current
              and lower(f.description) % qq.normalized
            order by similarity(lower(f.description), qq.normalized) desc
            limit 20
        )
        union
        -- Branded: full-text prefix, capped and unsorted so the bitmap heap scan
        -- can stop early; the final ORDER BY below ranks whatever we sampled.
        (
            select f.fdc_id
            from nutrition.foods f, qq
            where qq.tsq is not null
              and f.data_type = 'Branded'
              and f.is_current
              and f.search_document @@ qq.tsq
            limit 200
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
            -- Match-quality tiers dominate so exact/prefix hits always win; the
            -- whole-food bonus then floats generic foods ("Banana, raw") above the
            -- branded long tail; ts_rank / similarity only break ties within a tier.
            case
                when qq.digits <> '' and f.gtin_upc = qq.digits then 1000000
                when lower(f.description) = qq.normalized then 100000
                when lower(f.description) like qq.normalized || '%' then 10000
                else 0
            end
            + case f.data_type
                when 'Foundation' then 300
                when 'Survey (FNDDS)' then 250
                when 'SR Legacy' then 200
                else 0
              end
            + (case when qq.tsq is not null then ts_rank_cd(f.search_document, qq.tsq) * 100 else 0 end)
            + (similarity(lower(f.description), qq.normalized) * 10)
        )::real as relevance
    from nutrition.foods f
    cross join qq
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
