-- Coach marketing materials drafts: meal photos + note photos + editable macros.
-- One active draft per coach; resumes across sessions / shared coach login.

create table if not exists coaching_marketing_batches (
  id              uuid primary key default gen_random_uuid(),
  coach_id        uuid not null references coaching_coaches(id) on delete cascade,
  status          text not null default 'draft'
                    check (status in ('draft', 'archived')),
  note            text not null default '',
  show_portions   boolean not null default true,
  overlay_style   text not null default 'sleek'
                    check (overlay_style in ('sleek', 'stack', 'minimal')),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create unique index if not exists idx_marketing_batches_one_draft
  on coaching_marketing_batches (coach_id)
  where status = 'draft';

create index if not exists idx_marketing_batches_coach_updated
  on coaching_marketing_batches (coach_id, updated_at desc);

alter table coaching_marketing_batches enable row level security;

comment on table coaching_marketing_batches is
  'Active marketing-materials draft for a coach. Meal overlays composed client-side.';


create table if not exists coaching_marketing_batch_note_photos (
  id              uuid primary key default gen_random_uuid(),
  batch_id        uuid not null references coaching_marketing_batches(id) on delete cascade,
  coach_id        uuid not null references coaching_coaches(id) on delete cascade,
  sort_index      int not null check (sort_index between 0 and 3),
  storage_path    text not null,
  photo_url       text not null,
  content_type    text,
  created_at      timestamptz not null default now(),
  unique (batch_id, sort_index)
);

create index if not exists idx_marketing_note_photos_batch
  on coaching_marketing_batch_note_photos (batch_id, sort_index);

alter table coaching_marketing_batch_note_photos enable row level security;


create table if not exists coaching_marketing_batch_slides (
  id              uuid primary key default gen_random_uuid(),
  batch_id        uuid not null references coaching_marketing_batches(id) on delete cascade,
  coach_id        uuid not null references coaching_coaches(id) on delete cascade,
  sort_index      int not null check (sort_index between 0 and 5),
  meal_photo_path text not null,
  meal_photo_url  text not null,
  meal_name       text not null default 'Meal',
  calories        int not null default 0,
  protein_g       int not null default 0,
  carbs_g         int not null default 0,
  fat_g           int not null default 0,
  portions        jsonb not null default '[]'::jsonb,
  items           jsonb not null default '[]'::jsonb,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (batch_id, sort_index)
);

create index if not exists idx_marketing_slides_batch
  on coaching_marketing_batch_slides (batch_id, sort_index);

alter table coaching_marketing_batch_slides enable row level security;

comment on table coaching_marketing_batch_slides is
  'Per-meal slide in a marketing materials draft (photo URL + editable macros/portions).';
