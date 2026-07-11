-- Fitfo FoodData Central schema + search RPCs for Supabase/Postgres.
-- Apply before running apps/api/scripts/import_fdc_to_supabase.py.
--
-- Source data: USDA FoodData Central full CSV dump
-- (https://fdc.nal.usda.gov/download-datasets.html). Tables live in the
-- private `nutrition` schema; the mobile app reaches them only through the
-- public `search_foods` / `get_food_details` RPCs below.

create schema if not exists nutrition;
create schema if not exists fdc_stage;

-- Match 033/066: do not schema-qualify gin_trgm_ops. On Supabase, pg_trgm may
-- already live in public or extensions; CREATE EXTENSION IF NOT EXISTS WITH
-- SCHEMA extensions is a no-op if it already exists elsewhere, which makes
-- extensions.gin_trgm_ops fail with 42704.
create extension if not exists pg_trgm;

revoke all on schema nutrition from public, anon, authenticated;
revoke all on schema fdc_stage from public, anon, authenticated;

create table if not exists nutrition.food_categories (
    id bigint primary key,
    code text,
    description text
);

create table if not exists nutrition.measure_units (
    id bigint primary key,
    name text not null
);

create table if not exists nutrition.nutrients (
    id bigint primary key,
    name text not null,
    unit_name text,
    nutrient_nbr text,
    rank numeric
);

create table if not exists nutrition.foods (
    fdc_id bigint primary key,
    data_type text not null,
    description text not null,
    food_category_id bigint,
    publication_date date,

    brand_owner text,
    brand_name text,
    subbrand_name text,
    gtin_upc text,
    ingredients text,
    serving_size numeric,
    serving_size_unit text,
    household_serving_fulltext text,
    branded_food_category text,
    market_country text,

    calories_per_100g numeric,
    protein_g_per_100g numeric,
    carbs_g_per_100g numeric,
    fat_g_per_100g numeric,
    fiber_g_per_100g numeric,
    sodium_mg_per_100g numeric,

    is_current boolean not null default true,

    search_text text generated always as (
        lower(
            coalesce(description, '') || ' ' ||
            coalesce(brand_owner, '') || ' ' ||
            coalesce(brand_name, '') || ' ' ||
            coalesce(subbrand_name, '') || ' ' ||
            coalesce(gtin_upc, '') || ' ' ||
            coalesce(branded_food_category, '')
        )
    ) stored,

    search_document tsvector generated always as (
        setweight(to_tsvector('simple', coalesce(description, '')), 'A') ||
        setweight(to_tsvector('simple', coalesce(brand_name, '') || ' ' || coalesce(brand_owner, '')), 'B') ||
        setweight(to_tsvector('simple', coalesce(branded_food_category, '')), 'C') ||
        setweight(to_tsvector('simple', coalesce(ingredients, '')), 'D')
    ) stored
);

create table if not exists nutrition.food_nutrients (
    id bigint,
    fdc_id bigint not null,
    nutrient_id bigint not null,
    amount numeric,
    data_points integer,
    derivation_id bigint,
    min numeric,
    max numeric,
    median numeric,
    loq numeric,
    footnote text,
    min_year_acquired integer,
    percent_daily_value numeric
);

create table if not exists nutrition.food_portions (
    id bigint,
    fdc_id bigint not null,
    seq_num integer,
    amount numeric,
    measure_unit_id bigint,
    portion_description text,
    modifier text,
    gram_weight numeric,
    data_points integer,
    footnote text,
    min_year_acquired integer
);

-- Search-path indexes. Without these every RPC call sequential-scans the
-- ~2M-row foods table.
-- Ensure gin_trgm_ops resolves whether pg_trgm was installed in public or extensions.
set search_path to public, extensions, nutrition;

create index if not exists idx_nutrition_foods_search_document
    on nutrition.foods using gin (search_document);
create index if not exists idx_nutrition_foods_search_text_trgm
    on nutrition.foods using gin (search_text gin_trgm_ops);
create index if not exists idx_nutrition_foods_gtin_upc
    on nutrition.foods (gtin_upc) where gtin_upc is not null;
create index if not exists idx_nutrition_foods_description_prefix
    on nutrition.foods (lower(description) text_pattern_ops);
create index if not exists idx_nutrition_food_nutrients_fdc
    on nutrition.food_nutrients (fdc_id);
create index if not exists idx_nutrition_food_portions_fdc
    on nutrition.food_portions (fdc_id);

reset search_path;

-- Search and detail functions are intentionally in public so PostgREST/Supabase RPC can call them.
-- The source tables remain in the private nutrition schema.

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
    where
        length(q.normalized) >= 2
        and f.is_current = true
        and (
            (q.digits <> '' and f.gtin_upc = q.digits)
            or f.search_document @@ q.tsq
            or f.search_text % q.normalized
            or lower(f.description) like q.normalized || '%'
        )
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

create or replace function public.get_food_details(food_fdc_id bigint)
returns jsonb
language sql
stable
security definer
set search_path = public, nutrition
as $$
    select jsonb_build_object(
        'food', to_jsonb(f) - 'search_text' - 'search_document',
        'nutrients', coalesce((
            select jsonb_agg(
                jsonb_build_object(
                    'nutrient_id', n.id,
                    'name', n.name,
                    'unit', n.unit_name,
                    'amount_per_100g', fn.amount,
                    'percent_daily_value', fn.percent_daily_value
                )
                order by coalesce(n.rank, 999999), n.name
            )
            from nutrition.food_nutrients fn
            join nutrition.nutrients n on n.id = fn.nutrient_id
            where fn.fdc_id = f.fdc_id
        ), '[]'::jsonb),
        'portions', coalesce((
            select jsonb_agg(
                jsonb_build_object(
                    'amount', fp.amount,
                    'unit', mu.name,
                    'description', fp.portion_description,
                    'modifier', fp.modifier,
                    'gram_weight', fp.gram_weight
                )
                order by fp.seq_num nulls last, fp.id
            )
            from nutrition.food_portions fp
            left join nutrition.measure_units mu on mu.id = fp.measure_unit_id
            where fp.fdc_id = f.fdc_id
        ), '[]'::jsonb)
    )
    from nutrition.foods f
    where f.fdc_id = food_fdc_id;
$$;

revoke all on function public.search_foods(text, integer) from public, anon;
revoke all on function public.get_food_details(bigint) from public, anon;

grant execute on function public.search_foods(text, integer) to authenticated, service_role;
grant execute on function public.get_food_details(bigint) to authenticated, service_role;
