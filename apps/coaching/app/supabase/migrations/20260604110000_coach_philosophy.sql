-- Coach philosophy ingestion pipeline.
--
-- coach_content_items: every IG/TikTok post ingested for a coach. Caption +
-- transcript + metadata. Sources can be ig, tiktok, youtube, podcast,
-- manual. external_id is the platform-native post id so we can de-dupe.
--
-- coach_philosophy_rules: extracted rules with weights. The extractor reads
-- all coach_content_items for a coach and produces weighted rules. Weight
-- comes from recurrence (the more they say it, the higher the weight) plus
-- a confidence score the extractor assigns. The rules feed program-generate
-- + nutrition-generate as the coach-specific system prompt block.

create table if not exists coach_content_items (
  id            uuid primary key default gen_random_uuid(),
  coach_id      uuid not null references coaches(id) on delete cascade,
  source        text not null check (source in ('ig','tiktok','youtube','podcast','manual','other')),
  external_id   text,
  post_url      text,
  posted_at     timestamptz,
  caption       text,
  transcript    text,
  duration_sec  integer,
  view_count    integer,
  like_count    integer,
  hashtags      jsonb,
  raw_metadata  jsonb,
  ingest_status text not null default 'transcribed' check (ingest_status in ('queued','transcribing','transcribed','extracted','failed')),
  ingest_error  text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (coach_id, source, external_id)
);

create index if not exists idx_coach_content_coach
  on coach_content_items (coach_id, posted_at desc nulls last);
create index if not exists idx_coach_content_status
  on coach_content_items (ingest_status) where ingest_status in ('queued','transcribing','failed');

create table if not exists coach_philosophy_rules (
  id            uuid primary key default gen_random_uuid(),
  coach_id      uuid not null references coaches(id) on delete cascade,
  category      text not null check (category in (
    'frequency','split','volume','intensity','exercise_pref',
    'exercise_avoid','tempo','progression','rest','warmup',
    'cardio','nutrition','recovery','psychology','voice','other'
  )),
  rule_text     text not null,
  weight        smallint not null default 1 check (weight between 1 and 10),
  source_count  smallint not null default 0,
  evidence_ids  uuid[],
  confidence    numeric(3,2) default 0.50,
  last_extracted_at timestamptz,
  active        boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index if not exists idx_coach_philosophy_active
  on coach_philosophy_rules (coach_id, weight desc) where active = true;
create index if not exists idx_coach_philosophy_category
  on coach_philosophy_rules (coach_id, category, weight desc) where active = true;

-- updated_at triggers
do $$ begin
  if not exists (select 1 from pg_proc where proname = 'set_updated_at') then
    create function set_updated_at() returns trigger as $fn$
      begin new.updated_at = now(); return new; end;
    $fn$ language plpgsql;
  end if;
end $$;

drop trigger if exists trg_coach_content_updated_at on coach_content_items;
create trigger trg_coach_content_updated_at
  before update on coach_content_items
  for each row execute function set_updated_at();

drop trigger if exists trg_coach_philosophy_updated_at on coach_philosophy_rules;
create trigger trg_coach_philosophy_updated_at
  before update on coach_philosophy_rules
  for each row execute function set_updated_at();

alter table coach_content_items enable row level security;
alter table coach_philosophy_rules enable row level security;

comment on table coach_content_items is 'Ingested IG/TikTok/etc posts per coach. Transcript + caption + metadata.';
comment on table coach_philosophy_rules is 'Weighted rules extracted from coach_content_items. Feeds program-generate system prompt.';
comment on column coach_philosophy_rules.weight is '1-10. 1=mentioned once, 10=core philosophy mentioned 50+ times.';
